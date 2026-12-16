import { describe, expect, it } from "vitest";
import { CapacidadeLocal, OrcamentoEsgotado, reservarConsumo } from "@/lib/security/capacidade";
import { identidadeDe, ipConfiavel, origemPermitida } from "@/lib/security/identidade";
import { validarAmbiente } from "@/lib/env";

const valores = { DATABASE_URL: "postgres://fixture@localhost/fixture", GOOGLE_GENERATIVE_AI_API_KEY: "fixture-local-sem-provedor" };
const env = validarAmbiente(valores);

describe("admissão em memória", () => {
  it("bloqueia após o máximo e expira sem penalizar outra identidade", async () => {
    let t = 0;
    const limite = new CapacidadeLocal(() => t);
    const hit = (chave: string) => limite.consumir([{ chave, max: 2, ms: 1000 }]);
    expect(await hit("a")).toBe(0);
    expect(await hit("a")).toBe(0);
    expect(await hit("a")).toBe(1);
    expect(await hit("b")).toBe(0);
    t = 1000;
    expect(await hit("a")).toBe(0);
  });

  it("limita cardinalidade e evita debitar a janela global quando uma janela bloqueia", async () => {
    let agora = 0;
    const c = new CapacidadeLocal(() => agora, 2);
    const janela = (chave: string, max = 1) => ({ chave, max, ms: 1000 });
    expect(await c.consumir([janela("a"), janela("global", 2)])).toBe(0);
    expect(await c.consumir([janela("a"), janela("global", 2)])).toBe(1);
    expect(await c.consumir([janela("global", 2)])).toBe(0);
    expect(await c.consumir([janela("outra")])).toBe(1);
    agora = 2000;
    expect(await c.consumir([janela("outra")])).toBe(0);
  });

  it("distingue saturação individual e global, libera duas vezes e expira um lease", async () => {
    let agora = 0;
    const c = new CapacidadeLocal(() => agora);
    const primeira = await c.adquirir("a", 1, 1, 100);
    if (!("liberar" in primeira)) throw new Error("Primeira geração deveria iniciar.");
    expect(await c.adquirir("a", 1, 1, 100)).toMatchObject({ status: 429 });
    expect(await c.adquirir("b", 1, 1, 100)).toMatchObject({ status: 503 });
    await primeira.liberar();
    await primeira.liberar();
    expect(await c.adquirir("b", 1, 1, 100)).toHaveProperty("liberar");
    agora = 100;
    expect(await c.adquirir("a", 1, 1, 100)).toHaveProperty("liberar");
  });

  it("reserva o orçamento de forma atômica sob chamadas simultâneas", async () => {
    const c = new CapacidadeLocal();
    const resultados = await Promise.allSettled(Array.from({ length: 3 }, () => reservarConsumo(c, { ...env, AI_DAILY_CALLS: 2 }, "chat")));
    expect(resultados.map((r) => r.status)).toEqual(["fulfilled", "fulfilled", "rejected"]);
    expect(resultados[2]).toMatchObject({ reason: expect.any(OrcamentoEsgotado) });
  });
});

describe("identidade e ambiente", () => {
  it("ignora encaminhamento do cliente e aceita apenas o cabeçalho do proxy configurado", () => {
    const req = new Request("http://x", { headers: {
      "x-forwarded-for": "6.6.6.6, 203.0.113.9", "x-real-ip": "6.6.6.6", "x-rag-client-ip": "2001:0db8::42",
    } });
    expect(ipConfiavel(req, false)).toBe("desconhecido");
    expect(ipConfiavel(req, true)).toBe("2001:db8:0:0::/64");
    expect(ipConfiavel(new Request("http://x", { headers: { "x-rag-client-ip": "::ffff:192.0.2.1" } }), true)).toBe("192.0.2.1");
    expect(ipConfiavel(new Request("http://x", { headers: { "x-rag-client-ip": "1.2.3.4, 1.2.3.5" } }), true)).toBe("desconhecido");
  });

  it("assina, expira e recusa o identificador alterado", () => {
    const req = new Request("https://demo.example");
    const sessao = identidadeDe(req, env);
    const cookie = sessao.cookie!.split(";")[0];
    expect(sessao.cookie).toContain("; HttpOnly; SameSite=Strict;");
    expect(sessao.cookie).toContain("; Secure");
    expect(identidadeDe(new Request(req, { headers: { cookie } }), env).id).toBe(sessao.id);
    expect(identidadeDe(new Request(req, { headers: { cookie: cookie + "x" } }), env).id).not.toBe(sessao.id);
    expect(identidadeDe(new Request(req, { headers: { cookie } }), env, Date.now() + 86_401_000).id).not.toBe(sessao.id);
  });

  it("bloqueia outra origem e exige configuração pública explícita", () => {
    expect(origemPermitida(new Request("https://x.example", { headers: { origin: "https://y.example" } }))).toBe(false);
    expect(() => validarAmbiente({ ...valores, APP_PUBLIC: "true" })).toThrow(/REDIS_URL/);
    expect(() => validarAmbiente({ ...valores, DATABASE_URL: "https://x.example" })).toThrow(/DATABASE_URL/);
  });
});
