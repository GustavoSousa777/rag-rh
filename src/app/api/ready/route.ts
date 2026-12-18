import { getEnv } from "@/lib/env";
import { versaoPronta } from "@/lib/rag/retriever";
import { getCapacidade } from "@/lib/security/capacidade";
import { comSinal } from "@/lib/tempo";

export const dynamic = "force-dynamic";

export async function GET() {
  const headers = { "Cache-Control": "no-store" };
  try {
    getEnv();
    const sinal = AbortSignal.timeout(2500);
    const [versao] = await Promise.all([
      versaoPronta(sinal),
      comSinal(getCapacidade().ping(), sinal),
    ]);
    if (versao) return Response.json({ status: "ready" }, { headers });
  } catch {
    // Os detalhes das dependências são de operação.
  }
  return Response.json({ status: "unavailable" }, { status: 503, headers });
}
