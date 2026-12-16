import { and, asc, cosineDistance, eq, lte, sql } from "drizzle-orm";
import { getDb, getSql } from "@/lib/db/client";
import { chunks, versoes } from "@/lib/db/schema";
import { getEnv } from "@/lib/env";
import { comSinal } from "@/lib/tempo";
import { DOCUMENTO } from "./documento";
import { embedPergunta } from "./embed";

export type Trecho = {
  id: string;
  documento: string;
  versao: string;
  secao: string;
  capitulo: string;
  titulo: string;
  pagina: number;
  paginaFinal: number;
  conteudo: string;
  similaridade: number;
};

export async function versaoPronta(sinal: AbortSignal): Promise<string | undefined> {
  const env = getEnv();
  const [linha] = await comSinal(getSql()<{ id: string }[]>`
    SELECT v.id FROM rag_document_versions v
    WHERE v.documento = ${DOCUMENTO} AND v.ativa AND v.modelo = ${env.GEMINI_EMBEDDING_MODEL}
      AND v.dimensao = ${env.EMBEDDING_DIMENSIONS}
      AND EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector')
      AND EXISTS (SELECT 1 FROM chunks c WHERE c.versao = v.id AND vector_dims(c.embedding) = v.dimensao)
  `, sinal);
  return linha?.id;
}

type OpcoesBusca = { sinal?: AbortSignal; embedding?: typeof embedPergunta; observarEmbedding?: () => () => void };

export async function buscarTrechos(consulta: string, opcoes: OpcoesBusca = {}): Promise<Trecho[]> {
  const env = getEnv();
  const sinal = opcoes.sinal ?? AbortSignal.timeout(10_000);
  sinal.throwIfAborted();
  const fimEmbedding = opcoes.observarEmbedding?.();
  const vetor = await (opcoes.embedding ?? embedPergunta)(consulta, sinal).finally(fimEmbedding);
  sinal.throwIfAborted();
  if (vetor.length !== env.EMBEDDING_DIMENSIONS || !vetor.every(Number.isFinite) || !vetor.some((n) => n !== 0)) {
    throw new Error("Embedding de consulta inválido.");
  }
  const distancia = cosineDistance(chunks.embedding, vetor);
  const linhas = await comSinal(getDb()
    .select({
      id: sql<string>`${chunks.chunkId}`,
      documento: versoes.documento,
      versao: versoes.id,
      secao: chunks.secao,
      capitulo: chunks.capitulo,
      titulo: chunks.titulo,
      pagina: chunks.pagina,
      paginaFinal: sql<number>`${chunks.paginaFinal}`,
      conteudo: chunks.conteudo,
      similaridade: sql<number>`1 - (${distancia})`,
    })
    .from(chunks)
    .innerJoin(versoes, eq(chunks.versao, versoes.id))
    .where(and(
      eq(versoes.documento, DOCUMENTO),
      eq(versoes.ativa, true),
      eq(versoes.modelo, env.GEMINI_EMBEDDING_MODEL),
      eq(versoes.dimensao, env.EMBEDDING_DIMENSIONS),
      lte(distancia, 1 - env.RETRIEVAL_MIN_SIMILARITY),
    ))
    .orderBy(asc(distancia), asc(chunks.chunkId))
    .limit(env.RETRIEVAL_TOP_K), sinal);
  return linhas.map((l) => ({ ...l, similaridade: Number(l.similaridade) }));
}
