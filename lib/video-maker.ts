/** Vídeo de anúncio 9:16 gerado no navegador, sem custo e sem chave (canvas + MediaRecorder). */

export interface VideoInput {
  image: HTMLImageElement;
  title: string;
  price: string;
  benefits: string[];
  script: string;
}

export const VIDEO_W = 720;
export const VIDEO_H = 1280;
export const VIDEO_DURATION_MS = 14_000;

interface Scene {
  from: number; // 0..1
  to: number;
  caption: string;
  kind: "hook" | "benefit" | "cta";
}

export function buildScenes(input: VideoInput): Scene[] {
  const hook = input.price ? `${input.title}` : input.title;
  const benefits = input.benefits.filter(Boolean).slice(0, 3);
  while (benefits.length < 3) benefits.push("Confira os detalhes na vitrine");
  return [
    { from: 0, to: 0.24, caption: hook, kind: "hook" },
    { from: 0.24, to: 0.46, caption: benefits[0], kind: "benefit" },
    { from: 0.46, to: 0.68, caption: benefits[1], kind: "benefit" },
    { from: 0.68, to: 0.86, caption: benefits[2], kind: "benefit" },
    { from: 0.86, to: 1, caption: "Corre pra vitrine e garante o seu!", kind: "cta" },
  ];
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else line = test;
  }
  if (line) lines.push(line);
  return lines.slice(0, 4);
}

function drawCover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number, zoom = 1, panY = 0) {
  const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight) * zoom;
  const dw = img.naturalWidth * scale;
  const dh = img.naturalHeight * scale;
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2 + panY, dw, dh);
}

const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

/** Desenha um quadro do anúncio no instante t (0..1). */
export function drawFrame(ctx: CanvasRenderingContext2D, input: VideoInput, scenes: Scene[], t: number) {
  const { image } = input;
  // Fundo: própria foto desfocada e escurecida
  ctx.save();
  ctx.filter = "blur(42px) brightness(0.5) saturate(1.2)";
  drawCover(ctx, image, -60, -60, VIDEO_W + 120, VIDEO_H + 120, 1.15);
  ctx.restore();
  ctx.fillStyle = "rgba(3,10,5,0.35)";
  ctx.fillRect(0, 0, VIDEO_W, VIDEO_H);

  // Foto principal com zoom/pan suave
  const zoom = 1 + 0.12 * easeInOut(t);
  const panY = -26 * easeInOut(t);
  const boxY = 150;
  const boxH = 760;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(36, boxY, VIDEO_W - 72, boxH, 36);
  ctx.clip();
  drawCover(ctx, image, 36, boxY, VIDEO_W - 72, boxH, zoom, panY);
  ctx.restore();
  ctx.strokeStyle = "#39ff6a";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(36, boxY, VIDEO_W - 72, boxH, 36);
  ctx.stroke();

  // Marca no topo
  ctx.textAlign = "center";
  ctx.fillStyle = "#eaffef";
  ctx.font = "900 44px system-ui, sans-serif";
  ctx.fillText("MARECHAL ", VIDEO_W / 2 - 118, 92);
  ctx.fillStyle = "#39ff6a";
  ctx.fillText("AI VIDEO", VIDEO_W / 2 + 128, 92);

  // Tarja de preço
  if (input.price) {
    ctx.font = "900 54px system-ui, sans-serif";
    const label = input.price.toUpperCase();
    const w = Math.min(VIDEO_W - 80, ctx.measureText(label).width + 64);
    const pulse = 1 + 0.03 * Math.sin(t * Math.PI * 8);
    ctx.save();
    ctx.translate(VIDEO_W / 2, 968);
    ctx.scale(pulse, pulse);
    ctx.fillStyle = "#39ff6a";
    ctx.beginPath();
    ctx.roundRect(-w / 2, -46, w, 92, 46);
    ctx.fill();
    ctx.fillStyle = "#031207";
    ctx.fillText(label, 0, 20, w - 40);
    ctx.restore();
  }

  // Legenda grande da cena, com entrada suave
  const scene = scenes.find((s) => t >= s.from && t < s.to) || scenes[scenes.length - 1];
  const local = Math.min(1, (t - scene.from) / 0.04);
  ctx.save();
  ctx.globalAlpha = local;
  ctx.translate(0, (1 - local) * 26);
  ctx.font = scene.kind === "cta" ? "900 58px system-ui, sans-serif" : "800 52px system-ui, sans-serif";
  const lines = wrapText(ctx, scene.caption, VIDEO_W - 110);
  const lineH = 64;
  const startY = VIDEO_H - 92 - (lines.length - 1) * lineH;
  for (let i = 0; i < lines.length; i++) {
    const y = startY + i * lineH;
    ctx.lineWidth = 12;
    ctx.strokeStyle = "rgba(0,0,0,0.85)";
    ctx.strokeText(lines[i], VIDEO_W / 2, y);
    ctx.fillStyle = scene.kind === "cta" ? "#39ff6a" : "#ffffff";
    ctx.fillText(lines[i], VIDEO_W / 2, y);
  }
  ctx.restore();

  // Barra de progresso
  ctx.fillStyle = "rgba(255,255,255,0.25)";
  ctx.fillRect(0, VIDEO_H - 10, VIDEO_W, 10);
  ctx.fillStyle = "#39ff6a";
  ctx.fillRect(0, VIDEO_H - 10, VIDEO_W * t, 10);
}

