import { randomUUID } from "node:crypto";
import { createUIMessageStream, createUIMessageStreamResponse, streamText, type InferUIMessageChunk, type LanguageModel } from "ai";
import { getEnv } from "@/lib/env";
import { iniciarTrace, registrarLimite } from "@/lib/observabilidade";
import { buscarTrechos, versaoPronta } from "@/lib/rag/retriever";
import { getCapacidade, OrcamentoEsgotado, reservarConsumo } from "@/lib/security/capacidade";
import { janelasChat } from "@/lib/security/rate-limit";
import { identidadeDe, origemPermitida } from "@/lib/security/identidade";
import { contextoDaPergunta, EntradaInvalida, lerJsonLimitado, validarEntrada } from "@/lib/security/validar-entrada";
import { fontesDaResposta } from "./citacoes";
import { modeloChat } from "./model";
import { contextoPoliticas, recuperarComFerramenta } from "./politicas";
import { PROMPT_VERSAO, saudacao, SEM_FONTE, SYSTEM_PROMPT } from "./prompts";
import { repetirAntesDoStream, retryAfter } from "./retry";
import type { MensagemChat } from "./tipos";

const FALHA = "O serviço está indisponível agora. Tente novamente em instantes.";
const TEMPO = "A consulta demorou mais do que o esperado. Tente novamente.";
const depsPadrao = { modelo: modeloChat as () => LanguageModel, buscarTrechos, versaoPronta };

