import { createHash } from "node:crypto";
import type postgres from "postgres";
import { CHUNKER_VERSAO, DOCUMENTO } from "./documento";
import type { Chunk } from "./chunker";

const hash = (valor: string) => createHash("sha256").update(valor).digest("hex");

export async function ingerir(
  sql: ReturnType<typeof postgres>,
  chunks: Chunk[],
  modelo: string,
  dimensao: number,
  gerar: (textos: string[]) => Promise<number[][]>,
) {
  if (chunks.length === 0 || chunks.length > 500 ||
    chunks.some((c) => !c.conteudo.trim() || c.textoEmbedado.length > 1500)) {
    throw new Error("Extração do PDF vazia, incompleta ou acima dos limites da ingestão.");
  }
  const registros = chunks.map((c) => ({
    ...c,
    hashEmbedding: hash(c.textoEmbedado),
    id: hash(JSON.stringify([DOCUMENTO, c.secao, c.parte, c.textoEmbedado])),
  }));
  if (new Set(registros.map((r) => r.id)).size !== registros.length) throw new Error("Chunks duplicados.");
  const hashConteudo = hash(JSON.stringify(chunks));
  const versao = hash(JSON.stringify([DOCUMENTO, CHUNKER_VERSAO, hashConteudo, modelo, dimensao]));

  return sql.begin(async (tx) => {
    const [lock] = await tx<{ ok: boolean }[]>`SELECT pg_try_advisory_xact_lock(72026002) AS ok`;
    if (!lock?.ok) throw new Error("Outra ingestão do manual está em andamento.");

    const [existente] = await tx<{ ativa: boolean }[]>`SELECT ativa FROM rag_document_versions WHERE id = ${versao}`;
    if (existente?.ativa) return { versao, novos: 0, inalterada: true };

    let novos = 0;
    if (!existente) {
      const hashes = [...new Set(registros.map((c) => c.hashEmbedding))];
      const cache = await tx<{ chave: string; vetor: string }[]>`
        SELECT DISTINCT ON (c.hash_embedding) c.hash_embedding AS chave, c.embedding::text AS vetor
        FROM chunks c JOIN rag_document_versions v ON v.id = c.versao
        WHERE c.hash_embedding IN ${tx(hashes)} AND v.documento = ${DOCUMENTO}
          AND v.modelo = ${modelo} AND v.dimensao = ${dimensao}
        ORDER BY c.hash_embedding, c.id`;
      const vetores = new Map(cache.map((c) => [c.chave, c.vetor]));
      const faltantes = [...new Map(registros.filter((c) => !vetores.has(c.hashEmbedding)).map((c) => [c.hashEmbedding, c.textoEmbedado]))];
      if (faltantes.length) {
        const calculados = await gerar(faltantes.map(([, texto]) => texto));
        if (calculados.length !== faltantes.length || calculados.some((v) =>
          v.length !== dimensao || !v.every(Number.isFinite) || !v.some((n) => n !== 0))) {
          throw new Error("Embeddings incompletos ou incompatíveis.");
        }
        faltantes.forEach(([chave], i) => vetores.set(chave, JSON.stringify(calculados[i])));
        novos = calculados.length;
      }
      await tx`
        INSERT INTO rag_document_versions (id, documento, hash_conteudo, modelo, dimensao)
        VALUES (${versao}, ${DOCUMENTO}, ${hashConteudo}, ${modelo}, ${dimensao})`;
      for (const c of registros) {
        await tx`INSERT INTO chunks (
          versao, chunk_id, hash_embedding, capitulo, secao, titulo, pagina, pagina_final, parte, conteudo, embedding
        ) VALUES (
          ${versao}, ${c.id}, ${c.hashEmbedding}, ${c.capitulo}, ${c.secao}, ${c.titulo},
          ${c.pagina}, ${c.paginaFinal}, ${c.parte}, ${c.conteudo}, ${vetores.get(c.hashEmbedding)!}::vector
        )`;
      }
    }
    await tx`UPDATE rag_document_versions SET ativa = false WHERE documento = ${DOCUMENTO} AND ativa`;
    await tx`UPDATE rag_document_versions SET ativa = true WHERE id = ${versao}`;
    return { versao, novos, inalterada: false };
  });
}
