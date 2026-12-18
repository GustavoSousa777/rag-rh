import type { Env } from "@/lib/env";
import type { Janela } from "./capacidade";

export function janelasChat(env: Env, identidade: string, ip: string): Janela[] {
  return [
    { chave: `min:${identidade}`, max: env.RATE_LIMIT_MAX, ms: env.RATE_LIMIT_WINDOW_S * 1000 },
    { chave: `hora:${identidade}`, max: env.RATE_LIMIT_HOUR, ms: 3_600_000 },
    { chave: `ip:${ip}`, max: env.RATE_LIMIT_IP, ms: 60_000 },
    { chave: "global", max: env.RATE_LIMIT_GLOBAL, ms: 60_000 },
  ];
}