export async function atenderChat(req: Request, deps = depsPadrao) {
  const id = randomUUID();
  const headers = new Headers({ "X-Request-ID": id, "Cache-Control": "no-store, no-transform" });
  function erro(status: number, code: string, message: string, espera?: number) {
    registrarLimite(id, status, code);
    if (espera !== undefined) headers.set("Retry-After", String(espera));
    return Response.json({ error: { code, message, requestId: id } }, { status, headers });
  }

  let env;
  try {
    env = getEnv();
  } catch {
    return erro(503, "configuracao", FALHA);
  }
  if (!origemPermitida(req, env.APP_ORIGIN)) return erro(403, "origem", "Origem da requisição não autorizada.");

  const sessao = identidadeDe(req, env);
  if (sessao.cookie) headers.set("Set-Cookie", sessao.cookie);
  const capacidade = getCapacidade();
  const desconexao = new AbortController();
  const timeout = AbortSignal.timeout(env.CHAT_TIMEOUT_MS);
  const sinal = AbortSignal.any([timeout, req.signal, desconexao.signal]);
  const trace = iniciarTrace(id, sessao.id, env.GEMINI_MODEL, PROMPT_VERSAO);
  let liberar: (() => Promise<void>) | undefined;
  let versao: string | undefined;
  let ferramentas = 0;
  let tokensEntrada = 0;
  let tokensSaida = 0;
  let ttftMs: number | undefined;
  let encerrado = false;
  const inicio = performance.now();

  async function encerrar(status: number, resultado: string) {
    if (encerrado) return;
    encerrado = true;
    try {
      await liberar?.();
    } catch {
      console.warn(JSON.stringify({ evento: "liberacao_lease_falhou", requestId: id }));
    } finally {
      trace.encerrar({ status, resultado, versao, ferramentas, tokensEntrada, tokensSaida, ttftMs });
    }
  }

  function enviarStream(stream: ReadableStream<InferUIMessageChunk<MensagemChat>>) {
    const leitor = stream.getReader();
    return new ReadableStream<InferUIMessageChunk<MensagemChat>>({
      async pull(controller) {
        try {
          const { done, value } = await leitor.read();
          if (done) controller.close();
          else controller.enqueue(value);
        } catch (erro) {
          controller.error(erro);
        }
      },
      cancel(motivo) {
        desconexao.abort();
        return leitor.cancel(motivo);
      },
    });
  }

  try {
    const espera = await capacidade.consumir(janelasChat(env, sessao.id, sessao.ip));
    if (espera) {
      await encerrar(429, "rate_limit");
      return erro(429, "rate_limit", "Muitas requisições. Aguarde e tente de novo.", espera);
    }
    const { messages } = validarEntrada(await lerJsonLimitado(req, sinal));
    const pergunta = contextoDaPergunta(messages);
    let resposta = saudacao(pergunta.pergunta);
    let trechos: Awaited<ReturnType<typeof buscarTrechos>> = [];

    if (!resposta) {
      const lease = await capacidade.adquirir(sessao.id, env.CHAT_CONCURRENCY_IDENTITY, env.CHAT_CONCURRENCY_GLOBAL, env.CHAT_TIMEOUT_MS + 10_000);
      if ("status" in lease) {
        await encerrar(lease.status, "concorrencia");
        return erro(lease.status, "concorrencia", lease.status === 429 ? "Você já tem respostas em andamento." : FALHA, lease.segundos);
      }
      liberar = lease.liberar;
      versao = await deps.versaoPronta(AbortSignal.any([sinal, AbortSignal.timeout(3000)]));
      if (!versao) throw new Error("Base documental indisponível.");
      const fimPlano = trace.etapa("planejamento");
      try {
        const resultado = await repetirAntesDoStream(async () => {
          await reservarConsumo(capacidade, env, "chat");
          return recuperarComFerramenta(deps.modelo(), pergunta, async (consulta, sinalTool) => {
            ferramentas++;
            const fimTool = trace.etapa("buscarPolitica");
            try {
              return await repetirAntesDoStream(async () => {
                await reservarConsumo(capacidade, env, "embedding");
                const fimBusca = trace.etapa("retrieval");
                try {
                  return await deps.buscarTrechos(consulta, {
                    sinal: sinalTool ?? sinal,
                    observarEmbedding: () => trace.etapa("embedding", env.GEMINI_EMBEDDING_MODEL),
                  });
                } finally {
                  fimBusca();
                }
              }, sinalTool ?? sinal);
            } finally {
              fimTool();
            }
          }, AbortSignal.any([sinal, AbortSignal.timeout(15_000)]));
        }, sinal);
        trechos = resultado.trechos;
        tokensEntrada += resultado.usage.inputTokens ?? 0;
        tokensSaida += resultado.usage.outputTokens ?? 0;
      } finally {
        fimPlano({ tokensEntrada, tokensSaida });
      }
      if (!trechos.length) resposta = SEM_FONTE;
      else {
        versao = trechos[0].versao;
        await reservarConsumo(capacidade, env, "chat");
      }
    }

    sinal.throwIfAborted();
    registrarLimite(id, 200, "permitida");
    const stream = createUIMessageStream<MensagemChat>({
      async execute({ writer }) {
        let resultado = "concluido";
        try {
          sinal.throwIfAborted();
          if (resposta !== undefined) {
            ttftMs = Math.round(performance.now() - inicio);
            writer.write({ type: "start" });
            writer.write({ type: "text-start", id });
            writer.write({ type: "text-delta", id, delta: resposta });
            writer.write({ type: "text-end", id });
            writer.write({ type: "finish", finishReason: "stop" });
            return;
          }

          const fimGeracao = trace.etapa("geracao");
          const entradaAnterior = tokensEntrada;
          const saidaAnterior = tokensSaida;
          let texto = "";
          try {
            const result = streamText({
              model: deps.modelo(),
              system: SYSTEM_PROMPT,
              prompt: contextoPoliticas(pergunta, trechos),
              maxOutputTokens: 800,
              maxRetries: 0,
              abortSignal: sinal,
              timeout: { chunkMs: 12_000 },
              onFinish: ({ totalUsage }) => {
                tokensEntrada += totalUsage.inputTokens ?? 0;
                tokensSaida += totalUsage.outputTokens ?? 0;
              },
            });
            for await (const parte of result.toUIMessageStream<MensagemChat>({ sendReasoning: false, sendSources: false, onError: () => FALHA })) {
              if (parte.type === "text-delta") {
                ttftMs ??= Math.round(performance.now() - inicio);
                texto += parte.delta;
              }
              if (parte.type === "error") resultado = "erro_stream";
              if (parte.type === "abort") {
                resultado = timeout.aborted ? "timeout" : "cancelado";
                if (timeout.aborted) writer.write({ type: "error", errorText: TEMPO });
              }
              if (parte.type === "finish" && resultado === "concluido") {
                const fontes = fontesDaResposta(texto, trechos);
                if (fontes.length) writer.write({ type: "data-fontes", data: fontes });
              }
              writer.write(parte);
            }
          } finally {
            fimGeracao({ resultado, tokensEntrada: tokensEntrada - entradaAnterior, tokensSaida: tokensSaida - saidaAnterior });
          }
        } catch {
          resultado = timeout.aborted ? "timeout" : sinal.aborted ? "cancelado" : "erro_stream";
          if (resultado !== "cancelado") writer.write({ type: "error", errorText: timeout.aborted ? TEMPO : FALHA });
        } finally {
          if (timeout.aborted) resultado = "timeout";
          else if (sinal.aborted) resultado = "cancelado";
          await encerrar(200, resultado);
        }
      },
      onError: () => FALHA,
    });
    return createUIMessageStreamResponse({ stream: enviarStream(stream), headers });
  } catch (falha) {
    if (falha instanceof EntradaInvalida) {
      await encerrar(falha.status, "entrada");
      return erro(falha.status, "entrada", falha.message);
    }
    if (falha instanceof OrcamentoEsgotado) {
      await encerrar(503, "orcamento");
      return erro(503, "orcamento", "O limite de uso da demonstração foi atingido.", falha.segundos);
    }
    const resultado = timeout.aborted ? "timeout" : sinal.aborted ? "cancelado" : "dependencia";
    await encerrar(503, resultado);
    return erro(503, resultado, timeout.aborted ? TEMPO : FALHA, retryAfter(falha));
  }
}
