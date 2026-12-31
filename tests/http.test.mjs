// Testes HTTP com provedor MOCKADO local (SIMULADO, zero créditos).
// Requer build prévio (npm run build). Sobe mock + next start em portas locais.
import test, { before, after } from "node:test";
import assert from "node:assert";
import http from "node:http";
import { spawn } from "node:child_process";

const TASK = "123e4567-e89b-12d3-a456-426614174000";
let providerCalls = 0;
let mock, app;
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=";

before(async () => {
  mock = http.createServer((req, res) => {
    providerCalls++;
    let b = ""; req.on("data", (c) => (b += c));
    req.on("end", () => setTimeout(() => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ request_id: TASK, status_url: `x/requests/${TASK}/status`, response_url: `x/requests/${TASK}` }));
    }, 300)); // demora p/ forçar simultaneidade
  });
  await new Promise((r) => mock.listen(4011, r));
  app = spawn("npx", ["next", "start", "-p", "4012"], {
    cwd: new URL("..", import.meta.url).pathname,
    env: { ...process.env, HF_TOKEN: "token-falso-de-teste", HF_VIDEO_ENDPOINT: "http://127.0.0.1:4011/submit" },
    stdio: "ignore",
  });
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch("http://127.0.0.1:4012/"); if (r.ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
});
after(() => { app?.kill(); mock?.close(); });

const post = (body) => fetch("http://127.0.0.1:4012/api/product-video", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});

test("imagem falsa recusada (400), provedor não chamado", async () => {
  const beforeCalls = providerCalls;
  const r = await post({ image: "data:image/png;base64,aGVsbG8=", name: "X", idempotencyKey: "chave-falsa-123456" });
  assert.equal(r.status, 400);
  assert.equal(providerCalls, beforeCalls);
});

test("duplicata simultânea: provedor chamado 1 vez, segunda recebe 409", async () => {
  const body = { image: PNG, name: "Produto", idempotencyKey: "chave-simultanea-123" };
  const beforeCalls = providerCalls;
  const [r1, r2] = await Promise.all([post(body), post(body)]);
  const codes = [r1.status, r2.status].sort();
  assert.deepEqual(codes, [202, 409]);
  assert.equal(providerCalls, beforeCalls + 1);
  const ok = r1.status === 202 ? await r1.json() : await r2.json();
  globalThis.__task = ok;
});

test("segredo via query é recusado (404); via header passa da validação", async () => {
  const { taskId, taskSecret } = globalThis.__task;
  const viaQuery = await fetch(`http://127.0.0.1:4012/api/product-video/status?id=${taskId}&secret=${taskSecret}`);
  assert.equal(viaQuery.status, 404);
  const viaHeader = await fetch(`http://127.0.0.1:4012/api/product-video/status?id=${taskId}`, {
    headers: { "x-task-secret": taskSecret },
  });
  // Passou da autenticação da tarefa: o erro agora é do provedor mockado
  // (status_url real do HF com token falso -> 502), não 404 de segredo.
  assert.notEqual(viaHeader.status, 404);
});

test("ID inválido/SSRF recusado (400)", async () => {
  const r = await fetch("http://127.0.0.1:4012/api/product-video/status?id=../../etc", { headers: { "x-task-secret": "x" } });
  assert.equal(r.status, 400);
});
