export function media(xs: number[]) {
  return xs.length ? xs.reduce((soma, x) => soma + x, 0) / xs.length : 0;
}

export function percentil(xs: number[], p: number) {
  return [...xs].sort((a, b) => a - b)[Math.max(0, Math.ceil(xs.length * p) - 1)] ?? null;
}

export function medirCaso(esperadas: string[], rankingChunks: string[], k: number) {
  const chunks = rankingChunks.slice(0, k);
  const secoes = [...new Set(chunks)];
  const esperadasUnicas = [...new Set(esperadas)];
  const posicao = (ranking: string[]) => ranking.findIndex((secao) => esperadasUnicas.includes(secao)) + 1;
  const acertos = esperadasUnicas.filter((secao) => secoes.includes(secao)).length;
  return {
    chunks, secoes,
    posChunk: posicao(chunks), posSecao: posicao(secoes),
    recallSecoes: esperadasUnicas.length ? acertos / esperadasUnicas.length : null,
    todas: esperadasUnicas.length > 0 && acertos === esperadasUnicas.length,
  };
}

export function resumirRecuperacao(linhas: ReturnType<typeof medirCaso>[]) {
  const relevantes = linhas.filter((linha) => linha.recallSecoes !== null);
  const resumirRanking = (campo: "posChunk" | "posSecao") => {
    const hit = (k: number) => media(relevantes.map((l) => Number(l[campo] > 0 && l[campo] <= k)));
    return { "hit@1": hit(1), "hit@3": hit(3), "hit@5": hit(5), mrr: media(relevantes.map((l) => l[campo] ? 1 / l[campo] : 0)) };
  };
  return {
    perguntasComFonte: relevantes.length,
    chunks: resumirRanking("posChunk"),
    secoes: resumirRanking("posSecao"),
    recallSecoes: media(relevantes.map((l) => l.recallSecoes ?? 0)),
    todasAsSecoes: media(relevantes.map((l) => Number(l.todas))),
    semFonte: linhas.length - relevantes.length,
    semFonteComResultados: linhas.filter((l) => l.recallSecoes === null && l.chunks.length > 0).length,
  };
}
