import test from "node:test";
import assert from "node:assert/strict";
import { dataIsoDrsoValida, disponibilidadeCobreServico, filtrarDisponibilidadesCompativeis, intervaloDrso, minutosHorario, ultimosDrsosRealizados } from "../src/utils/drsoAvailability.js";

test("valida horários e constrói intervalo que cruza a meia-noite", () => {
  assert.equal(dataIsoDrsoValida("2026-02-31"), false);
  assert.equal(dataIsoDrsoValida("2026-02-28"), true);
  assert.equal(minutosHorario("24:00"), null);
  assert.equal(minutosHorario("18:00"), 1080);
  const periodo = intervaloDrso("2026-12-24", "18:00", "00:00");
  assert.equal(periodo.fim - periodo.inicio, 6 * 60 * 60_000);
});

test("exige que a disponibilidade cubra todo o serviço e aceita qualquer horário", () => {
  const servico = { data_servico: "2026-12-24", horario_inicio: "22:00", horario_fim: "02:00" };
  assert.equal(disponibilidadeCobreServico({ data_servico: servico.data_servico, tipo_horario: "OUTRO", horario_inicio: "20:00", horario_fim: "02:30" }, servico), true);
  assert.equal(disponibilidadeCobreServico({ data_servico: servico.data_servico, tipo_horario: "OUTRO", horario_inicio: "22:30", horario_fim: "02:30" }, servico), false);
  assert.equal(disponibilidadeCobreServico({ data_servico: servico.data_servico, tipo_horario: "QUALQUER" }, servico), true);
});

test("remove policiais repetidos da mesma lista de compatibilidade", () => {
  const escala = { data_servico: "2026-12-24", horario_inicio: "10:30", horario_fim: "11:30" };
  const lista = [
    { id: "1", policial_id: "p1", data_servico: escala.data_servico, tipo_horario: "10_16", horario_inicio: "10:00", horario_fim: "16:00" },
    { id: "2", policial_id: "p1", data_servico: escala.data_servico, tipo_horario: "OUTRO", horario_inicio: "09:00", horario_fim: "12:00" },
    { id: "3", policial_externo_id: "p2", data_servico: escala.data_servico, tipo_horario: "QUALQUER" },
  ];
  assert.deepEqual(filtrarDisponibilidadesCompativeis(lista, escala).map((item) => item.id), ["1", "3"]);
});

test("usa a última DRSO voluntária realizada mesmo quando ocorreu em outro mês", () => {
  const escalas = [
    { id: "dez", data_servico: "2026-12-22", horario_inicio: "10:00", horario_fim: "16:00" },
    { id: "jan", data_servico: "2027-01-03", horario_inicio: "10:00", horario_fim: "16:00" },
    { id: "comp", data_servico: "2026-12-27", horario_inicio: "10:00", horario_fim: "16:00" },
  ];
  const vinculos = [
    { policial_id: "p1", escala_id: "dez", modalidade_servico: "VOLUNTARIA", realizacao_status: "REALIZADO" },
    { policial_id: "p1", escala_id: "jan", modalidade_servico: "VOLUNTARIA", realizacao_status: "PROGRAMADO" },
    { policial_id: "p1", escala_id: "comp", modalidade_servico: "COMPULSORIA", realizacao_status: "REALIZADO" },
  ];
  assert.deepEqual(ultimosDrsosRealizados(vinculos, escalas, "2027-01-03 12:00:00"), { "i:p1": "2026-12-27" });
  assert.deepEqual(ultimosDrsosRealizados(vinculos, escalas, "2027-01-03 17:00:00"), { "i:p1": "2027-01-03" });
});
