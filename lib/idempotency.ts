/**
 * Reserva atômica de chave de idempotência (best-effort, por instância).
 *
 * A reserva é feita de forma SÍNCRONA (check + set sem nenhum await entre
 * eles) ANTES de chamar o provedor. Como o JavaScript roda em uma única
 * thread por instância, duas requisições simultâneas com a mesma chave não
 * conseguem reservar as duas: a segunda enxerga a reserva "pending" e
 * recebe 409, sem chamar o provedor e sem gastar crédito duas vezes.
 *
 * LIMITAÇÃO IMPORTANTE: a idempotência em memória NÃO oferece garantia
 * global entre instâncias serverless. A Vercel pode abrir várias
 * instâncias, cada uma com seu próprio mapa: a mesma chave caindo em
 * duas instâncias diferentes pode chamar o provedor duas vezes. É
 * best-effort por instância/janela, não uma trava global do site.
 * Garantia global exigiria banco de dados com chave única (ex.:
 * Neon/Supabase), fora do custo R$ 0 atual.
 */

export type IdemState = "pending" | "done";
export interface IdemEntry {
  state: IdemState;
  at: number;
  /** Token da reserva: só quem reservou pode concluir/liberar. */
  reservation: string;
  taskId?: string;
  taskSecret?: string;
  video?: string;
}

const TTL_MS = 10 * 60_000;
const store: Map<string, IdemEntry> =
  (globalThis as { __idem2?: Map<string, IdemEntry> }).__idem2 ?? new Map();
(globalThis as { __idem2?: Map<string, IdemEntry> }).__idem2 = store;

function cleanup(now = Date.now()) {
  for (const [k, v] of store) if (now - v.at > TTL_MS) store.delete(k);
}

export type ReserveResult =
  | { kind: "reserved"; reservation: string }
  | { kind: "pending" }
  | { kind: "done"; entry: IdemEntry };

/** Check + set síncronos: atômico dentro da instância. Chamar ANTES do provedor. */
export function reserveIdempotency(key: string): ReserveResult {
  cleanup();
  const prev = store.get(key);
  if (prev) {
    return prev.state === "done" ? { kind: "done", entry: prev } : { kind: "pending" };
  }
  const reservation = Math.random().toString(36).slice(2) + Date.now().toString(36);
  store.set(key, { state: "pending", at: Date.now(), reservation });
  return { kind: "reserved", reservation };
}

/** Marca a reserva como concluída com a tarefa/vídeo reais. */
export function completeIdempotency(
  key: string,
  reservation: string,
  result: { taskId?: string; taskSecret?: string; video?: string }
) {
  const cur = store.get(key);
  if (!cur || cur.reservation !== reservation) return;
  store.set(key, { ...cur, state: "done", at: Date.now(), ...result });
}

/** Libera a reserva após falha do provedor, permitindo nova tentativa honesta. */
export function releaseIdempotency(key: string, reservation: string) {
  const cur = store.get(key);
  if (cur && cur.reservation === reservation) store.delete(key);
}

/** Só para testes: limpa o mapa. */
export function __resetIdempotencyForTests() {
  store.clear();
}
