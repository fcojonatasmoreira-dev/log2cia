import test from "node:test";
import assert from "node:assert/strict";
import { construirFeicoesMapaAreas } from "../src/utils/areasOperacaoMapa.js";
import {
  executarExclusaoConfirmada,
  reconciliarMacroarea,
  reconciliarMicroarea,
  removerMacroarea,
  removerMicroarea,
  resumirAreasOperacao,
} from "../src/utils/areasOperacaoEstado.js";

const geoMacro = { type: "Polygon", coordinates: [[[-38.5, -3.7], [-38.4, -3.7], [-38.4, -3.6], [-38.5, -3.7]]] };
const geoMicroRemovida = { type: "Polygon", coordinates: [[[-38.48, -3.68], [-38.46, -3.68], [-38.46, -3.66], [-38.48, -3.68]]] };
const geoMicroPreservada = { type: "MultiPolygon", coordinates: [[[[ -38.44, -3.68], [-38.42, -3.68], [-38.42, -3.66], [-38.44, -3.68]]]] };

function areasSinteticas() {
  return [{
    id: "macro-sintetica",
    nome: "Macro sintética",
    ativa: true,
    geometria_geojson: geoMacro,
    microareas_operacao: [
      { id: "micro-remover", macroarea_id: "macro-sintetica", nome: "Micro removida", ativa: true, latitude: -3.67, longitude: -38.47, geometria_geojson: geoMicroRemovida },
      { id: "micro-preservar", macroarea_id: "macro-sintetica", nome: "Micro preservada", ativa: true, latitude: -3.67, longitude: -38.43, geometria_geojson: geoMicroPreservada },
    ],
  }];
}

test("exclusão confirmada sincroniza mapa, marcadores, polígonos, resumo e legenda preservando GeoJSON oficial", async () => {
  const antes = areasSinteticas();
  const featuresAntes = construirFeicoesMapaAreas(antes);
  let atual = antes;

  await executarExclusaoConfirmada(
    async () => ({ excluida: true }),
    () => { atual = removerMicroarea(atual, "micro-remover"); },
  );

  const featuresDepois = construirFeicoesMapaAreas(atual);
  assert.deepEqual(featuresDepois.map((feature) => feature.id), ["macro-macro-sintetica", "micro-micro-preservar", "ponto-micro-preservar"]);
  assert.ok(featuresAntes.some((feature) => feature.id === "micro-micro-remover"));
  assert.ok(!featuresDepois.some((feature) => feature.id.includes("micro-remover")));
  assert.equal(atual[0].geometria_geojson, geoMacro);
  assert.equal(atual[0].microareas_operacao[0].geometria_geojson, geoMicroPreservada);
  assert.deepEqual(resumirAreasOperacao(atual), { macroareas: 1, microareas: 1, ativas: 2 });
});

test("exclusão recusada ou não confirmada pela API mantém cadastros e visualizações inalterados", async () => {
  const antes = areasSinteticas();
  const featuresAntes = construirFeicoesMapaAreas(antes);
  let atual = antes;
  let atualizacoes = 0;

  await assert.rejects(executarExclusaoConfirmada(
    async () => { throw new Error("Vínculos impedem a exclusão."); },
    () => { atual = removerMicroarea(atual, "micro-remover"); atualizacoes += 1; },
  ), /Vínculos impedem/);

  await assert.rejects(executarExclusaoConfirmada(
    async () => ({ excluida: false, motivo: "vinculada" }),
    () => { atual = removerMicroarea(atual, "micro-remover"); atualizacoes += 1; },
  ), /não confirmou/);

  assert.equal(atual, antes);
  assert.equal(atualizacoes, 0);
  assert.deepEqual(construirFeicoesMapaAreas(atual), featuresAntes);
});

test("cadastro, edição e ativação usam a resposta da API preservando vínculos e limites importados", () => {
  const antes = areasSinteticas();
  const macroEditada = reconciliarMacroarea(antes, { id: "macro-sintetica", nome: "Macro atualizada", ativa: false });
  assert.equal(macroEditada[0].nome, "Macro atualizada");
  assert.equal(macroEditada[0].geometria_geojson, geoMacro);
  assert.equal(macroEditada[0].microareas_operacao.length, 2);
  assert.deepEqual(resumirAreasOperacao(macroEditada), { macroareas: 1, microareas: 2, ativas: 2 });

  const microEditada = reconciliarMicroarea(macroEditada, { id: "micro-preservar", macroarea_id: "macro-sintetica", nome: "Micro renomeada", ativa: false });
  assert.equal(microEditada[0].microareas_operacao[1].nome, "Micro renomeada");
  assert.equal(microEditada[0].microareas_operacao[1].geometria_geojson, geoMicroPreservada);
  assert.deepEqual(resumirAreasOperacao(microEditada), { macroareas: 1, microareas: 2, ativas: 1 });

  const microNova = reconciliarMicroarea(microEditada, { id: "micro-nova", macroarea_id: "macro-sintetica", nome: "Nova", ativa: true, geometria_geojson: null });
  assert.deepEqual(resumirAreasOperacao(microNova), { macroareas: 1, microareas: 3, ativas: 2 });
  const macroNova = reconciliarMacroarea(microNova, { id: "macro-nova", nome: "Nova macro", ativa: true, geometria_geojson: geoMacro });
  assert.deepEqual(resumirAreasOperacao(macroNova), { macroareas: 2, microareas: 3, ativas: 3 });
});

test("exclusão de macroárea atualiza o mapa geral somente após confirmação", async () => {
  const antes = [...areasSinteticas(), { id: "macro-outra", nome: "Outra", ativa: true, geometria_geojson: null, microareas_operacao: [] }];
  let atual = antes;
  await executarExclusaoConfirmada(async () => ({ excluida: true }), () => { atual = removerMacroarea(atual, "macro-outra"); });
  assert.deepEqual(atual.map((macroarea) => macroarea.id), ["macro-sintetica"]);
  assert.deepEqual(resumirAreasOperacao(atual), { macroareas: 1, microareas: 2, ativas: 3 });
});
