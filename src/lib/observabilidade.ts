import { randomInt } from "node:crypto";
import { ROOT_CONTEXT, trace, type Context, type Span, type Tracer } from "@opentelemetry/api";
import { TracerProvider, BatchSpanProcessor, ParentBasedSampler, TraceIdRatioBasedSampler } from "@opentelemetry/sdk-trace";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";

let configurado = false;
let tracer: Tracer | undefined;
let provider: TracerProvider | undefined;

export async function fecharObservabilidade() {
  await provider?.shutdown();
}

function getTracer() {
  if (configurado) return tracer;
  configurado = true;
  const { LANGFUSE_BASE_URL: base, LANGFUSE_PUBLIC_KEY: publica, LANGFUSE_SECRET_KEY: secreta } = process.env;
  if (!base || !publica || !secreta) return;
  const sampling = Number(process.env.LANGFUSE_SAMPLE_RATE ?? 0.1);
  try {
    const url = new URL(base);
    if (url.username || url.password || !["https:", "http:"].includes(url.protocol) ||
      (url.protocol === "http:" && !["localhost", "127.0.0.1"].includes(url.hostname))) return;
    const exporter = new OTLPTraceExporter({
      url: new URL("/api/public/otel/v1/traces", url).toString(),
      headers: {
        Authorization: `Basic ${Buffer.from(`${publica}:${secreta}`).toString("base64")}`,
        "x-langfuse-ingestion-version": "4",
      },
      timeoutMillis: 2000,
    });
    provider = new TracerProvider({
      sampler: new ParentBasedSampler({ root: new TraceIdRatioBasedSampler(Number.isFinite(sampling) ? Math.min(1, Math.max(0, sampling)) : 0.1) }),
      spanProcessors: [new BatchSpanProcessor({ exporter, maxQueueSize: 256, maxExportBatchSize: 32, exportTimeoutMillis: 2500 })],
    });
    tracer = provider.getTracer("rag-rh");
  } catch {
    console.warn(JSON.stringify({ evento: "telemetria_configuracao_invalida" }));
  }
  return tracer;
}

type Medidas = {
  requestId?: string;
  sessao?: string;
  modelo?: string;
  prompt?: string;
  versao?: string;
  status?: number;
  resultado?: string;
  ttftMs?: number;
  latenciaMs?: number;
  tokensEntrada?: number;
  tokensSaida?: number;
  ferramentas?: number;
};

// Apenas atributos definidos neste contrato são emitidos. O exportador não recebe eventos do SDK com conteúdo.
function encerrar(span: Span | undefined, medidas: Medidas) {
  for (const [chave, valor] of Object.entries(medidas)) {
    if (valor !== undefined) span?.setAttribute(`rag.${chave}`, valor);
  }
  span?.end();
}

export function iniciarTrace(requestId: string, sessao: string, modelo: string, prompt: string) {
  const otel = getTracer();
  const atributosTrace = { "langfuse.session.id": sessao, "langfuse.version": prompt, "langfuse.trace.metadata.requestId": requestId };
  const raiz = otel?.startSpan("chat", { attributes: atributosTrace });
  const contexto: Context = raiz ? trace.setSpan(ROOT_CONTEXT, raiz) : ROOT_CONTEXT;
  const inicio = performance.now();
  return {
    etapa(nome: "planejamento" | "geracao" | "buscarPolitica" | "embedding" | "retrieval", modeloEtapa?: string) {
      const tipo = {
        planejamento: "generation", geracao: "generation", buscarPolitica: "tool", embedding: "embedding", retrieval: "retriever",
      }[nome];
      const span = otel?.startSpan(nome, {
        attributes: {
          ...atributosTrace, "langfuse.observation.type": tipo,
          "gen_ai.request.model": modeloEtapa ?? (tipo === "generation" ? modelo : undefined),
        },
      }, contexto);
      return (medidas: Medidas = {}) => {
        if (medidas.tokensEntrada !== undefined) span?.setAttribute("gen_ai.usage.input_tokens", medidas.tokensEntrada);
        if (medidas.tokensSaida !== undefined) span?.setAttribute("gen_ai.usage.output_tokens", medidas.tokensSaida);
        encerrar(span, medidas);
      };
    },
    encerrar(medidas: Medidas) {
      const fim = { ...medidas, requestId, modelo, prompt, latenciaMs: Math.round(performance.now() - inicio) };
      encerrar(raiz, { ...fim, sessao });
      console.info(JSON.stringify({ evento: "chat", ...fim }));
    },
  };
}

export function registrarLimite(requestId: string, status: number, categoria: string) {
  if (status >= 400 || randomInt(100) < 10) {
    console.info(JSON.stringify({ evento: "admissao_chat", requestId, status, categoria }));
  }
}
