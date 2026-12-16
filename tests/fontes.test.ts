import { describe, expect, it } from "vitest";
import { fontesDaResposta } from "@/lib/ai/citacoes";
import type { Trecho } from "@/lib/rag/retriever";

const f = (secao: string): Trecho => ({
  id: secao, secao, titulo: "Política", capitulo: secao.split(".")[0], pagina: 1, paginaFinal: 2,
  conteudo: "Trecho reservado ao modelo", documento: "manual", versao: "versao-1", similaridade: 0.9,
});

describe("fontes validadas no servidor", () => {
  it("mostra somente as referências citadas e oculta conteúdo e similaridade", () => {
    const r = fontesDaResposta("Custa R$ 225,00 [F1][F2][F1].", [f("2.2"), f("2.3"), f("2.4")]);
    expect(r.map((x) => x.secao)).toEqual(["2.2", "2.3"]);
    expect(r[0]).toEqual({ id: "2.2", secao: "2.2", titulo: "Política", pagina: 1, paginaFinal: 2, documento: "manual", versao: "versao-1" });
  });

  it("ignora seções escritas em texto livre e marcadores fora dos resultados", () => {
    expect(fontesDaResposta("Veja a seção 1.3.2 ou 11.3 [F2].", [f("1.3")])).toEqual([]);
    expect(fontesDaResposta("Veja a política [F1].", [f("1.3")])).toHaveLength(1);
  });
});
