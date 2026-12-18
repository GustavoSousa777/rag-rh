import { DefaultChatTransport } from "ai";
import type { MensagemChat } from "@/lib/ai/tipos";

export class ErroChat extends Error {
  constructor(mensagem: string, readonly repetirEm: number) { super(mensagem); }
}

export const transporteChat = new DefaultChatTransport<MensagemChat>({
  prepareSendMessagesRequest({ messages }) {
    const recentes = messages.slice(-19);
    if (recentes[0]?.role === "assistant") recentes.shift();
    return {
      body: { messages: recentes.map(({ id, role, parts }) => ({
        id, role,
        parts: role === "user" ? parts.filter((p) => p.type === "text").map((p) => ({ type: p.type, text: p.text })) : [],
      })) },
    };
  },
  fetch: async (input, init) => {
    const resposta = await fetch(input, init);
    if (resposta.ok) return resposta;
    const erro = await resposta.json().catch(() => null);
    const mensagem = typeof erro?.error?.message === "string" ? erro.error.message : "Não consegui abrir a consulta. Tente novamente.";
    const espera = Number(resposta.headers.get("Retry-After"));
    throw new ErroChat(mensagem, espera > 0 ? Date.now() + espera * 1000 : 0);
  },
});
