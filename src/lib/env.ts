import { z } from "zod";

const inteiro = (min: number, max: number, padrao: number) =>
  z.coerce.number().int().min(min).max(max).default(padrao);
const opcional = (valor: unknown) => valor === "" ? undefined : valor;
const url = (protocolos: string[]) => z.url().refine((valor) => URL.canParse(valor) && protocolos.includes(new URL(valor).protocol));

const schema = z.object({
  GOOGLE_GENERATIVE_AI_API_KEY: z.string().trim().min(10, "GOOGLE_GENERATIVE_AI_API_KEY ausente ou curta demais"),
  GEMINI_MODEL: z.string().min(1).default("gemini-2.5-flash"),
  GEMINI_EMBEDDING_MODEL: z.string().min(1).default("gemini-embedding-001"),
  EMBEDDING_DIMENSIONS: z.coerce.number().int().refine((n) => [768, 1536, 3072].includes(n), "use 768, 1536 ou 3072").default(768),
  DATABASE_URL: url(["postgres:", "postgresql:"]),
  DB_POOL_MAX: inteiro(1, 30, 5),
  DB_CONNECT_TIMEOUT_S: inteiro(1, 10, 3),
  DB_STATEMENT_TIMEOUT_MS: inteiro(100, 30_000, 3_000),
  REDIS_URL: z.preprocess(opcional, url(["redis:", "rediss:"]).optional()),
  APP_ORIGIN: z.preprocess(opcional, url(["http:", "https:"]).refine((valor) => URL.canParse(valor) && new URL(valor).origin === valor).optional()),
  GEMINI_FREE_TIER_CONFIRMED: z.enum(["true", "false"]).default("false"),
  APP_PUBLIC: z.enum(["true", "false"]).default("false"),
  TRUST_CADDY: z.enum(["true", "false"]).default("false"),
  SESSION_SECRET: z.preprocess(opcional, z.string().min(32).optional()),
  RATE_LIMIT_WINDOW_S: inteiro(1, 3600, 60),
  RATE_LIMIT_MAX: inteiro(1, 1000, 15),
  RATE_LIMIT_HOUR: inteiro(1, 5000, 100),
  RATE_LIMIT_IP: inteiro(1, 5000, 45),
  RATE_LIMIT_GLOBAL: inteiro(1, 5000, 90),
  CHAT_CONCURRENCY_IDENTITY: inteiro(1, 100, 2),
  CHAT_CONCURRENCY_GLOBAL: inteiro(1, 1000, 10),
  CHAT_TIMEOUT_MS: inteiro(1000, 55_000, 45_000),
  AI_DAILY_CALLS: inteiro(1, 100_000, 100),
  AI_DAILY_TOKEN_RESERVATION: inteiro(100_000, 1_000_000_000, 2_000_000),
  RETRIEVAL_TOP_K: inteiro(1, 10, 5),
  RETRIEVAL_MIN_SIMILARITY: z.coerce.number().min(-1).max(1).default(0.35),
}).superRefine((env, ctx) => {
  if (env.APP_PUBLIC === "true") {
    if (env.GEMINI_FREE_TIER_CONFIRMED !== "true") {
      ctx.addIssue({ code: "custom", path: ["GEMINI_FREE_TIER_CONFIRMED"], message: "confirme a cota gratuita antes da exposição pública" });
    }
    for (const field of ["APP_ORIGIN", "REDIS_URL", "SESSION_SECRET"] as const) {
      if (!env[field]) ctx.addIssue({ code: "custom", path: [field], message: "obrigatório para a demonstração pública" });
    }
    if (env.APP_ORIGIN && !env.APP_ORIGIN.startsWith("https://")) {
      ctx.addIssue({ code: "custom", path: ["APP_ORIGIN"], message: "HTTPS obrigatório para a demonstração pública" });
    }
    if (env.TRUST_CADDY !== "true") {
      ctx.addIssue({ code: "custom", path: ["TRUST_CADDY"], message: "configure a entrada pública pelo Caddy" });
    }
  }
});

export type Env = z.infer<typeof schema>;

let cache: Env | undefined;

/** Valida as variaveis na primeira chamada (nao no build) e falha cedo com mensagem clara. */
export function getEnv(): Env {
  return (cache ??= validarAmbiente(process.env));
}

export function validarAmbiente(valores: Record<string, string | undefined>): Env {
  const parsed = schema.safeParse(valores);
  if (!parsed.success) {
    const detalhes = parsed.error.issues.map((i) => `- ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Variaveis de ambiente invalidas:\n${detalhes}`);
  }
  return parsed.data;
}

/** Dimensao usada pelo schema. Lida direto do ambiente para que o schema possa ser importado sem a chave da API. */
export function dimensoesEmbedding(): number {
  const n = Number(process.env.EMBEDDING_DIMENSIONS ?? 768);
  return [768, 1536, 3072].includes(n) ? n : 768;
}
