/** Extração de dados de produto de uma página HTML (OG/Twitter/JSON-LD/microdata). Puro e testável. */

export interface ImportedProduct {
  name: string;
  price: string; // "" quando a página não informa — nunca inventado
  description: string;
  imageUrl: string;
  sourceUrl: string;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

function clean(s: unknown, max = 600): string {
  if (typeof s !== "string" && typeof s !== "number") return "";
  return decodeEntities(String(s)).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

function metaContent(html: string, keys: string[]): string {
  for (const key of keys) {
    const re = new RegExp(
      `<meta[^>]+(?:property|name|itemprop)\\s*=\\s*["']${key.replace(/[:]/g, "\\:")}["'][^>]*>`,
      "i"
    );
    const tag = html.match(re)?.[0];
    if (tag) {
      const content = tag.match(/content\s*=\s*["']([^"']*)["']/i)?.[1];
      if (content?.trim()) return clean(content);
    }
    // ordem invertida: content antes de property/name
    const re2 = new RegExp(
      `<meta[^>]+content\\s*=\\s*["']([^"']*)["'][^>]+(?:property|name|itemprop)\\s*=\\s*["']${key.replace(/[:]/g, "\\:")}["']`,
      "i"
    );
    const m2 = html.match(re2);
    if (m2?.[1]?.trim()) return clean(m2[1]);
  }
  return "";
}

function microdata(html: string, prop: string): string {
  const re = new RegExp(`itemprop\\s*=\\s*["']${prop}["'][^>]*>([^<]{1,300})<`, "i");
  const m = html.match(re);
  if (m) return clean(m[1]);
  const reAttr = new RegExp(`itemprop\\s*=\\s*["']${prop}["'][^>]*(?:content|src|href)\\s*=\\s*["']([^"']+)["']`, "i");
  const m2 = html.match(reAttr);
  return m2 ? clean(m2[1]) : "";
}

interface JsonLdProduct {
  name?: string;
  description?: string;
  image?: string;
  price?: string;
}

function findProduct(node: unknown, out: JsonLdProduct): void {
  if (!node || typeof node !== "object" || out.name) return;
  if (Array.isArray(node)) {
    for (const item of node) findProduct(item, out);
    return;
  }
  const obj = node as Record<string, unknown>;
  const type = obj["@type"];
  const types = Array.isArray(type) ? type.map(String) : [String(type || "")];
  if (types.some((t) => /product/i.test(t))) {
    out.name = clean(obj.name, 200);
    out.description = clean(obj.description, 600);
    const img = obj.image;
    if (typeof img === "string") out.image = img;
    else if (Array.isArray(img)) out.image = clean(img[0], 1000);
    else if (img && typeof img === "object") out.image = clean((img as Record<string, unknown>).url, 1000);
    const offersRaw = obj.offers;
    const offers = (Array.isArray(offersRaw) ? offersRaw[0] : offersRaw) as Record<string, unknown> | undefined;
    if (offers) {
      const price = offers.price ?? offers.lowPrice;
      const currency = clean(offers.priceCurrency, 10).toUpperCase();
      if (price !== undefined && price !== null && String(price).trim() !== "") {
        out.price = formatPrice(String(price), currency);
      }
    }
    return;
  }
  for (const value of Object.values(obj)) findProduct(value, out);
}

function jsonLdProduct(html: string): JsonLdProduct {
  const out: JsonLdProduct = {};
  const re = /<script[^>]+type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) && !out.name) {
    try {
      findProduct(JSON.parse(m[1].trim()), out);
    } catch {
      // JSON-LD quebrado é comum; ignora e segue para as outras fontes
    }
  }
  return out;
}

/** Formata preço somente a partir de valor informado pela página. */
export function formatPrice(raw: string, currency = ""): string {
  const text = clean(raw, 60);
  if (!text) return "";
  if (/R\$|\$|€|£/.test(text)) return text; // já vem formatado da página
  const normalized = text.replace(/\s/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", ".");
  const value = Number(normalized);
  if (!Number.isFinite(value) || value <= 0) return "";
  const symbol = currency === "BRL" || currency === "" ? "R$ " : currency === "USD" ? "US$ " : `${currency} `;
  return symbol + value.toFixed(2).replace(".", ",");
}

export function parseProductHtml(html: string, baseUrl: string): ImportedProduct {
  const ld = jsonLdProduct(html);
  const titleTag = clean(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "", 200);

  const name =
    ld.name ||
    metaContent(html, ["og:title", "twitter:title"]) ||
    microdata(html, "name") ||
    titleTag;

  const description =
    ld.description ||
    metaContent(html, ["og:description", "twitter:description", "description"]) ||
    microdata(html, "description");

  let imageUrl =
    ld.image ||
    metaContent(html, ["og:image", "og:image:url", "twitter:image", "twitter:image:src"]) ||
    microdata(html, "image");
  if (imageUrl) {
    try {
      imageUrl = new URL(imageUrl, baseUrl).toString();
    } catch {
      imageUrl = "";
    }
  }

  const metaPrice = metaContent(html, ["product:price:amount", "og:price:amount", "twitter:data1"]);
  const metaCurrency = metaContent(html, ["product:price:currency", "og:price:currency"]);
  const microPrice = microdata(html, "price");
  const price =
    ld.price ||
    (metaPrice ? formatPrice(metaPrice, metaCurrency.toUpperCase()) : "") ||
    (microPrice ? formatPrice(microPrice, metaCurrency.toUpperCase()) : "");

  return {
    name: name.slice(0, 200),
    price,
    description: description.slice(0, 600),
    imageUrl,
    sourceUrl: baseUrl,
  };
}
