# MARECHAL AI VIDEO v2 — link ou foto → tudo pronto

Cole o **link do produto** OU envie a **foto**: o site lê nome/preço/descrição/foto da página,
a IA escreve roteiro, título e legenda com 5 hashtags, e o vídeo vertical **9:16 (720×1280, ~14s)**
é montado e gravado **no próprio navegador, sem custo e sem chave** (canvas + MediaRecorder,
MP4 quando o navegador suporta, senão WebM). Next.js 15 + React 19 + TypeScript, mobile-first,
preto e verde neon, pt-BR.

## Como funciona (v2, modo principal grátis)
1. **Link ou foto**: `POST /api/import-link` busca a página com proteção anti-SSRF (só http/https
   público, portas 80/443, bloqueio de localhost/IPs privados/metadata, DNS conferido, poucos
   redirects validados um a um, timeout e limite de 2 MB) e extrai nome, preço, descrição e imagem
   de OpenGraph/Twitter/JSON-LD/microdata. **Preço que a página não informa fica em branco — nunca inventado.**
   Lojas que bloqueiam robôs (403/captcha) retornam erro claro pedindo a foto.
2. **Texto por IA gratuita**: `POST /api/ai-copy` tenta, nesta ordem, Pollinations (anônimo, sem chave),
   Groq (`GROQ_API_KEY`), Gemini (`GEMINI_API_KEY`), OpenRouter modelo `:free` (`OPENROUTER_API_KEY`)
   e, por último, um template local que sempre entrega. Resposta da IA é validada (JSON, tamanhos,
   exatamente 5 hashtags); inválida cai para o próximo provedor. A tela mostra qual provedor foi usado.
3. **Vídeo no navegador** (`lib/video-maker.ts`): fundo desfocado da própria foto, zoom/pan suave,
   tarja de preço pulsante, legendas grandes por cena (gancho → 3 benefícios → CTA "vitrine"),
   barra de progresso, gravação via `canvas.captureStream` + `MediaRecorder` (prefere MP4).
   Foto vinda de link externo passa por `GET /api/image-proxy` (anti-SSRF, só imagem, máx. 8 MB)
   para não travar no CORS do canvas.
4. **Voz**: `speechSynthesis` pt-BR toca durante a montagem/prévia. Limite honesto: a voz **não entra
   no arquivo baixado** (o navegador não permite capturar essa fala); o vídeo sai com legendas.

### Limites honestos do modo grátis
- É uma **animação profissional da foto** (zoom/pan/legendas), não vídeo gerado por modelo de IA.
- Pollinations/Groq/Gemini/OpenRouter free têm **limites de uso e podem sair do ar**; por isso a cadeia
  com fallback até o template local. Nenhum deles é "ilimitado garantido".
- Importação depende dos dados que a loja expõe na página; preço/foto podem faltar.
- MediaRecorder: Chrome/Android grava MP4 ou WebM conforme a versão; a extensão do download reflete o real.

## Modo IA de vídeo avançado (opcional, pago)
O fluxo v1.2 continua em "Modo IA de vídeo avançado": modelo image-to-video via Hugging Face/fal-ai.
**O Hugging Face não tem mais crédito grátis mensal — é pago por uso** e exige `HF_TOKEN` no servidor.
Sem token/saldo, esse modo responde erro claro e o modo grátis segue funcionando.

---

Vídeo publicitário **vertical 9:16** a partir da foto do produto. Next.js 15 + React 19 + TypeScript, mobile-first, preto e verde neon, pt-BR.

## Como funciona
1. Usuário envia foto (JPG/PNG/WebP, até 8 MB), nome, preço, descrição e estilo.
2. O navegador chama `POST /api/product-video` (somente servidor).
3. O servidor monta o prompt (9:16, produto idêntico à foto, movimento de anúncio) e **só submete** o pedido na **fila da fal-ai** via Hugging Face Inference Providers:
   `POST https://router.huggingface.co/fal-ai/{modelo}?_subdomain=queue`
   com `Authorization: Bearer HF_TOKEN` — **o token nunca vai ao navegador**.
   A resposta traz `request_id`/`status_url`/`response_url`; o servidor devolve ao navegador apenas `{ status: "queued", taskId }` e a função termina na hora (nada de requisição longa presa na Vercel).
4. A página consulta `GET /api/product-video/status?id=<taskId>` a cada 4s (até 5 min). Esse endpoint valida o ID (só UUID, anti-SSRF) e consulta a URL guardada no registro da tarefa — a `status_url`/`response_url` devolvida pelo provedor quando passa na validação de domínio (`router.huggingface.co` + `/requests/{id}`), senão reconstruída com o **identificador completo do modelo usado na submissão** (ex.: `wan/v2.2-a14b/image-to-video`, sem truncar), preservando `?_subdomain=queue`. Trocar `HF_VIDEO_MODEL` depois não quebra a consulta de tarefas já criadas. e responde `{ status: queued|processing|completed|failed, video? }`.
5. Ao concluir (`COMPLETED`), o servidor busca o resultado (`{ video: { url } }`) e a tela mostra o vídeo com botão de baixar.

