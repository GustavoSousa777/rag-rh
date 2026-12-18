import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrar } from "@/lib/db/migrate";
import { ingerir } from "@/lib/rag/ingestao";
import { chunkPorSecao } from "@/lib/rag/chunker";
import { buscarTrechos, versaoPronta } from "@/lib/rag/retriever";
import { getSql } from "@/lib/db/client";
import { GET as readiness } from "@/app/api/ready/route";
import { CapacidadeRedis, getCapacidade } from "@/lib/security/capacidade";

const urlDb = process.env.DATABASE_URL;
const urlRedis = process.env.REDIS_URL;
if (!urlDb || !urlRedis) throw new Error("Informe DATABASE_URL e REDIS_URL de serviços descartáveis para a integração.");
const schema = `teste_${randomUUID().replaceAll("-", "")}`;
const admin = postgres(urlDb, { max: 1, connect_timeout: 3 });
const isolado = new URL(urlDb);
isolado.searchParams.set("options", `-c search_path=${schema},public`);
const sql = postgres(isolado.toString(), { max: 3, connect_timeout: 3 });
const eixo = (n: number) => Array.from({ length: 768 }, (_, i) => Number(i === n));
const pdf = (alterado = false) => chunkPorSecao([
  `CAPÍTULO 2 — BENEFÍCIOS\n2.2 Plano de Saúde\nDependente com valor documentado.\n2.3 Plano Odontológico\n${alterado ? "Texto atualizado." : "Benefício odontológico."}`,
]);
const gerar = async (textos: string[]) => textos.map((t) => eixo(t.includes("Odontológico") ? 1 : 0));
const prefixo = `{teste:${schema}}`;
const a = new CapacidadeRedis(urlRedis, prefixo);
const b = new CapacidadeRedis(urlRedis, prefixo);

beforeAll(async () => {
  process.env.DATABASE_URL = isolado.toString();
  process.env.GOOGLE_GENERATIVE_AI_API_KEY = "fixture-local-sem-provedor";
  process.env.GEMINI_EMBEDDING_MODEL = "embedding-fixture";
  await admin`CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public`;
  await admin`CREATE SCHEMA ${admin(schema)}`;
  await migrar(sql);
});

afterAll(async () => {
  a.fechar();
  b.fechar();
  const capacidade = getCapacidade();
  if (capacidade instanceof CapacidadeRedis) capacidade.fechar();
  await getSql().end({ timeout: 2 });
  await sql.end({ timeout: 2 });
  await admin`DROP SCHEMA IF EXISTS ${admin(schema)} CASCADE`;
  await admin.end({ timeout: 2 });
});

describe("PostgreSQL e pgvector", () => {
  it("executa migrations idempotentes e separa prontidão da tabela vazia", async () => {
    await migrar(sql);
    expect(await sql`SELECT version FROM rag_migrations ORDER BY version`).toEqual([{ version: 1 }, { version: 2 }]);
    expect((await readiness()).status).toBe(503);
  });

  it("ingere versão, busca pelo ranking de cosseno e confirma readiness", async () => {
    const resultado = await ingerir(sql, pdf(), "embedding-fixture", 768, gerar);
    expect(resultado.novos).toBe(2);
    expect(await versaoPronta(AbortSignal.timeout(2500))).toBe(resultado.versao);
    expect((await readiness()).status).toBe(200);
    const trechos = await buscarTrechos("Plano de saúde", { embedding: async () => eixo(0) });
    expect(trechos).toHaveLength(1);
    expect(trechos[0]).toMatchObject({ secao: "2.2", similaridade: 1, versao: resultado.versao });
  });

  it("mantém a versão precedente em falhas, evita trabalho concorrente e reaproveita o embedding compatível", async () => {
    const primeira = await versaoPronta(AbortSignal.timeout(2500));
    await expect(ingerir(sql, pdf(true), "embedding-fixture", 768, async () => [])).rejects.toThrow(/incompatíveis/);
    expect(await versaoPronta(AbortSignal.timeout(2500))).toBe(primeira);
    let liberar!: () => void;
    let iniciou!: () => void;
    const liberada = new Promise<void>((resolve) => { liberar = resolve; });
    const iniciada = new Promise<void>((resolve) => { iniciou = resolve; });
    const concorrente = ingerir(sql, pdf(true), "embedding-fixture", 768, async (textos) => {
      iniciou();
      await liberada;
      return gerar(textos);
    });
    await iniciada;
    try {
      await expect(ingerir(sql, pdf(true), "embedding-fixture", 768, gerar)).rejects.toThrow(/andamento/);
    } finally {
      liberar();
    }
    const segunda = await concorrente;
    expect(segunda).toMatchObject({ novos: 1, inalterada: false });
    expect(segunda.versao).not.toBe(primeira);
    expect(await ingerir(sql, pdf(true), "embedding-fixture", 768, gerar)).toMatchObject({ novos: 0, inalterada: true });
    expect(await sql`SELECT ativa FROM rag_document_versions ORDER BY ingerida_em`).toEqual([{ ativa: false }, { ativa: true }]);
  });
});

describe("admissão distribuída", () => {
  it("compartilha janela e lease entre instâncias e recupera leases expirados", async () => {
    await Promise.all([a.ping(), b.ping()]);
    const janela = { chave: "a", max: 1, ms: 10_000 };
    const resultados = await Promise.all([a.consumir([janela]), b.consumir([janela])]);
    const [aceita, bloqueada] = resultados.sort((x, y) => x - y);
    expect(aceita).toBe(0);
    expect(bloqueada).toBeGreaterThan(0);
    const lease = await a.adquirir("a", 1, 1, 6000);
    if (!("liberar" in lease)) throw new Error("Capacidade inesperadamente ocupada.");
    expect(await b.adquirir("a", 1, 1, 6000)).toMatchObject({ status: 429 });
    expect(await b.adquirir("b", 1, 1, 6000)).toMatchObject({ status: 503 });
    await lease.liberar();
    const expiravel = await a.adquirir("a", 1, 1, 150);
    expect(expiravel).toHaveProperty("liberar");
    await new Promise((resolve) => setTimeout(resolve, 300));
    const outro = await b.adquirir("b", 1, 1, 6000);
    expect(outro).toHaveProperty("liberar");
    await lease.liberar();
    await lease.liberar();
    expect(await a.adquirir("a", 1, 1, 500)).toMatchObject({ status: 503 });
    if ("liberar" in outro) await outro.liberar();
    const temporaria = { chave: "curta", max: 1, ms: 150 };
    expect(await a.consumir([temporaria])).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await b.consumir([temporaria])).toBe(0);
  });

  it("propaga indisponibilidade do Redis", async () => {
    const offline = new CapacidadeRedis("redis://127.0.0.1:1");
    try {
      await expect(offline.ping()).rejects.toThrow();
    } finally {
      offline.fechar();
    }
  });
});
