// Testes SIMULADOS (sem provedor, sem créditos): reserva atômica de idempotência.
import test from "node:test";
import assert from "node:assert";
import { reserveIdempotency, completeIdempotency, releaseIdempotency, __resetIdempotencyForTests } from "../lib/idempotency.ts";

test("duas reservas simultâneas com a mesma chave: só uma vence", () => {
  __resetIdempotencyForTests();
  const a = reserveIdempotency("chave-teste-123456");
  const b = reserveIdempotency("chave-teste-123456");
  assert.equal(a.kind, "reserved");
  assert.equal(b.kind, "pending"); // segunda NÃO chama o provedor
});

test("após concluir, duplicata recebe a mesma tarefa", () => {
  __resetIdempotencyForTests();
  const a = reserveIdempotency("chave-teste-abcdef");
  completeIdempotency("chave-teste-abcdef", a.reservation, { taskId: "t1", taskSecret: "s1" });
  const b = reserveIdempotency("chave-teste-abcdef");
  assert.equal(b.kind, "done");
  assert.equal(b.entry.taskId, "t1");
});

test("falha libera a reserva e permite nova tentativa", () => {
  __resetIdempotencyForTests();
  const a = reserveIdempotency("chave-teste-999999");
  releaseIdempotency("chave-teste-999999", a.reservation);
  assert.equal(reserveIdempotency("chave-teste-999999").kind, "reserved");
});

test("quem não reservou não consegue liberar/concluir", () => {
  __resetIdempotencyForTests();
  reserveIdempotency("chave-teste-zzzzzz");
  releaseIdempotency("chave-teste-zzzzzz", "token-errado");
  assert.equal(reserveIdempotency("chave-teste-zzzzzz").kind, "pending");
});
