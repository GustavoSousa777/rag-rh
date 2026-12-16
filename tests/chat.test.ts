import { beforeAll, describe, expect, it, vi } from "vitest";
import { atenderChat } from "@/lib/ai/atender-chat";
import { modeloFixture, trecho } from "./fixtures/modelo";

beforeAll(() => {
  process.env.GOOGLE_GENERATIVE_AI_API_KEY = "fixture-local-sem-provedor";
  process.env.DATABASE_URL = "postgres://fixture@localhost/fixture";
  process.env.CHAT_CONCURRENCY_GLOBAL = "1";
  process.env.CHAT_TIMEOUT_MS = "1200";
});

const req = (text = "Qual é a coparticipação?", signal?: AbortSignal) => new Request("http://localhost/api/chat", {
  method: "POST", headers: { "Content-Type": "application/json" }, signal,
  body: JSON.stringify({ messages: [{ role: "user", parts: [{ type: "text", text }] }] }),
});
const deps = (model = modeloFixture()) => ({
  modelo: () => model, buscarTrechos: async () => [trecho], versaoPronta: async () => trecho.versao,
});

describe("entrada normal do chat com provedor determinístico", () => {
  it("streama o texto e publica apenas metadados validados de fontes", async () => {
    const resposta = await atenderChat(req(), deps());
    expect(resposta.status).toBe(200);
    expect(resposta.headers.get("x-request-id")).toMatch(/^[\da-f-]{36}$/);
    expect(resposta.headers.get("content-type")).toContain("text/event-stream");
    const sse = await resposta.text();
    expect(sse).toContain('"type":"text-delta"');
    expect(sse).toContain("20% [F1]");
    expect(sse).toContain('"type":"data-fontes"');
    expect(sse).toContain('"secao":"2.2"');
    expect(sse).not.toContain("Fonte interna da fixture");
    expect(sse).not.toContain("tool-output");
  });

  it("fora do stream distingue ausência de fontes, falha de dependência e saudação", async () => {
    const modelo = modeloFixture();
    const vazia = await atenderChat(req(), { ...deps(modelo), buscarTrechos: async () => [] });
    expect(await vazia.text()).toContain("Não encontrei");
    expect(modelo.doStreamCalls).toHaveLength(0);
    const falha = await atenderChat(req(), { ...deps(), buscarTrechos: async () => { throw new Error("texto sensível"); } });
    expect(falha.status).toBe(503);
    expect(await falha.text()).not.toContain("texto sensível");
    const saudacao = await atenderChat(req("Olá"), { ...deps(), versaoPronta: async () => { throw new Error("nunca"); } });
    expect(await saudacao.text()).toContain("Olá!");
  });

  it("cancela o provedor e libera a vaga após cancelar o corpo SSE", async () => {
    const cancelou = vi.fn();
    const comecou = vi.fn();
    const lenta = await atenderChat(req(), deps(modeloFixture(2000, { comecou, cancelou })));
    const leitor = lenta.body!.getReader();
    await leitor.read();
    await vi.waitFor(() => expect(comecou).toHaveBeenCalledOnce());
    const ocupada = await atenderChat(req(), deps());
    expect(ocupada.status).toBe(503);
    await leitor.cancel();
    await vi.waitFor(() => expect(cancelou).toHaveBeenCalledOnce());
    await vi.waitFor(async () => {
      const resposta = await atenderChat(req(), deps());
      expect(resposta.status).toBe(200);
      await resposta.text();
    });
  });

  it("encerra uma geração que excede o timeout e libera o semáforo", async () => {
    const cancelou = vi.fn();
    const lenta = await atenderChat(req(), deps(modeloFixture(2500, { cancelou })));
    expect(await lenta.text()).toContain("demorou mais");
    expect(cancelou).toHaveBeenCalledOnce();
    const outra = await atenderChat(req(), deps());
    expect(outra.status).toBe(200);
    await outra.text();
  });
});
