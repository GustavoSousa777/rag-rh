import { describe, expect, it } from "vitest";
import { medirCaso, percentil, resumirRecuperacao } from "../eval/metricas";

describe("métricas da avaliação determinística", () => {
  it("corta o ranking de chunks antes de deduplicar seções", () => {
    const caso = medirCaso(["6"], ["1", "1", "2", "3", "4", "6"], 5);
    expect(caso).toMatchObject({ chunks: ["1", "1", "2", "3", "4"], posChunk: 0, posSecao: 0, recallSecoes: 0, todas: false });
    expect(resumirRecuperacao([caso]).chunks["hit@5"]).toBe(0);
  });

  it("diferencia posição, recall de múltiplas fontes e consultas sem fonte", () => {
    const a = medirCaso(["B", "C"], ["A", "A", "B"], 5);
    const b = medirCaso(["C"], ["C", "B"], 5);
    const c = medirCaso([], ["A"], 5);
    expect(a).toMatchObject({ posChunk: 3, posSecao: 2, recallSecoes: 0.5, todas: false });
    expect(resumirRecuperacao([a, b, c])).toMatchObject({
      chunks: { "hit@1": 0.5, "hit@3": 1 }, recallSecoes: 0.75, todasAsSecoes: 0.5, semFonteComResultados: 1,
    });
    expect(percentil([100, 1, 10], 0.5)).toBe(10);
  });
});
