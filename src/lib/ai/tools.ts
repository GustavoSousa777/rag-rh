import "server-only";
import { tool } from "ai";
import { z } from "zod";
import { buscarTrechos, type Trecho } from "@/lib/rag/retriever";

const entrada = z.object({ consulta: z.string().trim().min(3).max(300) });
const saida = z.array(z.object({
  id: z.string().min(1), documento: z.string().min(1), versao: z.string().min(1),
  secao: z.string().min(1), capitulo: z.string(), titulo: z.string().min(1),
  pagina: z.number().int().positive(), paginaFinal: z.number().int().positive(),
  conteudo: z.string().min(1).max(1500), similaridade: z.number().min(-1.001).max(1.001),
})).max(10);

export function ferramentaPolitica(buscar: (consulta: string, sinal?: AbortSignal) => Promise<Trecho[]> =
  (consulta, sinal) => buscarTrechos(consulta, { sinal })) {
  return tool({
    description: "Consulta somente leitura ao manual fictício de RH em português.",
    inputSchema: entrada,
    outputSchema: saida,
    execute: async (args, { abortSignal }) => saida.parse(await buscar(entrada.parse(args).consulta, abortSignal)),
  });
}
