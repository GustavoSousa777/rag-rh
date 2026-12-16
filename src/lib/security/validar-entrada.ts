import { z } from "zod";
import type { UIMessage } from "ai";

export const LIMITES = {
  maxBytes: 64 * 1024,
  maxMensagens: 20,
  maxCharsUsuario: 1000,
  maxCharsAssistente: 6000,
  maxCharsTotal: 20_000,
} as const;

const mensagem = z.object({
  id: z.string().min(1).max(100).optional(),
  role: z.enum(["user", "assistant"]),
  parts: z.array(z.object({ type: z.string().max(100), text: z.string().optional() })).max(16),
});
const corpo = z.object({ messages: z.array(mensagem).min(1).max(LIMITES.maxMensagens) });

export class EntradaInvalida extends Error {
  constructor(mensagem: string, readonly status: 400 | 413 | 415 = 400) { super(mensagem); }
}

export async function lerJsonLimitado(req: Request, sinal: AbortSignal = req.signal): Promise<unknown> {
  if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new EntradaInvalida("Envie a requisição em JSON.", 415);
  }
  const declarados = req.headers.get("content-length");
  if (declarados !== null && !/^\d+$/.test(declarados)) throw new EntradaInvalida("Tamanho do corpo inválido.");
  if (declarados !== null && Number(declarados) > LIMITES.maxBytes) {
    throw new EntradaInvalida("Requisição muito grande.", 413);
  }
  if (!req.body) throw new EntradaInvalida("Corpo da requisição ausente.");
  sinal.throwIfAborted();
  const leitor = req.body.getReader();
  const cancelar = () => { void leitor.cancel().catch(() => {}); };
  sinal.addEventListener("abort", cancelar, { once: true });
  const bytes = new Uint8Array(LIMITES.maxBytes);
  let total = 0;
  try {
    while (true) {
      const { value, done } = await leitor.read();
      sinal.throwIfAborted();
      if (done) break;
      if (total + value.byteLength > bytes.length) {
        cancelar();
        throw new EntradaInvalida("Requisição muito grande.", 413);
      }
      bytes.set(value, total);
      total += value.byteLength;
    }
    if (declarados !== null && Number(declarados) !== total) throw new EntradaInvalida("Tamanho do corpo inválido.");
    try {
      return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, total)));
    } catch {
      throw new EntradaInvalida("JSON inválido.");
    }
  } finally {
    sinal.removeEventListener("abort", cancelar);
    leitor.releaseLock();
  }
}

export function validarEntrada(json: unknown): { messages: UIMessage[] } {
  const parsed = corpo.safeParse(json);
  if (!parsed.success) throw new EntradaInvalida("Formato de mensagens inválido.");
  const entrada = parsed.data.messages;
  if (entrada[0].role !== "user" || entrada.at(-1)?.role !== "user" ||
    entrada.some((m, i) => m.role === "assistant" && entrada[i - 1]?.role !== "user")) {
    throw new EntradaInvalida("Sequência de mensagens inválida.");
  }

  let total = 0;
  const messages: UIMessage[] = [];
  for (const [i, m] of entrada.entries()) {
    if (m.role === "user" && m.parts.some((p) => p.type !== "text" || p.text === undefined)) {
      throw new EntradaInvalida("Perguntas aceitam somente texto.");
    }
    // As partes do assistente são locais à interface. Campos de ferramenta nunca entram no modelo.
    const texto = m.parts.filter((p) => p.type === "text").map((p) => p.text ?? "").join("\n").trim();
    const limite = m.role === "user" ? LIMITES.maxCharsUsuario : LIMITES.maxCharsAssistente;
    if (texto.length > limite) throw new EntradaInvalida(`Mensagem muito longa (máximo ${limite} caracteres).`);
    if (!texto && m.role === "user") throw new EntradaInvalida("Mensagem vazia.");
    total += texto.length;
    if (texto) messages.push({ id: m.id ?? `m${i}`, role: m.role, parts: [{ type: "text", text: texto }] });
  }
  if (total > LIMITES.maxCharsTotal) throw new EntradaInvalida("Conversa muito longa. Inicie uma nova conversa.");
  return { messages };
}

export function contextoDaPergunta(messages: UIMessage[]) {
  const perguntas = messages.filter((m) => m.role === "user").map((m) =>
    m.parts.flatMap((p) => p.type === "text" ? [p.text] : []).join(" "));
  const pergunta = perguntas.pop()!;
  return { pergunta, historico: perguntas.slice(-5) };
}
