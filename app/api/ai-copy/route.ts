import { NextResponse } from "next/server";
import { generateCopy } from "@/lib/ai-copy";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
  }
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 200) : "";
  if (!name) return NextResponse.json({ error: "Informe o nome do produto." }, { status: 400 });
  const price = typeof body.price === "string" ? body.price.trim().slice(0, 80) : "";
  const description = typeof body.description === "string" ? body.description.trim().slice(0, 1000) : "";
  const style = typeof body.style === "string" ? body.style.trim().slice(0, 60) : "";
  const copy = await generateCopy({ name, price, description, style });
  return NextResponse.json(copy);
}
