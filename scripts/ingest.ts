import "./ambiente";
import postgres from "postgres";
import { z } from "zod";
import { migrar } from "@/lib/db/migrate";
import { lerPaginasPdf } from "@/lib/rag/pdf";
import { chunkPorSecao } from "@/lib/rag/chunker";
import { ingerir } from "@/lib/rag/ingestao";
import { embedDocumentos } from "@/lib/rag/embed";
import { getEnv } from "@/lib/env";

const env = getEnv();
if (process.env.GEMINI_FREE_TIER_CONFIRMED !== "true") {
  throw new Error("Confirme o plano gratuito e as cotas no AI Studio antes de definir GEMINI_FREE_TIER_CONFIRMED=true.");
}

const paginas = await lerPaginasPdf(process.argv[2] ?? "data/source/politica_rh.pdf");
if (!paginas.length || paginas.some((pagina) => !pagina.trim())) {
  throw new Error("PDF vazio ou com páginas sem texto. Verifique a extração antes de ingerir.");
}
const chunks = chunkPorSecao(paginas);
const sql = postgres(env.DATABASE_URL, { max: 1, connect_timeout: env.DB_CONNECT_TIMEOUT_S });
try {
  await migrar(sql);
  const resultado = await ingerir(sql, chunks, env.GEMINI_EMBEDDING_MODEL, env.EMBEDDING_DIMENSIONS, (textos) => {
    const max = z.coerce.number().int().min(1).max(500).parse(process.env.INGEST_MAX_EMBEDDINGS);
    if (textos.length > max) throw new Error("A ingestão excede INGEST_MAX_EMBEDDINGS.");
    return embedDocumentos(textos);
  });
  console.info(JSON.stringify({ evento: "ingestao", paginas: paginas.length, chunks: chunks.length, ...resultado }));
} finally {
  await sql.end({ timeout: 5 });
}
