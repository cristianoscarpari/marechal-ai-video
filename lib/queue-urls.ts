/**
 * URLs da fila fal-ai via router do Hugging Face.
 * O identificador COMPLETO do modelo é preservado (ex.:
 * "wan/v2.2-a14b/image-to-video" mantém todos os segmentos) — nunca
 * truncar para dono/app, senão status/resposta apontam para outro app.
 */

export function normalizeModel(raw: string | undefined): string {
  return (raw || "wan-i2v").replace(/^fal-ai\//, "").replace(/^\/+|\/+$/g, "");
}

function encodePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

export function buildStatusUrl(model: string, id: string): string {
  return `https://router.huggingface.co/fal-ai/${encodePath(normalizeModel(model))}/requests/${encodeURIComponent(id)}/status?_subdomain=queue`;
}

export function buildResponseUrl(model: string, id: string): string {
  return `https://router.huggingface.co/fal-ai/${encodePath(normalizeModel(model))}/requests/${encodeURIComponent(id)}?_subdomain=queue`;
}

/**
 * Aceita a URL pronta devolvida pelo provedor somente se for HTTPS no
 * domínio oficial do router e contiver /requests/{id} da própria tarefa.
 * Qualquer outra coisa é descartada e a URL é reconstruída no servidor
 * (anti-SSRF: nunca buscar URL arbitrária).
 */
export function validateProviderQueueUrl(
  raw: unknown,
  id: string,
  kind: "status" | "response"
): string | undefined {
  if (typeof raw !== "string" || !raw) return undefined;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return undefined;
  }
  if (u.protocol !== "https:" || u.hostname !== "router.huggingface.co") return undefined;
  const suffix = kind === "status" ? `/requests/${id}/status` : `/requests/${id}`;
  if (!u.pathname.endsWith(suffix)) return undefined;
  if (!u.pathname.startsWith("/fal-ai/")) return undefined;
  u.searchParams.set("_subdomain", "queue");
  return u.toString();
}
