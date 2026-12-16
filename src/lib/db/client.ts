import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { getEnv } from "@/lib/env";
import * as schema from "./schema";

const globalRef = globalThis as unknown as { __sql?: ReturnType<typeof postgres> };

export function getSql() {
  if (!globalRef.__sql) {
    const env = getEnv();
    globalRef.__sql = postgres(env.DATABASE_URL, {
      max: env.DB_POOL_MAX,
      idle_timeout: 20,
      connect_timeout: env.DB_CONNECT_TIMEOUT_S,
      connection: { statement_timeout: env.DB_STATEMENT_TIMEOUT_MS },
    });
  }
  return globalRef.__sql;
}

export function getDb() {
  return drizzle(getSql(), { schema });
}
