import assert from "node:assert/strict";
const porta = Number(process.env.RAG_STREAM_FIXTURE_PORT ?? 3010);
assert.ok(Number.isInteger(porta) && porta >= 1024 && porta <= 65535);
const url = `http://127.0.0.1:${porta}`;
assert.equal(await (await fetch(url + "/fixture")).text(), "rag-rh-fixture");
const req = (signal) => ({
  method: "POST", headers: { "content-type": "application/json" }, signal,
  body: JSON.stringify({ messages: [{ role: "user", parts: [{ type: "text", text: "Qual a coparticipação?" }] }] }),
});
const inicio = performance.now();
const resposta = await fetch(url + "/api/chat", req());
assert.equal(resposta.status, 200);
let ttft;
let acumulado = "";
for await (const bytes of resposta.body.pipeThrough(new TextDecoderStream())) {
  acumulado += bytes;
  if (ttft === undefined && acumulado.includes('"type":"text-delta"')) ttft = performance.now() - inicio;
}
assert.ok(acumulado.includes("data: [DONE]") && ttft !== undefined);
const duracao = performance.now() - inicio;
const cancelamento = new AbortController();
const parcial = await fetch(url + "/api/chat", req(cancelamento.signal));
assert.equal(parcial.status, 200);
const leitor = parcial.body.getReader();
await leitor.read();
cancelamento.abort();
await leitor.cancel().catch(() => {});
await new Promise((resolve) => setTimeout(resolve, 250));
const seguinte = await fetch(url + "/api/chat", req());
assert.equal(seguinte.status, 200);
assert.ok((await seguinte.text()).includes("data: [DONE]"));
console.log(JSON.stringify({ ttftMs: Math.round(ttft), duracaoMs: Math.round(duracao), cancelamentoERetomada: true }));
