import { createServer } from "node:http";
import { once } from "node:events";
import { expect, it, vi } from "vitest";
import { fecharObservabilidade, iniciarTrace } from "@/lib/observabilidade";

it("exporta OTLP opcional com metadados produzidos pela aplicação", async () => {
  let caminho: string | undefined;
  let proxyRecebeuCredenciais = false;
  let versaoIngestao: string | string[] | undefined;
  let bytes = "";
  const collector = createServer(async (req, res) => {
    caminho = req.url;
    versaoIngestao = req.headers["x-langfuse-ingestion-version"];
    proxyRecebeuCredenciais = req.headers.authorization?.startsWith("Basic ") ?? false;
    for await (const chunk of req) bytes += String(chunk);
    res.writeHead(200, { "content-type": "application/json" }).end("{}");
  });
  collector.listen(0, "127.0.0.1");
  await once(collector, "listening");
  const endereco = collector.address();
  if (!endereco || typeof endereco === "string") throw new Error("O coletor local não iniciou.");
  vi.stubEnv("LANGFUSE_BASE_URL", `http://127.0.0.1:${endereco.port}`);
  vi.stubEnv("LANGFUSE_PUBLIC_KEY", "fixture-publica");
  vi.stubEnv("LANGFUSE_SECRET_KEY", "fixture-secreta");
  vi.stubEnv("LANGFUSE_SAMPLE_RATE", "1");
  try {
    const trace = iniciarTrace("id-teste-de-trace", "sessao-pseudonimizada", "modelo-fixture", "prompt-v1");
    trace.etapa("embedding")({ resultado: "concluido" });
    trace.encerrar({ tokensEntrada: 10, tokensSaida: 2, status: 200 });
    await fecharObservabilidade();
    expect(caminho).toBe("/api/public/otel/v1/traces");
    expect(proxyRecebeuCredenciais).toBe(true);
    expect(versaoIngestao).toBe("4");
    expect(bytes).toContain("id-teste-de-trace");
    expect(bytes).toContain("sessao-pseudonimizada");
    expect(bytes).toContain("embedding");
    expect(bytes).not.toContain("fixture-secreta");
  } finally {
    vi.unstubAllEnvs();
    collector.close();
  }
});
