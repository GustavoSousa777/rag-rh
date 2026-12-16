import { MockLanguageModelV4 } from "ai/test";
import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { setTimeout } from "node:timers/promises";
import type { Trecho } from "@/lib/rag/retriever";

export const trecho: Trecho = {
  id: "fixture-2.2", documento: "manual-politicas-rh", versao: "versao-fixture",
  secao: "2.2", capitulo: "2", titulo: "Plano de Saúde", pagina: 4, paginaFinal: 4,
  conteudo: "Fonte interna da fixture. A coparticipação é de 20%.", similaridade: 0.9,
};

const usage = {
  inputTokens: { total: 30, noCache: 30, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 10, text: 10, reasoning: undefined },
};

export function modeloFixture(atraso = 60, callbacks?: { comecou?: () => void; cancelou?: () => void }) {
  return new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "tool-call", toolCallId: "consulta-fixture", toolName: "buscarPolitica", input: JSON.stringify({ consulta: "plano de saúde" }) }],
      finishReason: { unified: "tool-calls", raw: undefined },
      usage,
      warnings: [],
    }),
    doStream: async ({ abortSignal }) => ({
      stream: new ReadableStream<LanguageModelV4StreamPart>({
        async start(controller) {
          callbacks?.comecou?.();
          controller.enqueue({ type: "stream-start", warnings: [] });
          controller.enqueue({ type: "text-start", id: "texto" });
          try {
            await setTimeout(atraso, undefined, { signal: abortSignal });
            controller.enqueue({ type: "text-delta", id: "texto", delta: "A coparticipação é de " });
            await setTimeout(atraso, undefined, { signal: abortSignal });
            controller.enqueue({ type: "text-delta", id: "texto", delta: "20% [F1]." });
            controller.enqueue({ type: "text-end", id: "texto" });
            controller.enqueue({ type: "finish", finishReason: { unified: "stop", raw: undefined }, usage });
            controller.close();
          } catch (erro) {
            if (abortSignal?.aborted) callbacks?.cancelou?.();
            try { controller.error(erro); } catch {}
          }
        },
      }),
    }),
  });
}
