import type { Trecho } from "@/lib/rag/retriever";
import type { FontePublica } from "./tipos";

export function fontesDaResposta(texto: string, trechos: Trecho[]): FontePublica[] {
  const ids = [...new Set(Array.from(texto.matchAll(/\[F([1-9]\d?)\]/g), ([, n]) => Number(n)))];
  return ids.flatMap((n) => {
    const trecho = trechos[n - 1];
    if (!trecho) return [];
    const { id, documento, versao, secao, titulo, pagina, paginaFinal } = trecho;
    return [{ id, documento, versao, secao, titulo, pagina, paginaFinal }];
  });
}
