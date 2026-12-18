import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { medirCaso, resumirRecuperacao } from "./metricas";

const casos = [
  medirCaso(["1.3"], ["1.3", "1.3.1"], 5),
  medirCaso(["2.2", "2.3"], ["2.2", "2.2", "2.3"], 5),
  medirCaso(["6.3"], ["1.3", "1.3", "2.2", "2.2", "2.3", "6.3"], 5),
  medirCaso([], [], 5),
];
const metricas = resumirRecuperacao(casos);
assert.equal(metricas.chunks["hit@5"], 2 / 3);
assert.equal(metricas.todasAsSecoes, 2 / 3);
assert.equal(metricas.semFonteComResultados, 0);
const relatorio = { tipo: "fixtures de métricas", status: "aprovada", data: new Date().toISOString(), metricas };
mkdirSync("eval/results", { recursive: true });
writeFileSync("eval/results/deterministico.json", JSON.stringify(relatorio, null, 2));
console.info(JSON.stringify(relatorio));
