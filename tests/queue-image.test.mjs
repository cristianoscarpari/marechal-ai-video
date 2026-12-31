// Testes SIMULADOS (sem provedor, zero créditos): URLs da fila com modelo
// completo, tarefa guardando modelo/URLs e validação decodificável de imagem.
import test from "node:test";
import assert from "node:assert";
import { buildStatusUrl, buildResponseUrl, validateProviderQueueUrl } from "../lib/queue-urls.ts";
import { registerTask, getTask } from "../lib/tasks.ts";
import { validateImage } from "../lib/image.ts";

const ID = "123e4567-e89b-12d3-a456-426614174000";
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=",
  "base64"
);

test("status/response preservam o modelo COMPLETO com barras", () => {
  assert.equal(
    buildStatusUrl("wan/v2.2-a14b/image-to-video", ID),
    `https://router.huggingface.co/fal-ai/wan/v2.2-a14b/image-to-video/requests/${ID}/status?_subdomain=queue`
  );
  assert.equal(
    buildResponseUrl("fal-ai/wan/v2.2-a14b/image-to-video", ID),
    `https://router.huggingface.co/fal-ai/wan/v2.2-a14b/image-to-video/requests/${ID}?_subdomain=queue`
  );
  assert.equal(
    buildStatusUrl("wan-i2v", ID),
    `https://router.huggingface.co/fal-ai/wan-i2v/requests/${ID}/status?_subdomain=queue`
  );
});

test("URL do provedor só é aceita no domínio oficial e da própria tarefa", () => {
  const good = `https://router.huggingface.co/fal-ai/wan/v2.2-a14b/image-to-video/requests/${ID}/status`;
  assert.equal(validateProviderQueueUrl(good, ID, "status"), good + "?_subdomain=queue");
  assert.equal(validateProviderQueueUrl(`https://evil.example/fal-ai/x/requests/${ID}/status`, ID, "status"), undefined);
  assert.equal(validateProviderQueueUrl(`https://router.huggingface.co/fal-ai/x/requests/outro-id/status`, ID, "status"), undefined);
  assert.equal(validateProviderQueueUrl("x/requests/" + ID + "/status", ID, "status"), undefined);
});

test("tarefa guarda modelo e URLs da submissão (troca de HF_VIDEO_MODEL não quebra)", () => {
  registerTask(ID, { model: "wan/v2.2-a14b/image-to-video" });
  const t = getTask(ID);
  assert.equal(t.model, "wan/v2.2-a14b/image-to-video");
  assert.ok(t.statusUrl.includes("/fal-ai/wan/v2.2-a14b/image-to-video/requests/"));
  assert.ok(t.responseUrl.endsWith(`/requests/${ID}?_subdomain=queue`));
  // URL pronta e válida do provedor é preferida:
  const ID2 = "123e4567-e89b-12d3-a456-426614174001";
  registerTask(ID2, {
    model: "wan-i2v",
    providerStatusUrl: `https://router.huggingface.co/fal-ai/wan-i2v/requests/${ID2}/status`,
    providerResponseUrl: `https://evil.example/requests/${ID2}`,
  });
  const t2 = getTask(ID2);
  assert.ok(t2.statusUrl.startsWith("https://router.huggingface.co/fal-ai/wan-i2v/"));
  assert.ok(t2.responseUrl.startsWith("https://router.huggingface.co/fal-ai/wan-i2v/")); // reconstruída
});

test("imagem válida mínima decodifica; corrompida/truncada é rejeitada", () => {
  const ok = validateImage("image/png", PNG);
  assert.equal(ok.ok, true);
  assert.equal(ok.width, 1);
  assert.equal(validateImage("image/png", PNG.subarray(0, PNG.length - 10)).ok, false); // truncada
  const corrupt = Buffer.from(PNG);
  corrupt[40] ^= 0xff; // adultera dados/CRC
  assert.equal(validateImage("image/png", corrupt).ok, false);
  assert.equal(validateImage("image/png", Buffer.from("hello")).ok, false);
  assert.equal(validateImage("image/jpeg", Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0])).ok, false);
  assert.equal(validateImage("image/webp", Buffer.from("RIFFxxxxWEBPVP8L")).ok, false);
});
