import { generateText, isStepCount, type LanguageModel } from "ai";
import type { Trecho } from "@/lib/rag/retriever";
import { PLANEJAR_BUSCA } from "./prompts";
import { ferramentaPolitica } from "./tools";

export type Pergunta = { pergunta: string; historico: string[] };

export function contextoPoliticas(pergunta: Pergunta, trechos: Trecho[]) {
  return JSON.stringify({
    ...pergunta,
    trechos: trechos.map(({ secao, titulo, conteudo }, i) => ({ referencia: `F${i + 1}`, secao, titulo, conteudo })),
  });
}

export async function recuperarComFerramenta(
  model: LanguageModel,
  pergunta: Pergunta,
  buscar: (consulta: string, sinal?: AbortSignal) => Promise<Trecho[]>,
  sinal: AbortSignal,
) {
  let trechos: Trecho[] | undefined;
  let chamada = false;
  let falha: unknown;
  const result = await generateText({
    model,
    system: PLANEJAR_BUSCA,
    prompt: JSON.stringify(pergunta),
    tools: {
      buscarPolitica: ferramentaPolitica(async (consulta, sinalBusca) => {
        if (chamada) throw new Error("Limite de chamadas da ferramenta.");
        chamada = true;
        try {
          trechos = await buscar(consulta, sinalBusca);
          return trechos;
        } catch (erro) {
          falha = erro;
          throw erro;
        }
      }),
    },
    toolChoice: { type: "tool", toolName: "buscarPolitica" },
    stopWhen: isStepCount(1),
    maxRetries: 0,
    maxOutputTokens: 300,
    abortSignal: sinal,
  });
  sinal.throwIfAborted();
  if (falha) throw falha;
  if (!trechos || !result.steps.some((etapa) => etapa.toolResults.length > 0)) {
    throw new Error("O provedor não concluiu a consulta ao manual.");
  }
  return { trechos, usage: result.totalUsage };
}
