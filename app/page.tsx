"use client";
import { useEffect, useRef, useState } from "react";
import AdSlot from "@/components/AdSlot";

const STYLES = ["Comercial direto", "Luxo premium", "Demonstração POV mãos", "Oferta relâmpago"];
const MAX_BYTES = 8 * 1024 * 1024;
const POLL_MS = 4000;
const MAX_POLLS = 75; // ~5 minutos de consulta, depois para com erro honesto
const TASK_TTL_MS = 24 * 60 * 60_000; // tarefas locais expiram em 24h
const LS_KEY = "marechal-ai-video-tasks";

type Stage = "idle" | "sending" | "queued" | "processing" | "done" | "error";
const STAGE_LABEL: Record<Stage, string> = {
  idle: "",
  sending: "1/4 Enviando a foto…",
  queued: "2/4 Na fila do provedor, aguardando a vez…",
  processing: "3/4 Gerando o vídeo…",
  done: "4/4 Pronto!",
  error: "Erro na geração",
};

/** Limpa tarefas locais com mais de 24h. */
function cleanupTasks() {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_KEY) || "[]") as { id: string; at: number }[];
    const fresh = raw.filter((t) => Date.now() - t.at < TASK_TTL_MS);
    localStorage.setItem(LS_KEY, JSON.stringify(fresh));
    return fresh;
  } catch {
    return [];
  }
}
function saveTask(id: string, secret: string) {
  const tasks = cleanupTasks().filter((t) => t.id !== id) as { id: string; at: number; secret?: string }[];
  tasks.push({ id, secret, at: Date.now() });
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(tasks));
  } catch {}
}

/** Chave de idempotência: hash da imagem+campos (mesmo envio = mesma chave). */
async function idempotencyKey(image: string, fields: string): Promise<string> {
  try {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(image + fields));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 64);
  } catch {
    return crypto.randomUUID();
  }
}

