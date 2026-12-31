"use client";
import { useEffect, useRef, useState } from "react";
import AdSlot from "@/components/AdSlot";
import { loadImage, recordVideo, speakScript } from "@/lib/video-maker";

const STYLES = ["Comercial direto", "Luxo premium", "Demonstração POV mãos", "Oferta relâmpago"];
const MAX_BYTES = 8 * 1024 * 1024;
const POLL_MS = 4000;
const MAX_POLLS = 75;
const TASK_TTL_MS = 24 * 60 * 60_000;
const LS_KEY = "marechal-ai-video-tasks";

const PROVIDER_LABEL: Record<string, string> = {
  pollinations: "Pollinations (grátis, sem chave)",
  groq: "Groq (grátis)",
  gemini: "Gemini (grátis)",
  openrouter: "OpenRouter (modelo grátis)",
  template: "modelo local do site (sem IA externa)",
};

type MainStage = "idle" | "importing" | "writing" | "recording" | "done" | "error";
const MAIN_LABEL: Record<MainStage, string> = {
  idle: "",
  importing: "1/3 Lendo o link do produto…",
  writing: "2/3 IA escrevendo roteiro, título e legenda…",
  recording: "3/3 Montando e gravando o vídeo 9:16…",
  done: "Pronto! Vídeo, roteiro e legenda gerados.",
  error: "Algo travou — veja abaixo.",
};

interface Copy {
  title: string;
  script: string;
  caption: string;
  benefits: string[];
  provider: string;
}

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

async function idempotencyKey(image: string, fields: string): Promise<string> {
  try {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(image + fields));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 64);
  } catch {
    return crypto.randomUUID();
  }
}

