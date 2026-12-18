import { APICallError } from "ai";
import { setTimeout } from "node:timers/promises";

export function retryAfter(erro: unknown, agora = Date.now()) {
  if (!APICallError.isInstance(erro)) return undefined;
  const valor = erro.responseHeaders?.["retry-after"];
  if (!valor) return undefined;
  if (/^\d+$/.test(valor)) return Math.max(1, Number(valor));
  const data = Date.parse(valor);
  return Number.isFinite(data) ? Math.max(1, Math.ceil((data - agora) / 1000)) : undefined;
}

export async function repetirAntesDoStream<T>(executar: () => Promise<T>, sinal: AbortSignal) {
  const deadline = Date.now() + 3000;
  for (let tentativa = 0; ; tentativa++) {
    sinal.throwIfAborted();
    try {
      return await executar();
    } catch (erro) {
      if (tentativa >= 1 || !APICallError.isInstance(erro) ||
        !(erro.statusCode === 429 || (erro.statusCode !== undefined && erro.statusCode >= 500))) throw erro;
      const atraso = (retryAfter(erro) ?? 0) * 1000 + 250 * 2 ** tentativa + Math.random() * 250;
      if (Date.now() + atraso > deadline) throw erro;
      await setTimeout(atraso, undefined, { signal: sinal });
    }
  }
}
