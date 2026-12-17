import test from "node:test";
import assert from "node:assert/strict";
import { zipSync, strToU8 } from "fflate";
import {
  analisarArquivoKmlKmz,
  normalizarNomeAreaOperacao,
  validarGeometriaAreaGeoJSON,
} from "../server/api/_areasOperacaoImport.js";

const kml = (coordinates = "-38,-3 -37,-3 -37,-2 -38,-3") => `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><name>Área sintética</name><Polygon><outerBoundaryIs><LinearRing><coordinates>${coordinates}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark></Document></kml>`;
const b64 = (value) => Buffer.from(value).toString("base64");

test("normaliza acentos, caixa e espaços para detectar nomes equivalentes", () => {
  assert.equal(normalizarNomeAreaOperacao("  São   João "), "sao joao");
  assert.equal(normalizarNomeAreaOperacao("  São   João "), "sao joao");
  assert.equal(normalizarNomeAreaOperacao("SAO JOAO"), "sao joao");
});

test("extrai Polygon KML e converte ordem lon/lat", () => {
  const result = analisarArquivoKmlKmz({ nomeArquivo: "area.kml", conteudoBase64: b64(kml()) });
  assert.equal(result.length, 1);
  assert.equal(result[0].geometria_geojson.type, "Polygon");
  assert.deepEqual(result[0].geometria_geojson.coordinates[0][0], [-38, -3]);
  assert.equal(result[0].vertices, 4);
});

test("extrai somente o KML de um KMZ sintético sem buscar recursos remotos", () => {
  const kmz = zipSync({ "doc.kml": strToU8(kml()), "style.txt": strToU8("ignored") });
  const result = analisarArquivoKmlKmz({ nomeArquivo: "areas.kmz", conteudoBase64: Buffer.from(kmz).toString("base64") });
  assert.equal(result[0].nome, "Área sintética");
});

test("recusa DTD/entidades, NetworkLink e anéis abertos", () => {
  assert.throws(() => analisarArquivoKmlKmz({ nomeArquivo: "x.kml", conteudoBase64: b64(`<!DOCTYPE kml [<!ENTITY x SYSTEM 'file:///etc/passwd'>]>${kml()}`) }), /DTD|entidades/);
  assert.throws(() => analisarArquivoKmlKmz({ nomeArquivo: "x.kml", conteudoBase64: b64(kml().replace("</Document>", "<NetworkLink><Link><href>https://invalid.test</href></Link></NetworkLink></Document>")) }), /NetworkLink/);
  assert.throws(() => analisarArquivoKmlKmz({ nomeArquivo: "x.kml", conteudoBase64: b64(kml("-38,-3 -37,-3 -37,-2 -38,-2")) }), /fechados/);
});

test("recusa tipo de arquivo, base64 inválido, coordenadas fora de WGS84 e geometria inválida", () => {
  assert.throws(() => analisarArquivoKmlKmz({ nomeArquivo: "x.txt", conteudoBase64: b64(kml()) }), /KML ou KMZ/);
  assert.throws(() => analisarArquivoKmlKmz({ nomeArquivo: "x.kml", conteudoBase64: "%%%" }), /conteúdo.*inválido/i);
  assert.throws(() => analisarArquivoKmlKmz({ nomeArquivo: "x.kml", conteudoBase64: b64(kml("181,0 0,0 0,1 181,0")) }), /fora dos limites/);
  assert.equal(validarGeometriaAreaGeoJSON({ type: "MultiPolygon", coordinates: [[[[0, 0], [1, 0], [1, 1], [0, 0]]]] }), true);
  assert.equal(validarGeometriaAreaGeoJSON({ type: "Point", coordinates: [0, 0] }), false);
});

test("recusa KMZ sem assinatura ZIP", () => {
  assert.throws(() => analisarArquivoKmlKmz({ nomeArquivo: "x.kmz", conteudoBase64: b64("not a zip") }), /assinatura ZIP/);
});
