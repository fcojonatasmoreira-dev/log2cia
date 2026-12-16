import test from "node:test";
import assert from "node:assert/strict";
import { filtrarPoliciaisBancoHoras, normalizarBuscaPolicial } from "../src/utils/bancoHorasPolicialSearch.js";

const policiais = [
  { id: "1", nome_guerra: "Ávila", matricula: "30001234", numeral: 42 },
  { id: "2", nome_guerra: "Silva", matricula: "AB12345", numeral: 123 },
  { id: "3", nome_guerra: "Azevedo", matricula: "30009999", numeral: 7 },
];

test("busca do Banco de Horas ignora acentos e caixa e aceita trechos do nome de guerra", () => {
  assert.equal(normalizarBuscaPolicial("  ÁVILA "), "avila");
  assert.deepEqual(filtrarPoliciaisBancoHoras(policiais, "vIlA").map(({ id }) => id), ["1"]);
});

test("busca do Banco de Horas encontra trechos de matrícula e numeral", () => {
  assert.deepEqual(filtrarPoliciaisBancoHoras(policiais, "0123").map(({ id }) => id), ["1"]);
  assert.deepEqual(filtrarPoliciaisBancoHoras(policiais, "2345").map(({ id }) => id), ["2"]);
  assert.deepEqual(filtrarPoliciaisBancoHoras(policiais, "7").map(({ id }) => id), ["3"]);
});

test("busca vazia não mostra a lista inteira e não encontra campos fora do escopo", () => {
  assert.deepEqual(filtrarPoliciaisBancoHoras(policiais, "  "), []);
  assert.deepEqual(filtrarPoliciaisBancoHoras(policiais, "nome completo inexistente"), []);
});
