import { inflateSync } from "zlib";

/**
 * Validação estrutural/decodificação mínima de JPEG/PNG/WebP, sem
 * dependência nova: além dos magic bytes, percorre os blocos do arquivo,
 * confere dimensões, integridade (CRC no PNG, tamanhos de chunk/marcador)
 * e, no PNG, descomprime o IDAT conferindo o tamanho esperado das linhas.
 * Arquivo truncado/corrompido é rejeitado antes de gastar crédito.
 */

export interface ImageCheck {
  ok: boolean;
  width?: number;
  height?: number;
  error?: string;
}
const bad = (error: string): ImageCheck => ({ ok: false, error });

// ---------- PNG ----------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function checkPng(b: Buffer): ImageCheck {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length < 8 || sig.some((v, i) => b[i] !== v)) return bad("assinatura PNG inválida");
  let off = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = -1, interlace = 0;
  const idat: Buffer[] = [];
  let seenIhdr = false, seenIend = false;
  while (off + 8 <= b.length) {
    const len = b.readUInt32BE(off);
    const type = b.toString("ascii", off + 4, off + 8);
    if (off + 12 + len > b.length) return bad("PNG truncado (chunk incompleto)");
    const data = b.subarray(off + 8, off + 8 + len);
    const crc = b.readUInt32BE(off + 8 + len);
    if (crc32(b.subarray(off + 4, off + 8 + len)) !== crc)
      return bad(`PNG corrompido (CRC do bloco ${type})`);
    if (!seenIhdr && type !== "IHDR") return bad("PNG sem IHDR inicial");
    if (type === "IHDR") {
      if (len !== 13) return bad("IHDR inválido");
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      bitDepth = data[8]; colorType = data[9]; interlace = data[12];
      if (!width || !height) return bad("PNG com dimensões zero");
      seenIhdr = true;
    } else if (type === "IDAT") idat.push(Buffer.from(data));
    else if (type === "IEND") { seenIend = true; break; }
    off += 12 + len;
  }
  if (!seenIhdr || !seenIend) return bad("PNG incompleto (sem IHDR/IEND)");
  if (!idat.length) return bad("PNG sem dados de imagem (IDAT)");
  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(idat));
  } catch {
    return bad("PNG corrompido (dados da imagem não descomprimem)");
  }
  const channels: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const ch = channels[colorType];
  if (!ch) return bad("PNG com tipo de cor inválido");
  if (interlace === 0) {
    const rowBytes = Math.ceil((width * ch * bitDepth) / 8);
    if (raw.length !== height * (1 + rowBytes))
      return bad("PNG corrompido (pixels não batem com as dimensões)");
  } else if (!raw.length) return bad("PNG corrompido (sem pixels)");
  return { ok: true, width, height };
}

// ---------- JPEG ----------
function checkJpeg(b: Buffer): ImageCheck {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return bad("assinatura JPEG inválida");
  let off = 2;
  let width = 0, height = 0;
  let seenSof = false, seenSos = false;
  const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
  while (off < b.length) {
    if (b[off] !== 0xff) return bad("JPEG corrompido (marcador esperado)");
    let marker = b[off + 1];
    while (marker === 0xff) { off++; marker = b[off + 1]; } // padding
    if (marker === undefined) return bad("JPEG truncado");
    if (marker === 0xd9) break; // EOI antes do SOS = sem imagem
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { off += 2; continue; }
    if (off + 4 > b.length) return bad("JPEG truncado (segmento incompleto)");
    const len = b.readUInt16BE(off + 2);
    if (len < 2 || off + 2 + len > b.length) return bad("JPEG truncado (segmento além do arquivo)");
    if (SOF.has(marker)) {
      if (len < 7) return bad("JPEG com quadro inválido");
      height = b.readUInt16BE(off + 5); width = b.readUInt16BE(off + 7);
      if (!width || !height) return bad("JPEG com dimensões zero");
      seenSof = true;
    }
    if (marker === 0xda) { // SOS: a seguir vêm os dados comprimidos até o EOI
      seenSos = true;
      let i = off + 2 + len;
      let foundEoi = false;
      while (i + 1 < b.length) {
        if (b[i] === 0xff && b[i + 1] !== 0x00 && !(b[i + 1] >= 0xd0 && b[i + 1] <= 0xd7)) {
          foundEoi = b[i + 1] === 0xd9;
          break;
        }
        i++;
      }
      if (!foundEoi) return bad("JPEG truncado (sem fim de imagem EOI)");
      break;
    }
    off += 2 + len;
  }
  if (!seenSof) return bad("JPEG sem quadro de imagem (SOF)");
  if (!seenSos) return bad("JPEG sem dados comprimidos (SOS)");
  return { ok: true, width, height };
}

// ---------- WebP ----------
function checkWebp(b: Buffer): ImageCheck {
  if (b.length < 20 || b.toString("ascii", 0, 4) !== "RIFF" || b.toString("ascii", 8, 12) !== "WEBP")
    return bad("assinatura WebP inválida");
  const riffSize = b.readUInt32LE(4);
  if (riffSize + 8 > b.length) return bad("WebP truncado (RIFF maior que o arquivo)");
  let off = 12;
  let width = 0, height = 0, seenImage = false;
  while (off + 8 <= b.length) {
    const type = b.toString("ascii", off, off + 4);
    const len = b.readUInt32LE(off + 4);
    const data = off + 8;
    if (data + len > b.length) return bad("WebP truncado (chunk incompleto)");
    if (type === "VP8X") {
      if (len < 10) return bad("WebP VP8X inválido");
      width = 1 + (b[data + 4] | (b[data + 5] << 8) | (b[data + 6] << 16));
      height = 1 + (b[data + 7] | (b[data + 8] << 8) | (b[data + 9] << 16));
    } else if (type === "VP8 ") {
      if (len < 10 || b[data + 3] !== 0x9d || b[data + 4] !== 0x01 || b[data + 5] !== 0x2a)
        return bad("WebP VP8 corrompido (cabeçalho do quadro)");
      width = b.readUInt16LE(data + 6) & 0x3fff;
      height = b.readUInt16LE(data + 8) & 0x3fff;
      seenImage = true;
    } else if (type === "VP8L") {
      if (len < 5 || b[data] !== 0x2f) return bad("WebP VP8L corrompido (assinatura)");
      const bits = b.readUInt32LE(data + 1);
      width = 1 + (bits & 0x3fff);
      height = 1 + ((bits >> 14) & 0x3fff);
      seenImage = true;
    } else if (type === "ANMF") seenImage = true;
    off = data + len + (len % 2);
  }
  if (!seenImage) return bad("WebP sem quadro de imagem");
  if (!width || !height) return bad("WebP com dimensões inválidas");
  return { ok: true, width, height };
}

export function validateImage(type: string, buf: Buffer): ImageCheck {
  if (!buf.length) return bad("arquivo vazio");
  if (type === "image/png") return checkPng(buf);
  if (type === "image/jpeg") return checkJpeg(buf);
  if (type === "image/webp") return checkWebp(buf);
  return bad("tipo não aceito");
}
