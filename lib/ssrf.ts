import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/** Proteção anti-SSRF para buscar URLs públicas informadas pelo usuário. */

export class UnsafeUrlError extends Error {}

function ipv4ToInt(ip: string): number {
  return ip.split(".").reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

function inCidr(ip: string, base: string, bits: number): boolean {
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}

const BLOCKED_V4: [string, number][] = [
  ["0.0.0.0", 8], // "esta rede"
  ["10.0.0.0", 8], // privado
  ["100.64.0.0", 10], // CGNAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local (inclui metadata de nuvem)
  ["172.16.0.0", 12], // privado
  ["192.0.0.0", 24], // IETF special
  ["192.0.2.0", 24], // TEST-NET-1
  ["192.88.99.0", 24], // 6to4 relay (depreciado)
  ["192.168.0.0", 16], // privado
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // TEST-NET-2
  ["203.0.113.0", 24], // TEST-NET-3
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reservado (inclui 255.255.255.255)
];

export function isPrivateOrReservedIp(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) return BLOCKED_V4.some(([base, bits]) => inCidr(ip, base, bits));
  if (version === 6) {
    const lower = ip.toLowerCase();
    if (lower === "::" || lower === "::1") return true; // unspecified / loopback
    if (lower.startsWith("fe8") || lower.startsWith("fe9") || lower.startsWith("fea") || lower.startsWith("feb")) return true; // fe80::/10 link-local
    if (lower.startsWith("fc") || lower.startsWith("fd")) return true; // fc00::/7 unique local
    if (lower.startsWith("ff")) return true; // multicast
    if (lower.startsWith("2001:db8")) return true; // documentação
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateOrReservedIp(mapped[1]); // IPv4-mapped
    return false;
  }
  return true; // não é IP válido: trata como inseguro
}

/** Validação síncrona (sem DNS): esquema, porta, host e IP literal. */
export function validatePublicUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new UnsafeUrlError("Link inválido. Cole o endereço completo do produto, começando com https://");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new UnsafeUrlError("Só aceito links http:// ou https://.");
  }
  if (url.username || url.password) {
    throw new UnsafeUrlError("Link com usuário/senha embutido não é aceito.");
  }
  const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
  if (port !== 80 && port !== 443) {
    throw new UnsafeUrlError("Só aceito links nas portas padrão da web (80/443).");
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".intranet") || host.endsWith(".home") || host.endsWith(".lan") || host.endsWith(".corp")) {
    throw new UnsafeUrlError("Esse endereço é interno/local e não pode ser acessado.");
  }
  if (isIP(host) && isPrivateOrReservedIp(host)) {
    throw new UnsafeUrlError("Esse endereço IP é privado/reservado e não pode ser acessado.");
  }
  if (!isIP(host) && !host.includes(".")) {
    throw new UnsafeUrlError("Esse endereço não parece um site público.");
  }
  return url;
}

/** Resolve o host e bloqueia se qualquer endereço for privado/reservado. */
export async function assertHostResolvesPublic(url: URL): Promise<void> {
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (isIP(host)) return; // já validado em validatePublicUrl
  let records: { address: string }[];
  try {
    records = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new UnsafeUrlError("Não consegui encontrar esse site (DNS). Confira o link.");
  }
  if (!records.length || records.some((r) => isPrivateOrReservedIp(r.address))) {
    throw new UnsafeUrlError("Esse site resolve para um endereço interno e foi bloqueado.");
  }
}

export interface PublicFetchResult {
  status: number;
  finalUrl: string;
  contentType: string;
  body: Buffer;
}

/**
 * Busca uma URL pública com anti-SSRF em cada redirect, timeout total
 * e limite de tamanho (corta o download ao passar do teto).
 * Ressalva honesta: entre a checagem de DNS e a conexão existe uma janela
 * teórica de DNS rebinding (TOCTOU); mitigação total exigiria conectar no
 * IP validado com SNI/Host próprios.
 */
export async function fetchPublic(
  rawUrl: string,
  opts: { maxBytes: number; timeoutMs?: number; maxRedirects?: number; accept?: string }
): Promise<PublicFetchResult> {
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const maxRedirects = opts.maxRedirects ?? 4;
  const deadline = Date.now() + timeoutMs;
  let current = validatePublicUrl(rawUrl);

  for (let hop = 0; hop <= maxRedirects; hop++) {
    await assertHostResolvesPublic(current);
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new UnsafeUrlError("O site demorou demais para responder.");
    let res: Response;
    try {
      res = await fetch(current, {
        redirect: "manual",
        signal: AbortSignal.timeout(remaining),
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; MarechalAIVideo/2.0; +https://marechal-ai-video.vercel.app)",
          Accept: opts.accept || "text/html,application/xhtml+xml",
          "Accept-Language": "pt-BR,pt;q=0.9",
        },
      });
    } catch (e) {
      if (e instanceof UnsafeUrlError) throw e;
      throw new UnsafeUrlError("Não consegui abrir esse link. A loja pode bloquear robôs — envie a foto do produto.");
    }
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const location = res.headers.get("location");
      await res.body?.cancel().catch(() => {});
      if (!location) throw new UnsafeUrlError("O site redirecionou sem destino.");
      if (hop === maxRedirects) throw new UnsafeUrlError("Redirecionamentos demais nesse link.");
      current = validatePublicUrl(new URL(location, current).toString());
      continue;
    }
    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    const declared = Number(res.headers.get("content-length") || 0);
    if (declared > opts.maxBytes) {
      await res.body?.cancel().catch(() => {});
      throw new UnsafeUrlError("Arquivo grande demais para importar.");
    }
    const chunks: Buffer[] = [];
    let total = 0;
    if (res.body) {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > opts.maxBytes) {
          await reader.cancel().catch(() => {});
          throw new UnsafeUrlError("Arquivo grande demais para importar.");
        }
        chunks.push(Buffer.from(value));
      }
    }
    return { status: res.status, finalUrl: current.toString(), contentType, body: Buffer.concat(chunks) };
  }
  throw new UnsafeUrlError("Redirecionamentos demais nesse link.");
}