export function pickMimeType(): string {
  const candidates = [
    "video/mp4;codecs=avc1.640028,mp4a.40.2",
    "video/mp4",
    "video/webm;codecs=vp9",
    "video/webm",
  ];
  if (typeof MediaRecorder === "undefined") return "";
  return candidates.find((c) => MediaRecorder.isTypeSupported(c)) || "";
}

export interface RecordedVideo {
  blob: Blob;
  url: string;
  extension: "mp4" | "webm";
}

/** Anima no canvas visível e grava o arquivo. onProgress recebe 0..1. */
export async function recordVideo(
  canvas: HTMLCanvasElement,
  input: VideoInput,
  onProgress: (t: number) => void
): Promise<RecordedVideo> {
  const mimeType = pickMimeType();
  if (!mimeType || typeof canvas.captureStream !== "function") {
    throw new Error("Este navegador não grava vídeo (MediaRecorder indisponível). Tente no Chrome atualizado.");
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas indisponível neste navegador.");
  canvas.width = VIDEO_W;
  canvas.height = VIDEO_H;
  const scenes = buildScenes(input);
  drawFrame(ctx, input, scenes, 0);

  const stream = canvas.captureStream(30);
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 8_000_000 });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size) chunks.push(e.data);
  };
  const stopped = new Promise<void>((resolve) => (recorder.onstop = () => resolve()));
  recorder.start(250);

  const t0 = performance.now();
  await new Promise<void>((resolve) => {
    const tick = (now: number) => {
      const t = Math.min(1, (now - t0) / VIDEO_DURATION_MS);
      drawFrame(ctx, input, scenes, t);
      onProgress(t);
      if (t < 1) requestAnimationFrame(tick);
      else resolve();
    };
    requestAnimationFrame(tick);
  });

  recorder.stop();
  await stopped;
  stream.getTracks().forEach((track) => track.stop());
  const blob = new Blob(chunks, { type: mimeType.split(";")[0] });
  return { blob, url: URL.createObjectURL(blob), extension: mimeType.includes("mp4") ? "mp4" : "webm" };
}

/** Voz pt-BR só na prévia (speechSynthesis não entra no arquivo gravado). */
export function speakScript(script: string) {
  try {
    const synth = window.speechSynthesis;
    if (!synth) return;
    synth.cancel();
    const utter = new SpeechSynthesisUtterance(script);
    utter.lang = "pt-BR";
    utter.rate = 1.02;
    const voice = synth.getVoices().find((v) => v.lang.toLowerCase().startsWith("pt-br"));
    if (voice) utter.voice = voice;
    synth.speak(utter);
  } catch {
    // voz é opcional; sem ela o vídeo continua
  }
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Não consegui carregar a foto do produto."));
    img.src = src;
  });
}
