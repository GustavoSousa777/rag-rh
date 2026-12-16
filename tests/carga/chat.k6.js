import http from "k6/http";
import { check, sleep } from "k6";
import { Counter, Rate } from "k6/metrics";

const url = "http://127.0.0.1:3010";
const vus = Number(__ENV.RAG_VUS || 10);
if (![1, 5, 10, 20, 50].includes(vus)) throw new Error("RAG_VUS deve ser 1, 5, 10, 20 ou 50.");
const inesperados = new Rate("chat_erros_inesperados");
const aceitas = new Counter("chat_200");
const limitadas = new Counter("chat_429");
const saturadas = new Counter("chat_503");
const opcoes = { headers: { "Content-Type": "application/json" }, timeout: "8s" };
const corpo = JSON.stringify({ messages: [{ role: "user", parts: [{ type: "text", text: "Qual a coparticipação?" }] }] });

export const options = {
  discardResponseBodies: false,
  noCookiesReset: __ENV.RAG_PRESERVAR_SESSAO === "true",
  stages: [
    { duration: "2s", target: 1 },
    { duration: "4s", target: vus },
    { duration: "6s", target: vus },
    { duration: "3s", target: 0 },
  ],
  thresholds: { chat_erros_inesperados: ["rate<0.01"], checks: ["rate>0.99"] },
  summaryTrendStats: ["min", "med", "p(95)", "p(99)", "max"],
};

http.setResponseCallback(http.expectedStatuses(200, 429, 503));

export function setup() {
  if (http.get(url + "/fixture").body !== "rag-rh-fixture") throw new Error("O servidor local de fixture deve estar ativo.");
}
export default function exercitarChat() {
  const r = http.post(url + "/api/chat", corpo, opcoes);
  const aceita = r.status === 200 && String(r.body).includes("data: [DONE]");
  const limitada = r.status === 429 && Boolean(r.headers["Retry-After"]);
  const saturada = r.status === 503 && String(r.body).includes('"code":"concorrencia"');
  aceitas.add(Number(aceita));
  limitadas.add(Number(limitada));
  saturadas.add(Number(saturada));
  inesperados.add(!(aceita || limitada || saturada));
  check(r, { "stream completo ou rejeição esperada": () => aceita || limitada || saturada });
  sleep(0.15);
}

export function teardown() {
  sleep(1);
  const r = http.post(url + "/api/chat", corpo, opcoes);
  check(r, { "recupera depois do pico": (resposta) => resposta.status === 200 });
}
