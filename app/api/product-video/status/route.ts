import { NextRequest, NextResponse } from "next/server";
import { ID_RE, authHeaders, err, extractVideoUrl, getTask, noToken, providerError, verifyTaskSecret } from "@/lib/provider";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * GET /api/product-video/status?id=<uuid>
 * Consulta a fila no servidor (HF_TOKEN nunca vai ao navegador).
 * Anti-SSRF: só aceita UUID; as URLs vêm do registro da tarefa (modelo
 * completo da submissão ou URL do provedor validada por domínio), nunca
 * do cliente. Trocar HF_VIDEO_MODEL depois não quebra tarefas criadas.
 * Retorna { status: queued|processing|completed|failed, video? }.
 */
export async function GET(req: NextRequest) {
  const token = process.env.HF_TOKEN;
  if (!token) return noToken();

  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!ID_RE.test(id)) return err("ID de tarefa inválido.", 400);
  // Segredo SOMENTE no header x-task-secret. Query string é recusada de
  // propósito: segredo em URL vaza em log/histórico/compartilhamento.
  const secret = req.headers.get("x-task-secret") ?? "";
  if (!verifyTaskSecret(id, secret)) {
    // Genérico de propósito: não vaza se a tarefa existe ou se o segredo errou.
    // Registro volátil: instância nova/reiniciada também cai aqui.
    return err("Tarefa não encontrada ou acesso negado. Se o servidor reiniciou, o registro some (sem banco de dados) e é preciso gerar de novo.", 404);
  }

  let st: Response;
  try {
    st = await fetch(getTask(id)!.statusUrl, { headers: authHeaders(token), signal: AbortSignal.timeout(20_000) });
  } catch {
    return err("Falha de rede ao consultar o provedor. Tentando de novo…", 504);
  }
  if (!st.ok && st.status !== 202) {
    const detail = (await st.text().catch(() => "")).slice(0, 300);
    return providerError(st.status, detail);
  }

  const info = (await st.json().catch(() => null)) as Record<string, unknown> | null;
  const raw = String(info?.status ?? "").toUpperCase();

  if (raw === "FAILED" || raw === "ERROR") {
    return NextResponse.json({
      status: "failed",
      error: "A geração falhou no provedor. Tente outra foto ou tente de novo em instantes.",
    });
  }
  if (raw === "IN_QUEUE") return NextResponse.json({ status: "queued" });
  if (raw === "IN_PROGRESS") return NextResponse.json({ status: "processing" });
  if (raw !== "COMPLETED") return NextResponse.json({ status: "processing" });

  // Concluído: buscar o resultado.
  let result: Response;
  try {
    result = await fetch(getTask(id)!.responseUrl, { headers: authHeaders(token), signal: AbortSignal.timeout(20_000) });
  } catch {
    return err("Falha de rede ao buscar o vídeo gerado. Tentando de novo…", 504);
  }
  if (!result.ok) {
    const detail = (await result.text().catch(() => "")).slice(0, 300);
    return providerError(result.status, detail);
  }
  const json = (await result.json().catch(() => null)) as Record<string, unknown> | null;
  const video = extractVideoUrl(json);
  if (!video) {
    return NextResponse.json({
      status: "failed",
      error: "O provedor concluiu sem vídeo utilizável na resposta. Gere novamente.",
    });
  }
  return NextResponse.json({ status: "completed", video });
}
