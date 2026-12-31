import { NextRequest, NextResponse } from "next/server";
import { ID_RE, authHeaders, err, extractVideoUrl, modelPath, noToken, providerError, registerTask, submitUrl } from "@/lib/provider";
import { completeIdempotency, releaseIdempotency, reserveIdempotency } from "@/lib/idempotency";
import { validateImage } from "@/lib/image";

export const runtime = "nodejs";
// Só submete na fila e retorna rápido — nada de requisição longa presa
// na função da Vercel. Quem espera é o navegador, consultando /status.
export const maxDuration = 30;

const MAX_BYTES = 8 * 1024 * 1024;


const TYPES = ["image/jpeg", "image/png", "image/webp"];

export async function POST(req: NextRequest) {
  const token = process.env.HF_TOKEN;
  if (!token) return noToken();

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return err("Requisição inválida.", 400);
  }

  const image = String(body.image ?? "");
  const name = String(body.name ?? "").slice(0, 120);
  const price = String(body.price ?? "").slice(0, 40);
  const description = String(body.description ?? "").slice(0, 400);
  const style = String(body.style ?? "comercial").slice(0, 60);

  const match = image.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match || !TYPES.includes(match[1])) {
    return err("Envie uma foto JPG, PNG ou WebP do produto.", 400);
  }
  const buf = Buffer.from(match[2], "base64");
  if (buf.length > MAX_BYTES) return err("Foto muito grande: máximo 8 MB.", 413);
  // Além dos magic bytes: estrutura/dimensões/integridade e decodificação
  // mínima (PNG descomprime o IDAT) — truncado/corrompido não gasta crédito.
  const check = validateImage(match[1], buf);
  if (!check.ok)
    return err(`Arquivo inválido: a foto não pôde ser decodificada (${check.error}). Envie um JPG, PNG ou WebP íntegro.`, 400);
  if (!name.trim()) return err("Informe o nome do produto.", 400);

  // Reserva ATÔMICA da chave ANTES de qualquer chamada ao provedor
  // (check+set síncronos, sem await entre eles): duas submissões
  // simultâneas com a mesma chave não chamam o provedor duas vezes.
  // ATENÇÃO: memória por instância — NÃO é garantia global entre
  // instâncias serverless (ver lib/idempotency.ts e README).
  const idemKey = String(body.idempotencyKey ?? "").slice(0, 128);
  const hasKey = /^[A-Za-z0-9-]{16,128}$/.test(idemKey);
  let reservation = "";
  if (hasKey) {
    const r = reserveIdempotency(idemKey);
    if (r.kind === "pending") {
      return err("Já existe uma geração em andamento para este mesmo envio. Aguarde ela concluir em vez de enviar de novo (proteção de créditos).", 409);
    }
    if (r.kind === "done") {
      if (r.entry.video)
        return NextResponse.json({ status: "completed", video: r.entry.video, model: modelPath(), duplicate: true });
      return NextResponse.json(
        { status: "queued", taskId: r.entry.taskId, taskSecret: r.entry.taskSecret, model: modelPath(), duplicate: true },
        { status: 202 }
      );
    }
    reservation = r.reservation;
  }
  const release = () => { if (hasKey) releaseIdempotency(idemKey, reservation); };

  const prompt = [
    `Vertical 9:16 advertising video for the product "${name}"${price ? `, price ${price}` : ""}.`,
    description ? `Product details: ${description}.` : "",
    `Style: ${style}.`,
    "Keep the product identical to the reference photo: same shape, colors, label and details, do not redesign it.",
    "Realistic commercial motion: slow push-in, gentle rotation showing front and details, natural light, clean background, no text overlay, no watermark, no deformed hands or faces.",
  ]
    .filter(Boolean)
    .join(" ");

  let res: Response;
  try {
    res = await fetch(submitUrl(), {
      method: "POST",
      headers: authHeaders(token),
      // Parâmetros documentados do wan-i2v (Wan 2.1): aspect_ratio aceita
        // auto|16:9|9:16|1:1; resolution 480p|720p; num_frames 81-100;
        // frames_per_second 5-24 (padrão 16). 81 quadros a 16fps ≈ 5s.
        // 15s NÃO é suportado neste modelo — não enviar duration.
        body: JSON.stringify({ image_url: image, prompt, aspect_ratio: "9:16", resolution: "480p", num_frames: 81, frames_per_second: 16 }),
      signal: AbortSignal.timeout(25_000),
    });
  } catch (e) {
    release(); // falha de rede: libera a reserva p/ nova tentativa honesta
    const timeout = e instanceof Error && e.name === "TimeoutError";
    return err(
      timeout
        ? "O provedor demorou para aceitar o pedido. Tente de novo em instantes."
        : "Falha de rede ao chamar o provedor de vídeo. Tente novamente em instantes.",
      504
    );
  }

  if (!res.ok) {
    release(); // provedor recusou: libera a reserva p/ nova tentativa honesta
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    return providerError(res.status, detail);
  }

  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;

  // Resposta direta com vídeo (provedor sem fila).
  const direct = extractVideoUrl(json);
  if (direct) {
    if (hasKey) completeIdempotency(idemKey, reservation, { video: direct });
    return NextResponse.json({ status: "completed", video: direct, model: modelPath() });
  }

  // Fila: extrair o request_id (do campo ou da status_url devolvida).
  let taskId = typeof json?.request_id === "string" ? json.request_id : "";
  if (!ID_RE.test(taskId) && typeof json?.status_url === "string") {
    const m = json.status_url.match(/requests\/([0-9a-fA-F-]{36})/);
    if (m) taskId = m[1];
  }
  if (!ID_RE.test(taskId)) {
    release();
    return err("O provedor aceitou o pedido mas não devolveu um ID de tarefa válido. Tente novamente.", 502);
  }

  const taskSecret = registerTask(taskId, {
    model: modelPath(),
    providerStatusUrl: json?.status_url,
    providerResponseUrl: json?.response_url,
  });
  if (hasKey) completeIdempotency(idemKey, reservation, { taskId, taskSecret });
  const usage = (json as Record<string, unknown>)?.usage ?? (json as Record<string, unknown>)?.cost;
  return NextResponse.json(
    { status: "queued", taskId, taskSecret, model: modelPath(), ...(usage ? { usage } : {}) },
    { status: 202 }
  );
}