Documentação oficial do formato fila/polling:
- Hugging Face Inference Providers: https://huggingface.co/docs/inference-providers/index
- fal.ai Queue API: https://fal.ai/docs/documentation/model-apis/inference/queue

## Modelo padrão e custo
- Padrão econômico: **`wan-i2v`** (Wan 2.1 image-to-video) em **480p**, `aspect_ratio: 9:16`, `num_frames: 81`, `frames_per_second: 16` (**≈5 segundos**).
- **15 segundos NÃO é suportado neste modelo**: o schema documentado é `num_frames` 81–100 e `frames_per_second` 5–24, sem parâmetro `duration`. Por isso o site gera ~5s e avisa isso na tela. Modelo com 15s documentado existe (ex.: Wan 2.6, `duration` 5/10/15), mas sem 480p e mais caro — troca só via `HF_VIDEO_MODEL` + ajuste de parâmetros, com decisão do dono.
- Parâmetros conferidos no schema do endpoint: `image_url` e `prompt` obrigatórios; `aspect_ratio` aceita `auto|16:9|9:16|1:1`; `resolution` aceita `480p|720p`. Fontes: schema espelhado do endpoint em https://www.genbaz.io/models/fal-ai/wan-i2v?tab=details e tipos gerados do schema em https://docs.rs/fal/latest/fal/endpoints/fal_ai/wan_i2v/struct.WanI2VRequest.html . **Ressalva honesta:** a página oficial do `wan-i2v` não aparece mais na busca da fal.ai (endpoint antigo); o endpoint Wan com página oficial atual é `fal-ai/wan/v2.2-a14b/image-to-video` (https://fal.ai/models/fal-ai/wan/v2.2-a14b/image-to-video/api), com os mesmos nomes de parâmetros e `num_frames` 17–161. Se o `wan-i2v` sair do ar, troque `HF_VIDEO_MODEL=wan/v2.2-a14b/image-to-video`.
- **`image_url` com data URI base64**: a página do `wan-i2v` descreve apenas "URL of the input image", sem citar data URI. Modelos fal vizinhos documentam explicitamente "publicly accessible or base64 data URI" (ex.: https://fal.ai/models/wan/v2.6/image-to-video/api e https://fal.ai/models/fal-ai/wan-25-preview/image-to-video/api), e o SDK do HF envia `image_url` como data URI no image-to-video via fal. Mantemos a data URI **com ressalva: não confirmado documentalmente para o wan-i2v especificamente** — só o teste com token/créditos reais confirma. Se o provedor recusar (422), a tela mostra o erro e o caminho é trocar de modelo ou hospedar a foto em URL pública.
- Via Hugging Face: o router expõe o provedor fal-ai em `https://router.huggingface.co/fal-ai/{modelo}?_subdomain=queue` (docs: https://huggingface.co/docs/inference-providers/index). O mapeamento específico do `wan-i2v` nesse router **não foi confirmado em página oficial** — depende de teste com token real.
- Alternativa mais pesada e cara: `wan/v2.2-a14b/image-to-video` (cobrança por segundo de vídeo; 720p custa mais que 480p). Troque via `HF_VIDEO_MODEL`, sem tocar no código.
- Hugging Face Inference Providers: **não há mais crédito grátis mensal**; é **pago por uso** (erro 402 tratado na tela). **Não há geração gratuita ilimitada.**

## Limitações reais
- Arquitetura assíncrona: nenhuma função espera a geração. Submit e cada consulta de status são chamadas curtas, bem abaixo do limite de ~60s da Vercel Hobby. Quem espera é o navegador (polling até 5 min); se a fila passar disso, a tela avisa com honestidade e para de esperar.
- Erros tratados com mensagem clara: 401/403 token recusado, 402 créditos esgotados, 422 parâmetros recusados, 429 limite de uso, 503 modelo indisponível, `FAILED` na fila e timeout de fila.
- Modelo de IA pode alterar detalhes do produto. **Confira o vídeo antes de publicar** (produto diferente do anunciado gera punição em marketplace).

## Variáveis de ambiente
| Variável | Onde | Obrigatória |
|---|---|---|
| `HF_TOKEN` | Servidor (Vercel) | Não — só p/ modo IA avançado pago; sem ela esse modo responde 503 explicando |
| `GROQ_API_KEY` / `GEMINI_API_KEY` / `OPENROUTER_API_KEY` | Servidor | Não — IAs de texto gratuitas opcionais (Pollinations já funciona sem chave) |
| `HF_VIDEO_MODEL` | Servidor | Não — padrão `wan-i2v` |
| `HF_VIDEO_ENDPOINT` | Servidor | Não — endpoint completo alternativo do provedor |
| `NEXT_PUBLIC_ADSENSE_CLIENT` | Público | Não — futuro AdSense; sem ela só aparece o espaço reservado |

Nunca crie `NEXT_PUBLIC_HF_TOKEN`. Token exposto no cliente = token roubado.

## Rodar local
```bash
npm install
cp .env.example .env.local   # preencha HF_TOKEN
npm run dev
```

## Publicar pelo celular (GitHub + Vercel, custo inicial R$ 0)
1. **GitHub** (app ou site): crie o repositório `marechal-ai-video` e envie os arquivos deste ZIP (sem `node_modules` e sem `.next`).
2. **Vercel** (vercel.com, login com GitHub): *Add New → Project → Import* o repositório `marechal-ai-video`.
3. Em **Environment Variables**, adicione `HF_TOKEN` com seu token do Hugging Face (huggingface.co → Settings → Access Tokens). Opcional: `HF_VIDEO_MODEL`.
4. Toque em **Deploy** e aguarde. O endereço público só existe depois que o deploy confirmar — não antes.
5. Abra o endereço no Motorola, envie uma foto e teste. Se aparecer erro de créditos, é falta de saldo pago no HF, não defeito do site. O modo grátis (link/foto) não precisa disso. Se der timeout de fila, tente de novo em horário de menos fila.

## Publicidade
Componente `components/AdSlot.tsx` reserva topo e rodapé. Com `NEXT_PUBLIC_ADSENSE_CLIENT` configurado e conta AdSense aprovada, o script carrega; sem isso, nenhum anúncio real é exibido.

## Scripts
`npm run dev` · `npm run build` · `npm start` · `npm run typecheck` · `npm test` (testes simulados com provedor mockado local, zero créditos; requer build prévio)

## Proteções implementadas
- **Validação de imagem** no cliente e no servidor: só JPG/PNG/WebP, máx. 8 MB, e o servidor confere a **assinatura real e a estrutura decodificável do arquivo** (`lib/image.ts`, sem dependência nova: chunks/CRC e descompressão do IDAT no PNG, marcadores/SOF/SOS/EOI no JPEG, chunks/dimensões no WebP), rejeitando truncado/corrompido com erro claro antes de gastar crédito.
- **Anti-duplicata**: botão e campos travados durante envio/geração; chave de idempotência (hash SHA-256 da imagem+campos) enviada pelo cliente; o servidor **reserva a chave atomicamente antes de chamar o provedor** (check+set síncronos em `lib/idempotency.ts`): duplicata simultânea recebe **409** sem chamar o provedor; duplicata após concluir recebe a mesma tarefa; falha do provedor libera a reserva para nova tentativa. **A idempotência em memória NÃO oferece garantia global entre instâncias serverless**: cada instância da Vercel tem seu próprio mapa, então a mesma chave em duas instâncias pode chamar o provedor duas vezes. É best-effort por instância/janela; garantia global exigiria banco com chave única (Neon/Supabase).
- **Progresso**: etapas enviando → na fila → gerando → pronto/erro, com tempo decorrido na tela.
- **Teto de consulta**: polling a cada 4s, máx. 75 tentativas (~5 min); depois para com erro honesto e botão **"Consultar esta tarefa de novo"** (sem novo gasto).
- **Expiração/limpeza**: tarefas registradas no navegador com timestamp e limpas após **24h**; no servidor, mapa de idempotência com TTL de 10 min e limpeza a cada requisição. Sem banco, não há histórico permanente — limitação assumida do custo R$ 0.
- **Download**: botão de baixar o MP4 só aparece com status `completed` e URL real do vídeo. Nada de vídeo fictício/simulado.

## Persistência, segurança de consulta e custos
- **Sem banco de dados (custo R$ 0)**: o ID e o segredo da tarefa ficam no navegador (24h), mas o registro no servidor é **volátil** (memória da instância serverless). Reinicialização ou troca de instância apaga o registro e a consulta falha honestamente com 404 genérico — nesse caso, gere de novo. Evolução futura sem contratar agora: banco gratuito como **Neon** ou **Supabase**.
- **Token de tarefa**: na submissão o servidor gera um segredo aleatório (crypto, 32 bytes) e guarda só o **hash SHA-256** em memória. `GET /api/product-video/status` exige o segredo **exclusivamente** no header `x-task-secret` (query string é recusada, para o segredo não vazar em log/histórico); sem segredo, com segredo errado ou registro expirado, responde **404 genérico** sem vazar se a tarefa existe. Alterar o ID não dá acesso à tarefa de outro usuário.
- **Controle de custos**: a trava de "uma geração por vez" existe **só no navegador** (botão travado até concluir/falhar/expirar) e a idempotência do servidor é best-effort por instância — **não há trava global do site**; outras abas, pessoas ou instâncias podem gerar ao mesmo tempo e consumir créditos. A interface avisa **antes** de gerar que a submissão consome créditos do Hugging Face do dono do site, que não há crédito grátis mensal e é pago por uso. Se o provedor informar custo/uso, a tela exibe; se não informar, nenhum número é inventado.