export default function Home() {
  const [link, setLink] = useState("");
  const [image, setImage] = useState(""); // data URI (foto enviada) ou URL de proxy (foto do link)
  const [imageIsData, setImageIsData] = useState(false);
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [description, setDescription] = useState("");
  const [style, setStyle] = useState(STYLES[0]);
  const [voice, setVoice] = useState(true);
  const [stage, setStage] = useState<MainStage>("idle");
  const [progress, setProgress] = useState(0);
  const [copy, setCopy] = useState<Copy | null>(null);
  const [freeVideo, setFreeVideo] = useState<{ url: string; extension: string } | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  // Modo avançado HF (opcional, pago por uso)
  const [hfVideo, setHfVideo] = useState("");
  const [hfBusy, setHfBusy] = useState(false);
  const [hfStatus, setHfStatus] = useState("");
  const [taskId, setTaskId] = useState("");
  const [taskSecret, setTaskSecret] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const busy = stage === "importing" || stage === "writing" || stage === "recording";

  useEffect(() => {
    cleanupTasks();
  }, []);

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
    r.onload = () => {
      setImage(String(r.result));
      setImageIsData(true);
    };
    r.readAsDataURL(f);
  }

  async function doEverything() {
    if (busy) return;
    setError("");
    setCopy(null);
    setFreeVideo(null);
    setProgress(0);
    let productName = name.trim();
    let productPrice = price.trim();
    let productDesc = description.trim();
    let imageSrc = image;
    try {
      if (link.trim() && (!imageSrc || !productName)) {
        setStage("importing");
        const res = await fetch("/api/import-link", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: link.trim() }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Não consegui ler esse link.");
        productName = productName || data.name || "";
        productPrice = productPrice || data.price || "";
        productDesc = productDesc || data.description || "";
        if (!imageSrc && data.imageProxyUrl) {
          imageSrc = data.imageProxyUrl;
          setImage(imageSrc);
          setImageIsData(false);
        }
        setName(productName);
        setPrice(productPrice);
        setDescription(productDesc);
      }
      if (!imageSrc) throw new Error("Cole o link do produto ou envie a foto — um dos dois eu preciso.");
      if (!productName) productName = "esse produto";

      setStage("writing");
      const copyRes = await fetch("/api/ai-copy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: productName, price: productPrice, description: productDesc, style }),
      });
      const copyData = (await copyRes.json().catch(() => ({}))) as Copy & { error?: string };
      if (!copyRes.ok) throw new Error(copyData.error || "Não consegui gerar o roteiro.");
      setCopy(copyData);

      setStage("recording");
      const img = await loadImage(imageSrc);
      const canvas = canvasRef.current;
      if (!canvas) throw new Error("Canvas indisponível.");
      if (voice) speakScript(copyData.script);
      const recorded = await recordVideo(
        canvas,
        { image: img, title: copyData.title, price: productPrice, benefits: copyData.benefits, script: copyData.script },
        setProgress
      );
      setFreeVideo({ url: recorded.url, extension: recorded.extension });
      setStage("done");
    } catch (e) {
      setStage("error");
      setError(e instanceof Error ? e.message : "Erro inesperado. Tente de novo.");
    }
  }

  async function pollHf(id: string, secret: string) {
    for (let attempt = 0; attempt < MAX_POLLS; attempt++) {
      await new Promise((r) => setTimeout(r, POLL_MS));
      const sr = await fetch(`/api/product-video/status?id=${encodeURIComponent(id)}`, { headers: { "x-task-secret": secret } });
      const sd = await sr.json().catch(() => ({}));
      if (!sr.ok) {
        if (sr.status === 504) continue;
        throw new Error(sd.error || `Erro ${sr.status} ao consultar a geração.`);
      }
      if (sd.status === "queued") setHfStatus("Na fila do provedor…");
      else if (sd.status === "processing") setHfStatus("Gerando o vídeo com IA…");
      else if (sd.status === "completed" && sd.video) {
        setHfVideo(sd.video);
        setHfStatus("Pronto!");
        return;
      } else if (sd.status === "failed") {
        throw new Error(sd.error || "A geração falhou no provedor.");
      }
    }
    throw new Error("Passou de ~5 minutos na fila. Use o botão de consultar de novo, sem gastar outra vez.");
  }

  async function generateHf() {
    if (hfBusy) return;
    setError("");
    setHfVideo("");
    if (!image || !imageIsData) return setError("O modo IA avançado precisa da foto enviada aqui (não a do link).");
    if (!name.trim()) return setError("Informe o nome do produto nas opções avançadas.");
    setHfBusy(true);
    setHfStatus("Enviando a foto…");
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
        setHfVideo(data.video);
        setHfStatus("Pronto!");
        return;
      }
      if (!data.taskId) throw new Error("O servidor não devolveu o ID da tarefa.");
      setTaskId(data.taskId);
      setTaskSecret(data.taskSecret || "");
      saveTask(data.taskId, data.taskSecret || "");
      setHfStatus("Na fila do provedor…");
      await pollHf(data.taskId, data.taskSecret || "");
    } catch (e) {
      setHfStatus("");
      setError(e instanceof Error ? e.message : "Erro inesperado no modo IA avançado.");
    } finally {
      setHfBusy(false);
    }
  }

  async function recheckHf() {
    if (!taskId || hfBusy) return;
    setError("");
    setHfBusy(true);
    setHfStatus("Consultando a tarefa…");
    try {
      await pollHf(taskId, taskSecret);
    } catch (e) {
      setHfStatus("");
      setError(e instanceof Error ? e.message : "Erro ao consultar a tarefa.");
    } finally {
      setHfBusy(false);
    }
  }

  async function copyText(label: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      setTimeout(() => setCopied(""), 2000);
    } catch {
      setError("Não consegui copiar automaticamente — segure o texto e copie manualmente.");
    }
  }

  return (
    <main>
      <header>
        <div className="logo">MARECHAL <span>AI VIDEO</span></div>
        <p>Cole o link do produto OU envie a foto. A IA escreve o anúncio e entrega o vídeo 9:16 pronto — grátis, sem chave.</p>
      </header>

      <AdSlot label="topo" />

      <section className="card">
        <label>🔗 Link do produto</label>
        <input
          value={link}
          onChange={(e) => setLink(e.target.value)}
          placeholder="Cole aqui o link da loja (Shopee, Amazon, Mercado Livre…)"
          inputMode="url"
          disabled={busy}
        />
        <p className="or">— ou —</p>
        <label>📷 Foto do produto</label>
        <button type="button" className="upload" onClick={() => fileRef.current?.click()} disabled={busy}>
          {image ? <img src={image} alt="Foto do produto" /> : <span>Toque para enviar a foto<br /><small>JPG, PNG ou WebP · até 8 MB</small></span>}
        </button>
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => onFile(e.target.files?.[0])} />

        <label className="check">
          <input type="checkbox" checked={voice} onChange={(e) => setVoice(e.target.checked)} disabled={busy} />
          Ouvir a voz do anúncio durante a montagem
        </label>
        <p className="note">A voz toca na prévia, mas não entra no arquivo baixado (limite do navegador). O vídeo sai com legendas grandes sincronizadas.</p>

        <button className="generate" onClick={doEverything} disabled={busy}>
          {busy ? "Fazendo tudo pra você…" : "⚡ Fazer tudo pra mim"}
        </button>
        {stage !== "idle" && (
          <p className="note" role="status">
            {MAIN_LABEL[stage]}{stage === "recording" ? ` ${Math.round(progress * 100)}%` : ""}
          </p>
        )}
        {error && <p className="error" role="alert">{error}</p>}

        <details>
          <summary>Opções avançadas (opcional — a IA preenche sozinha)</summary>
          <div className="advanced">
            <label>Nome do produto</label>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Preenchido pelo link, se houver" disabled={busy} />
            <label>Preço</label>
            <input value={price} onChange={(e) => setPrice(e.target.value)} placeholder="Ex.: R$ 280,00 em 4x de R$ 70" disabled={busy} />
            <label>Descrição / detalhes</label>
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} placeholder="Material, tamanhos, o que vem no kit…" disabled={busy} />
            <label>Estilo do anúncio</label>
            <select value={style} onChange={(e) => setStyle(e.target.value)} disabled={busy}>
              {STYLES.map((s) => <option key={s}>{s}</option>)}
            </select>
            <p className="note">Se a loja esconder o preço no link, ele fica em branco — o site nunca inventa preço. Preencha aqui se quiser a tarja de preço.</p>
          </div>
        </details>
      </section>

      <section className="card result">
        <h2>Resultado 9:16</h2>
        <div className="stage">
          {freeVideo ? (
            <video src={freeVideo.url} controls playsInline loop />
          ) : (
            <canvas ref={canvasRef} width={720} height={1280} className={stage === "recording" ? "live" : "hidden-canvas"} />
          )}
          {!freeVideo && stage !== "recording" && <span className="stage-hint">Seu vídeo aparece aqui</span>}
        </div>
        {freeVideo && (
          <a className="download" href={freeVideo.url} download={`marechal-ai-video.${freeVideo.extension}`}>
            ⬇ Baixar vídeo ({freeVideo.extension.toUpperCase()})
          </a>
        )}
        {copy && (
          <div className="copybox">
            <p className="note">Texto gerado por: {PROVIDER_LABEL[copy.provider] || copy.provider}</p>
            <label>Título</label>
            <p className="copytext">{copy.title}</p>
            <button className="copybtn" onClick={() => copyText("titulo", copy.title)}>
              {copied === "titulo" ? "✅ Copiado" : "Copiar título"}
            </button>
            <label>Roteiro falado</label>
            <p className="copytext">{copy.script}</p>
            <button className="copybtn" onClick={() => copyText("roteiro", copy.script)}>
              {copied === "roteiro" ? "✅ Copiado" : "Copiar roteiro"}
            </button>
            <label>Legenda do post (5 hashtags)</label>
            <p className="copytext">{copy.caption}</p>
            <button className="copybtn" onClick={() => copyText("legenda", copy.caption)}>
              {copied === "legenda" ? "✅ Copiado" : "Copiar legenda"}
            </button>
          </div>
        )}
      </section>

      <section className="card">
        <details>
          <summary>Modo IA de vídeo avançado (opcional, pago por uso)</summary>
          <div className="advanced">
            <p className="note">
              Gera movimento com modelo de IA (Hugging Face/fal-ai, ~5s, 480p) a partir da foto enviada.
              ⚠️ O Hugging Face <strong>não tem mais crédito grátis mensal</strong>: é pago por uso na conta do dono do site,
              e só funciona se o dono cadastrar a chave no servidor. O modo grátis acima não depende disso.
            </p>
            <button className="generate secondary" onClick={generateHf} disabled={hfBusy || busy}>
              {hfBusy ? "Gerando com IA…" : "Gerar com IA avançada"}
            </button>
            {hfStatus && <p className="note" role="status">{hfStatus}</p>}
            {taskId && !hfVideo && !hfBusy && (
              <button className="copybtn" onClick={recheckHf}>🔄 Consultar esta tarefa de novo</button>
            )}
            {hfVideo && (
              <>
                <div className="stage"><video src={hfVideo} controls playsInline loop /></div>
                <a className="download" href={hfVideo} download="marechal-ai-video-ia.mp4">⬇ Baixar MP4 da IA</a>
              </>
            )}
          </div>
        </details>
      </section>

      <AdSlot label="rodapé" />
      <footer>MARECHAL AI VIDEO v2 · Confira o produto e o preço antes de publicar.</footer>
    </main>
  );
}
