import test from "node:test";
import assert from "node:assert/strict";
import { filtrarLinhasVarPorHorario, resolverEscalaDestinoVar } from "../src/utils/drsoVar.js";

const escalas = [
  { id: "manha-1", data_servico: "2099-12-01", horario_inicio: "06:00", horario_fim: "12:00", local: "Centro" },
  { id: "manha-2", data_servico: "2099-12-01", horario_inicio: "06:00", horario_fim: "12:00", local: "Litoral" },
  { id: "noite", data_servico: "2099-12-01", horario_inicio: "18:00", horario_fim: "00:00", local: "Centro" },
];

test("a aba de horário resolve automaticamente a única escala daquela faixa", () => {
  assert.equal(resolverEscalaDestinoVar(escalas, "18:00–00:00", "manha-1")?.id, "noite");
});

test("horário com várias escalas exige escolha e só aceita escala da própria faixa", () => {
  assert.equal(resolverEscalaDestinoVar(escalas, "06:00–12:00", ""), null);
  assert.equal(resolverEscalaDestinoVar(escalas, "06:00–12:00", "noite"), null);
  assert.equal(resolverEscalaDestinoVar(escalas, "06:00–12:00", "manha-2")?.id, "manha-2");
});

test("Todos exige escolha explícita e não reaproveita a escala escolhida antes", () => {
  assert.equal(resolverEscalaDestinoVar(escalas, "todos", ""), null);
  assert.equal(resolverEscalaDestinoVar(escalas, "todos", "manha-1")?.id, "manha-1");
});

test("as abas de horário excluem pré-seleções incompatíveis e mantêm disponibilidade em vários horários", () => {
  const linhas = [
    { chave: "local:selecionado-fora", horarios: [], vinculos: [{ status: "selecionado", escala_id: "manha-1" }] },
    { chave: "local:voluntario-varios", horarios: ["06:00–12:00", "18:00–00:00"], vinculos: [] },
  ];
  assert.deepEqual(filtrarLinhasVarPorHorario(linhas, "06:00–12:00").map((item) => item.chave), ["local:voluntario-varios"]);
  assert.deepEqual(filtrarLinhasVarPorHorario(linhas, "18:00–00:00").map((item) => item.chave), ["local:voluntario-varios"]);
  assert.deepEqual(filtrarLinhasVarPorHorario(linhas, "todos").map((item) => item.chave), ["local:selecionado-fora", "local:voluntario-varios"]);
});

test("a aba Todos remove duplicidades por identidade policial", () => {
  const linhas = [
    { chave: "local:1", horarios: ["06:00–12:00"], nome: "Voluntário" },
    { chave: "local:1", horarios: ["18:00–00:00"], nome: "Voluntário duplicado" },
    { chave: "externo:1", horarios: ["06:00–12:00"], nome: "Externo" },
  ];
  assert.deepEqual(filtrarLinhasVarPorHorario(linhas, "todos").map((item) => item.nome), ["Voluntário", "Externo"]);
});
