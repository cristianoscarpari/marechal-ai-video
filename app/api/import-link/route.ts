import { NextResponse } from "next/server";
import { fetchPublic, UnsafeUrlError } from "@/lib/ssrf";
import { parseProductHtml } from "@/lib/import-link";

export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(req: Request) {
  let url = "";
  try {
    const body = (await req.json()) as { url?: unknown };
    url = typeof body.url === "string" ? body.url.trim() : "";
  } catch {
    return NextResponse.json({ error: "Envie o link do produto." }, { status: 400 });
  }
  if (!url || url.length > 2048) {
    return NextResponse.json({ error: "Cole o link completo do produto." }, { status: 400 });
  }
  try {
    const page = await fetchPublic(url, { maxBytes: 2 * 1024 * 1024, timeoutMs: 12_000 });
    if (page.status >= 400) {
      return NextResponse.json(
        { error: `A loja respondeu ${page.status} e não deixou ler a página. Envie a foto do produto que eu faço o resto.` },
        { status: 422 }
      );
    }
    if (!/html|xml|text/.test(page.contentType)) {
      return NextResponse.json({ error: "Esse link não é uma página de produto." }, { status: 422 });
    }
    const product = parseProductHtml(page.body.toString("utf8"), page.finalUrl);
    if (!product.name && !product.imageUrl) {
      return NextResponse.json(
        { error: "Não achei nome nem foto nesse link (a loja pode esconder os dados). Envie a foto do produto." },
        { status: 422 }
      );
    }
    return NextResponse.json({
      ...product,
      imageProxyUrl: product.imageUrl ? `/api/image-proxy?url=${encodeURIComponent(product.imageUrl)}` : "",
    });
  } catch (e) {
    const message = e instanceof UnsafeUrlError ? e.message : "Não consegui importar esse link. Envie a foto do produto.";
    return NextResponse.json({ error: message }, { status: 422 });
  }
}
