import test from "node:test";
import assert from "node:assert/strict";
import {
  aplicarFiltroPoliciaisAtivos,
  filtrarEfetivoAtual,
  filtrarDisponibilidadesParaNovaOperacao,
  filtrarPoliciaisElegiveisParaNovaOperacao,
  policialStatusAtivo,
  policialTransferido,
} from "../src/utils/efetivoAtual.js";

test("efetivo atual omite transferidos e permite consultá-los separadamente", () => {
  const policiais = [
    { id: "1", status: "EM ATIVIDADE" },
    { id: "2", status: "FÉRIAS" },
    { id: "3", status: "transferido" },
  ];

  assert.deepEqual(filtrarEfetivoAtual(policiais).map((item) => item.id), ["1", "2"]);
  assert.equal(policialTransferido(" TRANSFERIDO "), true);
  assert.equal(policialStatusAtivo(policiais[0]), true);
  assert.equal(policialStatusAtivo(policiais[2]), false);
});

test("novas operações aceitam apenas ativos operacionais e excluem transferidos", () => {
  const policiais = [
    { id: "1", status: "EM ATIVIDADE" },
    { id: "2", status: "ATIVO" },
    { id: "3", status: "FÉRIAS" },
    { id: "4", status: "TRANSFERIDO" },
  ];
  assert.deepEqual(filtrarPoliciaisElegiveisParaNovaOperacao(policiais).map((item) => item.id), ["1", "2"]);
});

test("disponibilidades DRSO de transferidos saem da seleção e as externas são preservadas", () => {
  const elegiveis = [{ id: "ativo", status: "EM ATIVIDADE" }];
  const disponibilidades = [
    { id: "d1", policial_id: "ativo" },
    { id: "d2", policial_id: "transferido" },
    { id: "d3", policial_externo_id: "externo" },
  ];
  assert.deepEqual(
    filtrarDisponibilidadesParaNovaOperacao(disponibilidades, elegiveis).map((item) => item.id),
    ["d1", "d3"],
  );
});

test("filtro de consulta mantém a contagem operacional no servidor", () => {
  const chamadas = [];
  const consulta = {
    eq(campo, valor) { chamadas.push(["eq", campo, valor]); return this; },
    neq(campo, valor) { chamadas.push(["neq", campo, valor]); return this; },
  };
  assert.equal(aplicarFiltroPoliciaisAtivos(consulta), consulta);
  assert.deepEqual(chamadas, [["eq", "status", "EM ATIVIDADE"], ["neq", "status", "TRANSFERIDO"]]);
});
