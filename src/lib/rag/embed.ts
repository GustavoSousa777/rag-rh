import { embed, embedMany } from "ai";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { getEnv } from "@/lib/env";

function configuracao(tipo: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY") {
  const env = getEnv();
  const google = createGoogleGenerativeAI({ apiKey: env.GOOGLE_GENERATIVE_AI_API_KEY });
  return {
    model: google.embedding(env.GEMINI_EMBEDDING_MODEL),
    maxRetries: 0,
    providerOptions: { google: { taskType: tipo, outputDimensionality: env.EMBEDDING_DIMENSIONS } },
  };
}

export async function embedDocumentos(textos: string[]): Promise<number[][]> {
  const { embeddings } = await embedMany({
    ...configuracao("RETRIEVAL_DOCUMENT"),
    values: textos,
    maxParallelCalls: 1,
    abortSignal: AbortSignal.timeout(45_000),
  });
  return embeddings;
}

export async function embedPergunta(pergunta: string, sinal?: AbortSignal): Promise<number[]> {
  const timeout = AbortSignal.timeout(6000);
  const { embedding } = await embed({
    ...configuracao("RETRIEVAL_QUERY"),
    value: pergunta,
    abortSignal: sinal ? AbortSignal.any([sinal, timeout]) : timeout,
  });
  return embedding;
}
