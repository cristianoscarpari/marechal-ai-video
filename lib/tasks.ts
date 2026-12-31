import { createHash, randomBytes, timingSafeEqual } from "crypto";
import { buildResponseUrl, buildStatusUrl, validateProviderQueueUrl } from "./queue-urls.ts";

/**
 * Registro de tarefas em memória (volátil, por instância serverless, TTL 24h).
 * Guarda o MODELO usado na submissão e as URLs de status/resposta validadas,
 * para a consulta continuar correta mesmo se HF_VIDEO_MODEL mudar depois.
 * Sem banco, reinicialização/troca de instância apaga o registro e a
 * consulta falha honestamente (404 genérico). Futuro: Neon/Supabase grátis.
 */
const TASK_TTL_MS = 24 * 60 * 60_000;
export interface TaskEntry {
  secretHash: string;
  at: number;
  model: string;
  statusUrl: string;
  responseUrl: string;
}
const taskStore: Map<string, TaskEntry> =
  (globalThis as { __tasks?: Map<string, TaskEntry> }).__tasks ?? new Map();
(globalThis as { __tasks?: Map<string, TaskEntry> }).__tasks = taskStore;

const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");

export function cleanupTasks() {
  const now = Date.now();
  for (const [k, v] of taskStore) if (now - v.at > TASK_TTL_MS) taskStore.delete(k);
}

export function registerTask(
  taskId: string,
  opts: { model: string; providerStatusUrl?: unknown; providerResponseUrl?: unknown }
): string {
  cleanupTasks();
  const secret = randomBytes(32).toString("hex");
  taskStore.set(taskId, {
    secretHash: sha256(secret),
    at: Date.now(),
    model: opts.model,
    // Prefere as URLs prontas do provedor (validadas: domínio oficial +
    // /requests/{id}); senão reconstrói com o modelo COMPLETO da submissão.
    statusUrl:
      validateProviderQueueUrl(opts.providerStatusUrl, taskId, "status") ??
      buildStatusUrl(opts.model, taskId),
    responseUrl:
      validateProviderQueueUrl(opts.providerResponseUrl, taskId, "response") ??
      buildResponseUrl(opts.model, taskId),
  });
  return secret;
}

export function getTask(taskId: string): TaskEntry | undefined {
  cleanupTasks();
  return taskStore.get(taskId);
}

/** Comparação segura; registro ausente e segredo errado são indistinguíveis. */
export function verifyTaskSecret(taskId: string, secret: string): boolean {
  const entry = getTask(taskId);
  if (!entry || !secret) return false;
  const a = Buffer.from(sha256(secret));
  const b = Buffer.from(entry.secretHash);
  return a.length === b.length && timingSafeEqual(a, b);
}