export default function Home() {
  const [image, setImage] = useState("");
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [description, setDescription] = useState("");
  const [style, setStyle] = useState(STYLES[0]);
  const [video, setVideo] = useState("");
  const [stage, setStage] = useState<Stage>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [taskId, setTaskId] = useState("");
  const [taskSecret, setTaskSecret] = useState("");
  const [usage, setUsage] = useState("");
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const busy = stage === "sending" || stage === "queued" || stage === "processing";

  useEffect(() => {
    cleanupTasks();
  }, []);

  useEffect(() => {
    if (!busy) return;
    const t0 = Date.now();
    setElapsed(0);
    const iv = setInterval(() => setElapsed(Math.floor((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(iv);
  }, [busy]);

  function onFile(f: File | undefined) {
    setError("");
    if (!f) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(f.type)) {
      setError("Formato não aceito. Envie JPG, PNG ou WebP.");
      return;
    }
    if (f.size > MAX_BYTES) {
      setError("Foto muito grande: máximo 8 MB.");
      return;
    }
    const r = new FileReader();
    r.onload = () => setImage(String(r.result));
    r.readAsDataURL(f);
  }

  async function poll(id: string, secret: string) {
    for (let attempt = 0; attempt < MAX_POLLS; attempt++) {
      await new Promise((r) => setTimeout(r, POLL_MS));
      const sr = await fetch(`/api/product-video/status?id=${encodeURIComponent(id)}`, { headers: { "x-task-secret": secret } });
      const sd = await sr.json().catch(() => ({}));
      if (!sr.ok) {
        if (sr.status === 504) continue; // falha transitória: tenta de novo
        throw new Error(sd.error || `Erro ${sr.status} ao consultar a geração.`);
      }
      if (sd.status === "queued") setStage("queued");
      else if (sd.status === "processing") setStage("processing");
      else if (sd.status === "completed" && sd.video) {
        setVideo(sd.video);
        setStage("done");
        return;
      } else if (sd.status === "failed") {
        throw new Error(sd.error || "A geração falhou no provedor.");
      }
    }
    throw new Error(
      "A geração passou de ~5 minutos na fila e esta tela parou de consultar. Use o botão abaixo para consultar de novo sem gastar crédito outra vez."
    );
  }

  async function generate() {
    if (busy) return; // trava contra clique duplicado
    setError("");
    setVideo("");
    if (!image) return setError("Envie primeiro a foto do produto.");
    if (!name.trim()) return setError("Informe o nome do produto.");
    setStage("sending");
    try {
      const key = await idempotencyKey(image, name + price + description + style);
      const res = await fetch("/api/product-video", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image, name, price, description, style, idempotencyKey: key }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Erro ${res.status} ao gerar.`);
      if (data.status === "completed" && data.video) {
        setVideo(data.video);
        setStage("done");
        return;
      }
      if (!data.taskId) throw new Error("O servidor não devolveu o ID da tarefa.");
      setTaskId(data.taskId);
      setTaskSecret(data.taskSecret || "");
      saveTask(data.taskId, data.taskSecret || "");
      if (data.usage) setUsage(JSON.stringify(data.usage));
      setStage("queued");
      await poll(data.taskId, data.taskSecret || "");
    } catch (e) {
      setStage("error");
      setError(e instanceof Error ? e.message : "Erro inesperado ao gerar o vídeo.");
    }
  }

  async function recheck() {
    if (!taskId || busy) return;
    setError("");
    setStage("processing");
    try {
      await poll(taskId, taskSecret);
    } catch (e) {
      setStage("error");
      setError(e instanceof Error ? e.message : "Erro ao consultar a tarefa.");
    }
  }

  const mm = String(Math.floor(elapsed / 60)).padStart(2, "0");
  const ss = String(elapsed % 60).padStart(2, "0");

  return (
    <main>
      <header>
        <div className="logo">MARECHAL <span>AI VIDEO</span></div>
        <p>Foto do produto → vídeo publicitário vertical 9:16 (480p, cerca de 5 segundos — limite do modelo atual)</p>
      </header>

      <AdSlot label="topo" />

      <section className="card">
        <label>Foto do produto</label>
        <button type="button" className="upload" onClick={() => fileRef.current?.click()} disabled={busy}>
          {image ? <img src={image} alt="Foto do produto" /> : <span>Toque para enviar a foto<br /><small>JPG, PNG ou WebP · até 8 MB</small></span>}
        </button>
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => onFile(e.target.files?.[0])} />

        <label>Nome do produto</label>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Vestido longo branco plus size" disabled={busy} />
        <label>Preço</label>
        <input value={price} onChange={(e) => setPrice(e.target.value)} placeholder="Ex.: R$ 280,00 em 4x de R$ 70" inputMode="decimal" disabled={busy} />
        <label>Descrição / detalhes</label>
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} placeholder="Material, tamanhos, o que vem no kit…" disabled={busy} />
        <label>Estilo do anúncio</label>
        <select value={style} onChange={(e) => setStyle(e.target.value)} disabled={busy}>
          {STYLES.map((s) => <option key={s}>{s}</option>)}
        </select>

        <button className="generate" onClick={generate} disabled={busy}>
          {busy ? "Gerando… aguarde" : "⚡ Gerar vídeo 9:16"}
        </button>
        {stage !== "idle" && (
          <p className="note" role="status">
            {STAGE_LABEL[stage]}{busy ? ` (${mm}:${ss})` : ""}
          </p>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        {stage === "error" && taskId && !video && (
          <button className="generate" onClick={recheck}>🔄 Consultar esta tarefa de novo</button>
        )}
        <p className="note">⚠️ Ao gerar, você consome créditos do Hugging Face do dono do site. O crédito gratuito mensal é pequeno; depois é pago por uso — não é ilimitado. Neste navegador, uma geração por vez: o botão trava até concluir, falhar ou expirar. Não é uma trava global do site — outras abas/pessoas podem gerar ao mesmo tempo.</p>
        <p className="note">Sem banco de dados: o ID fica no seu navegador, mas o registro no servidor é volátil e pode desaparecer se a instância reiniciar. {usage && <>Uso informado pelo provedor: {usage}</>}</p>
      </section>

      <section className="card result">
        <h2>Resultado 9:16</h2>
        <div className="stage">
          {video && stage === "done" ? (
            <video src={video} controls playsInline loop />
          ) : (
            <span>{busy ? STAGE_LABEL[stage] : "Seu vídeo aparece aqui"}</span>
          )}
        </div>
        {video && stage === "done" && (
          <a className="download" href={video} download="marechal-ai-video.mp4">⬇ Baixar MP4</a>
        )}
      </section>

      <AdSlot label="rodapé" />
      <footer>MARECHAL AI VIDEO v1.2 · Confira o produto no vídeo antes de publicar — modelo de IA pode alterar detalhes.</footer>
    </main>
  );
}
