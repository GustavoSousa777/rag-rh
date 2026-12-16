import type postgres from "postgres";
import { dimensoesEmbedding } from "@/lib/env";

export async function migrar(sql: ReturnType<typeof postgres>, dim = dimensoesEmbedding()) {
  if (![768, 1536, 3072].includes(dim)) throw new Error("Dimensão de embeddings inválida.");
  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(72026001)`;
    await tx`CREATE EXTENSION IF NOT EXISTS vector`;
    await tx`CREATE TABLE IF NOT EXISTS rag_migrations (version integer PRIMARY KEY)`;
    const aplicadas = await tx<{ version: number }[]>`SELECT version FROM rag_migrations`;
    const versoes = new Set(aplicadas.map((r) => r.version));
    if (!versoes.has(1)) {
      await tx.unsafe(`CREATE TABLE IF NOT EXISTS chunks (
        id serial PRIMARY KEY, capitulo text NOT NULL, secao text NOT NULL, titulo text NOT NULL,
        pagina integer NOT NULL, parte integer NOT NULL DEFAULT 1,
        conteudo text NOT NULL, embedding vector(${dim}) NOT NULL
      )`);
      await tx`CREATE INDEX IF NOT EXISTS chunks_secao_idx ON chunks (secao)`;
      await tx`INSERT INTO rag_migrations VALUES (1)`;
    }
    const [coluna] = await tx<{ dimensao: number }[]>`
      SELECT atttypmod AS dimensao FROM pg_attribute
      WHERE attrelid = 'chunks'::regclass AND attname = 'embedding' AND NOT attisdropped`;
    if (coluna?.dimensao !== dim) throw new Error("Dimensão incompatível com o banco. Prepare uma nova base e reingira o manual.");
    if (!versoes.has(2)) {
      await tx`CREATE TABLE rag_document_versions (
        id text PRIMARY KEY, documento text NOT NULL, hash_conteudo text NOT NULL,
        modelo text NOT NULL, dimensao integer NOT NULL, ativa boolean NOT NULL DEFAULT false,
        ingerida_em timestamptz NOT NULL DEFAULT now()
      )`;
      await tx`CREATE UNIQUE INDEX rag_documento_ativo ON rag_document_versions (documento) WHERE ativa`;
      await tx`ALTER TABLE chunks
        ADD COLUMN versao text REFERENCES rag_document_versions(id),
        ADD COLUMN chunk_id text,
        ADD COLUMN pagina_final integer,
        ADD COLUMN hash_embedding text`;
      await tx`CREATE UNIQUE INDEX chunks_versao_id_idx ON chunks (versao, chunk_id)`;
      await tx`CREATE INDEX chunks_hash_embedding_idx ON chunks (hash_embedding)`;
      await tx`INSERT INTO rag_migrations VALUES (2)`;
    }
  });
}
