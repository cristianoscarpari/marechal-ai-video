import { fetchPublic, UnsafeUrlError } from "@/lib/ssrf";

export const runtime = "nodejs";
export const maxDuration = 30;

const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"];

/** Proxy de imagem do produto: evita bloqueio de CORS no canvas, com anti-SSRF. */
export async function GET(req: Request) {
  const url = new URL(req.url).searchParams.get("url") || "";
  if (!url || url.length > 2048) return new Response("Link de imagem inválido.", { status: 400 });
  try {
    const img = await fetchPublic(url, {
      maxBytes: 8 * 1024 * 1024,
      timeoutMs: 12_000,
      accept: "image/jpeg,image/png,image/webp,image/gif,image/avif",
    });
    const type = ALLOWED_TYPES.find((t) => img.contentType.startsWith(t));
    if (img.status >= 400 || !type) return new Response("Imagem não encontrada.", { status: 422 });
    return new Response(new Uint8Array(img.body), {
      headers: {
        "Content-Type": type,
        "Cache-Control": "public, max-age=3600",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    const message = e instanceof UnsafeUrlError ? e.message : "Não consegui buscar a imagem.";
    return new Response(message, { status: 422 });
  }
}
