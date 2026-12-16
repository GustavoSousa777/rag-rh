import { createServer } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { atenderChat } from "@/lib/ai/atender-chat";
import { modeloFixture, trecho } from "../fixtures/modelo";

const porta = Number(process.env.RAG_TEST_PORT ?? 3010);
if (!Number.isInteger(porta) || porta < 1024 || porta > 65535) throw new Error("Porta do harness inválida.");
process.env.GOOGLE_GENERATIVE_AI_API_KEY = "fixture-local-sem-provedor";
process.env.DATABASE_URL = "postgres://fixture@localhost/fixture";
process.env.APP_PUBLIC = "false";
process.env.APP_ORIGIN = "";
process.env.LANGFUSE_BASE_URL = "";
process.env.TRUST_CADDY = "false";
process.env.REDIS_URL = process.env.RAG_TEST_REDIS_URL ?? "";
process.env.AI_DAILY_CALLS = "100000";
process.env.AI_DAILY_TOKEN_RESERVATION = "1000000000";
process.env.RATE_LIMIT_IP ??= "1000";
process.env.RATE_LIMIT_GLOBAL ??= "2000";
process.env.CHAT_CONCURRENCY_GLOBAL ??= "10";

async function* lerCorpo(corpo: ReadableStream<Uint8Array>) {
  const leitor = corpo.getReader();
  try {
    while (true) {
      const { done, value } = await leitor.read();
      if (done) return;
      yield value;
    }
  } finally {
    await leitor.cancel().catch(() => {});
    leitor.releaseLock();
  }
}

const servidor = createServer(async (entrada, saida) => {
  if (entrada.url === "/fixture" && entrada.method === "GET") {
    saida.writeHead(200, { "Content-Type": "text/plain" }).end("rag-rh-fixture");
    return;
  }
  if (entrada.url !== "/api/chat" || entrada.method !== "POST") {
    saida.writeHead(404).end();
    return;
  }
  const cancelamento = new AbortController();
  saida.on("close", () => { if (!saida.writableFinished) cancelamento.abort(); });
  const opcoes: RequestInit & { duplex: "half" } = {
    method: "POST",
    headers: Object.entries(entrada.headers).flatMap<[string, string]>(([k, v]) => typeof v === "string" ? [[k, v]] : []),
    body: Readable.toWeb(entrada) as unknown as BodyInit,
    duplex: "half",
    signal: cancelamento.signal,
  };
  const inicio = new Request(`http://127.0.0.1:${porta}/api/chat`, opcoes);
  try {
    const resposta = await atenderChat(inicio, {
      modelo: () => modeloFixture(Number(process.env.RAG_TEST_DELAY_MS ?? 80)),
      buscarTrechos: async () => [trecho],
      versaoPronta: async () => trecho.versao,
    });
    resposta.headers.forEach((valor, nome) => saida.setHeader(nome, valor));
    saida.writeHead(resposta.status);
    if (resposta.body) await pipeline(Readable.from(lerCorpo(resposta.body)), saida);
    else saida.end();
  } catch {
    if (!saida.headersSent) saida.writeHead(500);
    if (!saida.destroyed) saida.end();
  }
});

servidor.listen(porta, "127.0.0.1", () => console.info(`Fixture local em 127.0.0.1:${porta}`));
