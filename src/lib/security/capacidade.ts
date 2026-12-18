import { randomUUID } from "node:crypto";
import { Redis } from "ioredis";
import { getEnv, type Env } from "@/lib/env";

export type Janela = { chave: string; max: number; ms: number; custo?: number };
type Limite = { status: 429 | 503; segundos: number };
type Lease = { liberar(): Promise<void> };
type Concessao = Lease | Limite;

export interface Capacidade {
  consumir(janelas: Janela[]): Promise<number>;
  adquirir(identidade: string, individual: number, global: number, ttlMs: number): Promise<Concessao>;
  ping(): Promise<void>;
}

export class CapacidadeLocal implements Capacidade {
  private readonly contadores = new Map<string, { total: number; fim: number }>();
  private readonly leases = new Map<string, { identidade: string; fim: number }>();
  private limparDepois = 0;

  constructor(private readonly agora = Date.now, private readonly maxChaves = 10_000) {}

  async consumir(janelas: Janela[]) {
    const agora = this.agora();
    if (agora >= this.limparDepois) {
      for (const [chave, contador] of this.contadores) {
        if (contador.fim <= agora) this.contadores.delete(chave);
      }
      this.limparDepois = agora + 1000;
    }
    let espera = 0;
    let novas = 0;
    for (const janela of janelas) {
      const atual = this.contadores.get(janela.chave);
      if (!atual) novas++;
      if ((janela.custo ?? 1) > janela.max) espera = Math.max(espera, janela.ms);
      if (atual && atual.fim > agora && atual.total + (janela.custo ?? 1) > janela.max) {
        espera = Math.max(espera, atual.fim - agora);
      }
    }
    if (espera) return Math.ceil(espera / 1000);
    if (this.contadores.size + novas > this.maxChaves) return 1;
    for (const janela of janelas) {
      const atual = this.contadores.get(janela.chave);
      const contador = atual && atual.fim > agora ? atual : { total: 0, fim: agora + janela.ms };
      contador.total += janela.custo ?? 1;
      this.contadores.set(janela.chave, contador);
    }
    return 0;
  }

  async adquirir(identidade: string, individual: number, global: number, ttlMs: number): Promise<Concessao> {
    const agora = this.agora();
    let ativos = 0;
    for (const [id, lease] of this.leases) {
      if (lease.fim <= agora) this.leases.delete(id);
      else if (lease.identidade === identidade) ativos++;
    }
    if (ativos >= individual) return { status: 429, segundos: 1 };
    if (this.leases.size >= global) return { status: 503, segundos: 1 };
    const id = randomUUID();
    this.leases.set(id, { identidade, fim: agora + ttlMs });
    return { liberar: async () => { this.leases.delete(id); } };
  }

  async ping() {}
}

const CONSUMIR = `
local espera = 0
for i, chave in ipairs(KEYS) do
  local offset = (i - 1) * 3
  local max = tonumber(ARGV[offset + 1])
  local ms = tonumber(ARGV[offset + 2])
  local custo = tonumber(ARGV[offset + 3])
  local total = tonumber(redis.call('GET', chave) or '0')
  if custo > max then espera = math.max(espera, ms)
  elseif total + custo > max then espera = math.max(espera, redis.call('PTTL', chave), 1) end
end
if espera > 0 then return math.ceil(espera / 1000) end
for i, chave in ipairs(KEYS) do
  local offset = (i - 1) * 3
  local custo = tonumber(ARGV[offset + 3])
  if redis.call('INCRBY', chave, custo) == custo then
    redis.call('PEXPIRE', chave, tonumber(ARGV[offset + 2]))
  end
end
return 0
`;

const ADQUIRIR = `
local tempo = redis.call('TIME')
local agora = tonumber(tempo[1]) * 1000 + math.floor(tonumber(tempo[2]) / 1000)
local ttl = tonumber(ARGV[3])
for _, chave in ipairs(KEYS) do redis.call('ZREMRANGEBYSCORE', chave, '-inf', agora) end
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[1]) then return 429 end
if redis.call('ZCARD', KEYS[2]) >= tonumber(ARGV[2]) then return 503 end
for _, chave in ipairs(KEYS) do
  redis.call('ZADD', chave, agora + ttl, ARGV[4])
  redis.call('PEXPIRE', chave, ttl)
end
return 0
`;

export class CapacidadeRedis implements Capacidade {
  private readonly redis: Redis;
  private conexao?: Promise<void>;

  constructor(url: string, private readonly prefixo = "{rag-rh}") {
    this.redis = new Redis(url, {
      lazyConnect: true,
      enableOfflineQueue: false,
      autoResendUnfulfilledCommands: false,
      connectTimeout: 1200,
      commandTimeout: 1200,
      maxRetriesPerRequest: 0,
      retryStrategy: (tentativa) => Math.min(100 * tentativa, 2000),
    });
    this.redis.on("error", () => {});
  }

  private async conectar() {
    if (this.redis.status === "wait") {
      this.conexao = this.redis.connect().finally(() => { this.conexao = undefined; });
    }
    await this.conexao;
  }

  async consumir(janelas: Janela[]) {
    await this.conectar();
    return Number(await this.redis.eval(CONSUMIR, janelas.length,
      ...janelas.map(({ chave }) => `${this.prefixo}:janela:${chave}`),
      ...janelas.flatMap(({ max, ms, custo = 1 }) => [max, ms, custo]),
    ));
  }

  async adquirir(identidade: string, individual: number, global: number, ttlMs: number): Promise<Concessao> {
    await this.conectar();
    const id = randomUUID();
    const chaves = [`${this.prefixo}:lease:${identidade}`, `${this.prefixo}:lease-global`];
    const resposta = await this.redis.eval(ADQUIRIR, 2, ...chaves, individual, global, ttlMs, id);
    if (resposta === 429 || resposta === 503) return { status: resposta, segundos: 1 };
    return {
      liberar: async () => {
        await this.redis.eval("for _, k in ipairs(KEYS) do redis.call('ZREM', k, ARGV[1]) end", 2, ...chaves, id);
      },
    };
  }

  async ping() {
    await this.conectar();
    await this.redis.ping();
  }

  fechar() {
    this.redis.disconnect();
  }
}

let capacidade: Capacidade | undefined;

export function getCapacidade() {
  if (capacidade) return capacidade;
  const url = getEnv().REDIS_URL;
  return (capacidade = url ? new CapacidadeRedis(url) : new CapacidadeLocal());
}

export async function reservarConsumo(capacidade: Capacidade, env: Env, tipo: "chat" | "embedding") {
  const espera = await capacidade.consumir([
    { chave: "ia:chamadas", max: env.AI_DAILY_CALLS, ms: 86_400_000 },
    { chave: "ia:tokens", max: env.AI_DAILY_TOKEN_RESERVATION, ms: 86_400_000, custo: tipo === "chat" ? 48_000 : 3000 },
  ]);
  if (espera) throw new OrcamentoEsgotado(espera);
}

export class OrcamentoEsgotado extends Error {
  constructor(readonly segundos: number) { super("Limite de consumo atingido"); }
}
