import { NextResponse } from "next/server";
import { buildResponseUrl, buildStatusUrl, normalizeModel } from "./queue-urls";

export { registerTask, getTask, verifyTaskSecret, cleanupTasks } from "./tasks";

/**
 * Integração fal-ai via Hugging Face Inference Providers (fila assíncrona).
 * Docs oficiais:
 * - https://huggingface.co/docs/inference-providers/index
 * - https://fal.ai/docs/documentation/model-apis/inference/queue
 * Submit: POST https://router.huggingface.co/fal-ai/{modelo}?_subdomain=queue
 *   -> { request_id, status_url, response_url }
 * Status: GET .../requests/{id}/status?_subdomain=queue -> IN_QUEUE|IN_PROGRESS|COMPLETED
 * Resultado: GET .../requests/{id}?_subdomain=queue -> { video: { url } }
 * O identificador COMPLETO do modelo é preservado nas URLs (ex.:
 * wan/v2.2-a14b/image-to-video), e cada tarefa guarda o modelo e as URLs
 * validadas da submissão — trocar HF_VIDEO_MODEL depois não quebra a
 * consulta de tarefas já criadas. HF_TOKEN só existe no servidor.
 */

export const ID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

export function err(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export function modelPath(): string {
  // Padrão econômico: wan-i2v (Wan 2.1, 480p). Aceita com/sem prefixo fal-ai/.
  return normalizeModel(process.env.HF_VIDEO_MODEL);
}

export function submitUrl(): string {
  const custom = process.env.HF_VIDEO_ENDPOINT;
  const base = custom || `https://router.huggingface.co/fal-ai/${modelPath()}`;
  return base.includes("_subdomain=") ? base : base + (base.includes("?") ? "&" : "?") + "_subdomain=queue";
}

/** URLs reconstruídas com o modelo COMPLETO (nunca truncado, nunca do cliente). */
export function statusUrl(id: string, model: string = modelPath()): string {
  return buildStatusUrl(model, id);
}
export function responseUrl(id: string, model: string = modelPath()): string {
  return buildResponseUrl(model, id);
}

export function authHeaders(token: string) {
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
}

export function providerError(status: number, detail: string) {
  if (status === 401 || status === 403)
    return err("HF_TOKEN recusado pelo Hugging Face (401/403). Confira o token nas variáveis da Vercel.", 502);
  if (status === 402)
    return err("Créditos do Hugging Face esgotados (402). O plano gratuito tem poucos créditos mensais; depois é pago por uso. Não há geração gratuita ilimitada.", 402);
  if (status === 404)
    return err("Tarefa não encontrada no provedor (404). Ela pode ter expirado; gere novamente.", 404);
  if (status === 422)
    return err(`O provedor recusou os parâmetros (422). Confira HF_VIDEO_MODEL e a foto enviada. Detalhe: ${detail}`, 502);
  if (status === 429)
    return err("Limite de uso atingido no provedor (429). Aguarde e tente de novo.", 429);
  if (status === 503)
    return err("Modelo carregando ou indisponível no provedor (503). Aguarde cerca de 1 minuto e tente de novo.", 503);
  return err(`Provedor de vídeo respondeu ${status}. ${detail}`, 502);
}

/** Aceita {video:{url}}, {video_url} e {url}. */
export function extractVideoUrl(json: Record<string, unknown> | null): string | undefined {
  if (!json) return undefined;
  const v = json.video as { url?: unknown } | string | undefined;
  if (typeof v === "object" && v && typeof v.url === "string") return v.url;
  if (typeof v === "string" && v.startsWith("http")) return v;
  if (typeof json.video_url === "string") return json.video_url;
  if (typeof json.url === "string") return json.url;
  return undefined;
}

export function noToken() {
  return err(
    "Configuração pendente: a variável HF_TOKEN não foi definida no servidor (Vercel > Settings > Environment Variables). Sem ela não há geração de vídeo.",
    503
  );
}
