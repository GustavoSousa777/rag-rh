import { boolean, index, integer, pgTable, serial, text, timestamp, vector } from "drizzle-orm/pg-core";
import { dimensoesEmbedding } from "@/lib/env";

export const versoes = pgTable("rag_document_versions", {
  id: text("id").primaryKey(),
  documento: text("documento").notNull(),
  hashConteudo: text("hash_conteudo").notNull(),
  modelo: text("modelo").notNull(),
  dimensao: integer("dimensao").notNull(),
  ativa: boolean("ativa").notNull().default(false),
  ingeridaEm: timestamp("ingerida_em", { withTimezone: true }).notNull().defaultNow(),
});

export const chunks = pgTable("chunks", {
  id: serial("id").primaryKey(),
  capitulo: text("capitulo").notNull(),
  secao: text("secao").notNull(),
  titulo: text("titulo").notNull(),
  pagina: integer("pagina").notNull(),
  paginaFinal: integer("pagina_final"),
  parte: integer("parte").notNull().default(1),
  conteudo: text("conteudo").notNull(),
  versao: text("versao").references(() => versoes.id),
  chunkId: text("chunk_id"),
  hashEmbedding: text("hash_embedding"),
  embedding: vector("embedding", { dimensions: dimensoesEmbedding() }).notNull(),
}, (t) => [index("chunks_secao_idx").on(t.secao)]);

export type ChunkRow = typeof chunks.$inferSelect;
