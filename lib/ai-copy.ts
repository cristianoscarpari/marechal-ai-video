/** Roteiro/legenda/título de anúncio pt-BR com cadeia de IAs gratuitas e fallback local. */

export interface CopyInput {
  name: string;
  price?: string;
  description?: string;
  style?: string;
}

export interface CopyResult {
  title: string;
  script: string;
  caption: string;
  benefits: string[];
  provider: "pollinations" | "groq" | "gemini" | "openrouter" | "template";
}

const FALLBACK_TAGS = ["#Achadinhos", "#Oferta", "#TikTokShop", "#ComprasOnline", "#PromoDoDia"];

function hashtagsFrom(name: string): string[] {
  const words = name
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !/^(para|com|sem|plus|size|novo|nova)$/i.test(w))
    .slice(0, 2)
    .map((w) => "#" + w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
  const tags = [...words];
  for (const t of FALLBACK_TAGS) {
    if (tags.length >= 5) break;
    if (!tags.includes(t)) tags.push(t);
  }
  return tags.slice(0, 5);
}

function benefitsFrom(description: string): string[] {
  const parts = description
    .split(/[.;\n•·|]/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter((p) => p.length >= 12 && p.length <= 90)
    .slice(0, 3);
  const generic = [
    "Qualidade que você vê de perto",
    "Prático para o dia a dia",
    "Confira os detalhes na vitrine",
  ];
  while (parts.length < 3) parts.push(generic[parts.length]);
  return parts;
}

/** Último fallback: sempre entrega algo, sem inventar preço nem especificação. */
export function templateCopy(input: CopyInput): CopyResult {
  const name = input.name.trim() || "esse produto";
  const price = (input.price || "").trim();
  const benefits = benefitsFrom(input.description || "");
  const hook = price
    ? `Olha isso: ${name} por apenas ${price}!`
    : `Olha isso: ${name} que está fazendo sucesso!`;
  const script = [
    hook,
    ...benefits.map((b) => b.replace(/[.!]+$/, "") + "."),
    "Corre pra vitrine e garante o seu antes que acabe!",
  ].join(" ");
  const title = (price ? `${name} — ${price}` : name).slice(0, 90);
  const caption = `${hook} ${benefits[0]}. Link na vitrine 👇 ${hashtagsFrom(name).join(" ")}`;
  return { title, script, caption, benefits, provider: "template" };
}

function countHashtags(text: string): number {
  return (text.match(/#[\p{L}\p{N}_]+/gu) || []).length;
}

/** Valida a resposta da IA; retorna null se inválida (cai para o próximo provedor). */
export function parseAiCopy(raw: string, provider: CopyResult["provider"]): CopyResult | null {
  const jsonText = raw.replace(/```(?:json)?/gi, "").trim();
  const start = jsonText.indexOf("{");
  const end = jsonText.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(jsonText.slice(start, end + 1));
  } catch {
    return null;
  }
  const title = typeof data.title === "string" ? data.title.trim() : "";
  const script = typeof data.script === "string" ? data.script.trim() : "";
  let caption = typeof data.caption === "string" ? data.caption.trim() : "";
  const benefits = Array.isArray(data.benefits)
    ? data.benefits.filter((b): b is string => typeof b === "string" && b.trim().length >= 4).map((b) => b.trim().slice(0, 90)).slice(0, 3)
    : [];
  if (title.length < 4 || title.length > 120) return null;
  if (script.length < 40 || script.length > 1200) return null;
  if (caption.length < 20 || caption.length > 600) return null;
  if (benefits.length < 2) return null;
  if (countHashtags(caption) === 0 && Array.isArray(data.hashtags)) {
    const tags = data.hashtags
      .filter((t): t is string => typeof t === "string")
      .map((t) => (t.startsWith("#") ? t : "#" + t).replace(/\s+/g, ""));
    if (tags.length === 5) caption = `${caption} ${tags.join(" ")}`;
  }
  if (countHashtags(caption) !== 5) return null;
  return { title, script, caption, benefits, provider };
}

function prompt(input: CopyInput): string {
  const priceLine = input.price?.trim()
    ? `Preço confirmado: ${input.price.trim()} (use no gancho dos primeiros 2 segundos).`
    : "Preço NÃO informado: não invente preço nem desconto.";
  return [
    "Você é redator de anúncios curtos para TikTok Shop, em português brasileiro natural, sem voz robotizada.",
    `Produto: ${input.name}`,
    priceLine,
    input.description ? `Descrição: ${input.description}` : "Sem descrição detalhada: não invente especificações.",
    `Estilo: ${input.style || "Comercial direto"}`,
    "Responda SOMENTE com JSON válido, sem markdown, neste formato:",
    '{"title":"título curto","script":"roteiro falado de 12 a 15 segundos com gancho, benefícios e CTA para a vitrine","benefits":["benefício 1","benefício 2","benefício 3"],"caption":"legenda do post terminando com exatamente 5 hashtags"}',
  ].join("\n");
}

type FetchFn = typeof fetch;

async function postJson(fetchFn: FetchFn, url: string, headers: Record<string, string>, body: unknown, timeoutMs: number): Promise<unknown> {
  const res = await fetchFn(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function openAiText(data: unknown): string {
  const choices = (data as { choices?: { message?: { content?: string } }[] })?.choices;
  return choices?.[0]?.message?.content || "";
}

export interface CopyDeps {
  fetchFn?: FetchFn;
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
}

/**
 * Cadeia gratuita: Pollinations (sem chave) → Groq → Gemini → OpenRouter :free → template.
 * Qualquer falha/invalidade cai para o próximo; o template garante entrega.
 */
export async function generateCopy(input: CopyInput, deps: CopyDeps = {}): Promise<CopyResult> {
  const fetchFn = deps.fetchFn || fetch;
  const env = deps.env || process.env;
  const timeoutMs = deps.timeoutMs ?? 12_000;
  const text = prompt(input);
  const messages = [{ role: "user", content: text }];

  const attempts: { provider: CopyResult["provider"]; run: () => Promise<string> }[] = [
    {
      provider: "pollinations",
      run: async () => openAiText(await postJson(fetchFn, "https://text.pollinations.ai/openai", {}, { model: "openai", messages }, timeoutMs)),
    },
  ];
  if (env.GROQ_API_KEY) {
    attempts.push({
      provider: "groq",
      run: async () =>
        openAiText(await postJson(fetchFn, "https://api.groq.com/openai/v1/chat/completions",
          { Authorization: `Bearer ${env.GROQ_API_KEY}` },
          { model: env.GROQ_MODEL || "llama-3.3-70b-versatile", messages, temperature: 0.7 }, timeoutMs)),
    });
  }
  if (env.GEMINI_API_KEY) {
    attempts.push({
      provider: "gemini",
      run: async () => {
        const model = env.GEMINI_MODEL || "gemini-2.0-flash";
        const data = (await postJson(fetchFn,
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
          { "x-goog-api-key": env.GEMINI_API_KEY as string },
          { contents: [{ parts: [{ text }] }] }, timeoutMs)) as {
          candidates?: { content?: { parts?: { text?: string }[] } }[];
        };
        return data.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
      },
    });
  }
  if (env.OPENROUTER_API_KEY) {
    attempts.push({
      provider: "openrouter",
      run: async () =>
        openAiText(await postJson(fetchFn, "https://openrouter.ai/api/v1/chat/completions",
          { Authorization: `Bearer ${env.OPENROUTER_API_KEY}` },
          { model: env.OPENROUTER_MODEL || "meta-llama/llama-3.3-70b-instruct:free", messages }, timeoutMs)),
    });
  }

  for (const attempt of attempts) {
    try {
      const parsed = parseAiCopy(await attempt.run(), attempt.provider);
      if (parsed) return parsed;
    } catch {
      // provedor fora do ar/limite: tenta o próximo
    }
  }
  return templateCopy(input);
}
