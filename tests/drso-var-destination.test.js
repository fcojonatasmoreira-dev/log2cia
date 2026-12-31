import test from "node:test";
import assert from "node:assert/strict";
import { resolverEscalaDestinoVar } from "../src/utils/drsoVar.js";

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
