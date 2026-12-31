// Testes v2 SIMULADOS (sem rede real): import-link, anti-SSRF e ai-copy.
import test from "node:test";
import assert from "node:assert";
import { parseProductHtml, formatPrice } from "../lib/import-link.ts";
import { validatePublicUrl, isPrivateOrReservedIp, UnsafeUrlError } from "../lib/ssrf.ts";
import { templateCopy, parseAiCopy, generateCopy } from "../lib/ai-copy.ts";

const OG_HTML = `<html><head>
<meta property="og:title" content="Vestido Longo Branco Plus Size">
<meta property="og:description" content="Tecido leve, tamanhos P ao GG, acompanha faixa.">
<meta property="og:image" content="/img/vestido.jpg">
<meta property="product:price:amount" content="280.00">
<meta property="product:price:currency" content="BRL">
</head><body></body></html>`;

test("import-link: extrai nome/preço/descrição/imagem de OpenGraph", () => {
  const p = parseProductHtml(OG_HTML, "https://loja.exemplo.com/produto/1");
  assert.equal(p.name, "Vestido Longo Branco Plus Size");
  assert.equal(p.price, "R$ 280,00");
  assert.match(p.description, /Tecido leve/);
  assert.equal(p.imageUrl, "https://loja.exemplo.com/img/vestido.jpg");
});

const JSONLD_HTML = `<html><head><title>Loja</title>
<script type="application/ld+json">
{"@context":"https://schema.org","@type":"Product","name":"Cílios Luminlash Kit",
 "description":"Kit com 2 pares, cola inclusa.","image":["https://cdn.exemplo.com/cilios.png"],
 "offers":{"@type":"Offer","price":"49.90","priceCurrency":"BRL"}}
</script></head></html>`;

test("import-link: extrai de JSON-LD Product", () => {
  const p = parseProductHtml(JSONLD_HTML, "https://loja.exemplo.com/p/2");
  assert.equal(p.name, "Cílios Luminlash Kit");
  assert.equal(p.price, "R$ 49,90");
  assert.equal(p.imageUrl, "https://cdn.exemplo.com/cilios.png");
});

test("import-link: sem preço na página, preço fica vazio (nunca inventa)", () => {
  const p = parseProductHtml(`<title>Produto X</title><meta property="og:image" content="https://a.b/x.jpg">`, "https://a.b/p");
  assert.equal(p.price, "");
  assert.equal(p.name, "Produto X");
});

test("formatPrice: formata só valor informado", () => {
  assert.equal(formatPrice("1.299,90", "BRL"), "R$ 1299,90");
  assert.equal(formatPrice("R$ 64,01"), "R$ 64,01");
  assert.equal(formatPrice(""), "");
  assert.equal(formatPrice("abc"), "");
  assert.equal(formatPrice("0"), "");
});

test("SSRF: bloqueia localhost, IPs privados, metadata e esquemas estranhos", () => {
  const blocked = [
    "http://localhost/admin",
    "http://127.0.0.1/",
    "http://10.0.0.5/",
    "http://172.16.1.1/",
    "http://192.168.0.1/",
    "http://169.254.169.254/latest/meta-data/",
    "http://[::1]/",
    "http://[fd00::1]/",
    "file:///etc/passwd",
    "ftp://exemplo.com/x",
    "https://usuario:senha@exemplo.com/",
    "https://exemplo.com:8443/",
    "http://intranet/",
    "http://servidor.local/",
    "não é url",
  ];
  for (const url of blocked) {
    assert.throws(() => validatePublicUrl(url), UnsafeUrlError, url);
  }
  assert.equal(validatePublicUrl("https://www.amazon.com.br/dp/B0EXEMPLO").hostname, "www.amazon.com.br");
  assert.equal(isPrivateOrReservedIp("8.8.8.8"), false);
  assert.equal(isPrivateOrReservedIp("100.64.1.1"), true);
});

test("ai-copy template: gancho com preço, CTA vitrine e exatamente 5 hashtags", () => {
  const copy = templateCopy({ name: "Vestido Longo Branco", price: "R$ 280,00", description: "Tecido leve e fresco. Tamanhos P ao GG." });
  assert.equal(copy.provider, "template");
  assert.match(copy.script, /R\$ 280,00/);
  assert.match(copy.script, /vitrine/i);
  assert.equal((copy.caption.match(/#\S+/g) || []).length, 5);
  assert.equal(copy.benefits.length, 3);
});

test("ai-copy template sem preço: não inventa preço", () => {
  const copy = templateCopy({ name: "Produto Teste" });
  assert.doesNotMatch(copy.script, /R\$/);
  assert.equal((copy.caption.match(/#\S+/g) || []).length, 5);
});

test("parseAiCopy: aceita JSON válido e recusa inválido", () => {
  const good = JSON.stringify({
    title: "Vestido por R$ 280",
    script: "Olha esse vestido por apenas R$ 280! Tecido leve, caimento perfeito. Corre pra vitrine!",
    benefits: ["Tecido leve", "Caimento perfeito", "Tamanhos P ao GG"],
    caption: "Corre que acaba! #Vestido #Moda #Achadinhos #Oferta #TikTokShop",
  });
  assert.equal(parseAiCopy(good, "pollinations")?.provider, "pollinations");
  assert.equal(parseAiCopy("texto sem json", "groq"), null);
  const badTags = JSON.stringify({
    title: "Título ok aqui",
    script: "Roteiro suficientemente longo para passar na validação mínima de tamanho.",
    benefits: ["Um benefício", "Outro benefício"],
    caption: "Legenda com só duas #tags #aqui",
  });
  assert.equal(parseAiCopy(badTags, "groq"), null);
});

test("generateCopy: provedor falhando cai para o template (fetch mockado)", async () => {
  const failingFetch = async () => { throw new Error("rede fora"); };
  const copy = await generateCopy(
    { name: "Produto Teste", price: "R$ 10,00" },
    { fetchFn: failingFetch, env: {} }
  );
  assert.equal(copy.provider, "template");
  assert.match(copy.script, /R\$ 10,00/);
});

test("generateCopy: Pollinations mockado válido é usado", async () => {
  const payload = {
    title: "Produto Teste em oferta",
    script: "Olha esse produto por apenas R$ 10! Qualidade de verdade. Corre pra vitrine e garante o seu!",
    benefits: ["Qualidade de verdade", "Prático no dia a dia", "Preço que cabe no bolso"],
    caption: "Garanta o seu! #Produto #Oferta #Achadinhos #Promo #TikTokShop",
  };
  const mockFetch = async () => ({
    ok: true,
    json: async () => ({ choices: [{ message: { content: JSON.stringify(payload) } }] }),
  });
  const copy = await generateCopy(
    { name: "Produto Teste", price: "R$ 10,00" },
    { fetchFn: mockFetch, env: {} }
  );
  assert.equal(copy.provider, "pollinations");
  assert.equal(copy.title, payload.title);
});
