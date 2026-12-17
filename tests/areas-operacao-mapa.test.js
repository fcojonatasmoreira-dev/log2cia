import test from "node:test";
import assert from "node:assert/strict";
import {
  construirFeicoesMapaAreas,
  criarUrlTileMapa,
  obterAnéisGeoJSON,
  obterCoordenadasFeicao,
  obterZoomEnquadrado,
  projetarCoordenadaMapa,
} from "../src/utils/areasOperacaoMapa.js";

test("projeta longitude e latitude em Web Mercator e limita latitudes polares", () => {
  assert.deepEqual(projetarCoordenadaMapa(0, 0, 0), { x: 128, y: 128 });
  const norte = projetarCoordenadaMapa(0, 90, 3);
  const sul = projetarCoordenadaMapa(0, -90, 3);
  assert.ok(Number.isFinite(norte.y));
  assert.ok(Number.isFinite(sul.y));
  assert.ok(norte.y < sul.y);
});

test("preserva anéis e componentes Polygon e MultiPolygon para desenhar o GeoJSON", () => {
  const polygon = { type: "Polygon", coordinates: [
    [[-38, -3], [-37, -3], [-37, -2], [-38, -3]],
    [[-37.8, -2.8], [-37.7, -2.8], [-37.7, -2.7], [-37.8, -2.8]],
  ] };
  const multi = { type: "MultiPolygon", coordinates: [polygon.coordinates, [[[1, 1], [2, 1], [2, 2], [1, 1]]] ] };
  assert.equal(obterAnéisGeoJSON(polygon).length, 2);
  assert.equal(obterAnéisGeoJSON(multi).length, 3);
});

test("gera feições com vínculo à macroárea e inclui coordenadas pontuais legadas", () => {
  const feicoes = construirFeicoesMapaAreas([{
    id: "macro-1",
    nome: "Macro sintética",
    geometria_geojson: { type: "Polygon", coordinates: [[[-38, -3], [-37, -3], [-37, -2], [-38, -3]]] },
    microareas_operacao: [{
      id: "micro-1",
      nome: "Micro sintética",
      geometria_geojson: { type: "MultiPolygon", coordinates: [[[[0, 0], [1, 0], [1, 1], [0, 0]]]] },
      longitude: "-38.5",
      latitude: "-3.5",
    }],
  }]);
  assert.deepEqual(feicoes.map((feicao) => feicao.tipo), ["macroarea", "microarea", "ponto"]);
  assert.ok(feicoes.every((feicao) => feicao.macroareaId === "macro-1"));
  assert.deepEqual(obterCoordenadasFeicao(feicoes[2]), [[-38.5, -3.5]]);
});

test("calcula enquadramento para bounds pequenos e grandes", () => {
  const perto = obterZoomEnquadrado([[-38.5, -3.5], [-38.49, -3.49]], 1000, 620);
  const distante = obterZoomEnquadrado([[-130, 40], [130, -40]], 1000, 620);
  assert.ok(perto > distante);
  assert.ok(perto <= 19);
  assert.ok(distante >= 2);
});

test("monta URLs OSM e Esri com X cíclico sem acrescentar nomes ou geometrias", () => {
  assert.equal(criarUrlTileMapa("mapa", 4, -1, 5), "https://tile.openstreetmap.org/4/15/5.png");
  assert.equal(criarUrlTileMapa("satelite", 4, 16, 5), "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/4/5/0");
});
