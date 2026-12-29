import test from "node:test";
import assert from "node:assert/strict";
import { filtrarPoliciaisPorBusca, ordenarPoliciaisHierarquicamente } from "../src/utils/hierarquiaPolicial.js";
import { agregarHorasDrso } from "../src/utils/drsoVar.js";

const policias = [
  { id: "3", posto_graduacao: "Soldado", numeral: "3", nome_guerra: "João", matricula: "AB-123" },
  { id: "1", posto_graduacao: "Capitão", numeral: "20", nome_guerra: "Lima" },
  { id: "2", posto_graduacao: "Capitão", numeral: "4", nome_guerra: "Ávila" },
];

test("ordena por hierarquia e antiguidade numérica e pesquisa acentos/capitalização", () => {
  assert.deepEqual(ordenarPoliciaisHierarquicamente(policias).map((p) => p.id), ["2", "1", "3"]);
  assert.equal(filtrarPoliciaisPorBusca(policias, { busca: "joao" })[0].id, "3");
  assert.equal(filtrarPoliciaisPorBusca(policias, { busca: "AB-123" })[0].id, "3");
  assert.equal(filtrarPoliciaisPorBusca(policias, { busca: "ÁVILA" })[0].id, "2");
});

test("separa VAR oficial de pré-seleções, respeita modalidade e não duplica vínculos", () => {
  const policiais = [
    { id: "p1", posto_graduacao: "Capitão", numeral: "2", nome_guerra: "Lima" },
    { id: "p2", posto_graduacao: "Soldado", numeral: "1", nome_guerra: "Rocha" },
  ];
  const escalas = [
    { id: "fechada", status: "fechada", data_servico: "2026-12-01", horario_inicio: "06:00", horario_fim: "12:00" },
    { id: "aberta", status: "aberta", data_servico: "2026-12-02", horario_inicio: "18:00", horario_fim: "00:00" },
    { id: "cancelada", status: "fechada", data_servico: "2026-12-03", horario_inicio: "06:00", horario_fim: "12:00" },
    { id: "legada", status: "fechada", data_servico: "2026-12-04", horario_inicio: "06:00", horario_fim: "12:00" },
    { id: "desistencia", status: "aberta", data_servico: "2026-12-05", horario_inicio: "06:00", horario_fim: "12:00" },
    { id: "cancelamento", status: "fechada", data_servico: "2026-12-06", horario_inicio: "06:00", horario_fim: "12:00" },
  ];
  const vinculos = [
    { id: "1", escala_id: "fechada", policial_id: "p1", status: "selecionado", realizacao_status: "PROGRAMADO", modalidade_servico: "COMPULSORIA" },
    { id: "2", escala_id: "aberta", policial_id: "p1", status: "selecionado", realizacao_status: "LEGADO_NAO_CONFIRMADO", modalidade_servico: "VOLUNTARIA" },
    { id: "2", escala_id: "aberta", policial_id: "p1", status: "selecionado", realizacao_status: "LEGADO_NAO_CONFIRMADO", modalidade_servico: "VOLUNTARIA" },
    { id: "3", escala_id: "cancelada", policial_id: "p1", status: "selecionado", realizacao_status: "AUSENCIA", modalidade_servico: "VOLUNTARIA" },
    { id: "4", escala_id: "legada", policial_id: "p2", status: "selecionado", realizacao_status: "LEGADO_NAO_CONFIRMADO", modalidade_servico: "VOLUNTARIA" },
    { id: "5", escala_id: "aberta", policial_id: "p1", status: "retirado", realizacao_status: "REALIZADO", modalidade_servico: "VOLUNTARIA" },
    { id: "6", escala_id: "desistencia", policial_id: "p1", status: "retirado", realizacao_status: "DESISTENCIA", modalidade_servico: "VOLUNTARIA" },
    { id: "7", escala_id: "cancelamento", policial_id: "p1", status: "selecionado", realizacao_status: "CANCELADO", modalidade_servico: "COMPULSORIA" },
  ];
  const resultado = agregarHorasDrso({ policiais, escalas, vinculos, modo: "pre_var" });
  const p1 = resultado.find((p) => p.id === "p1");
  assert.equal(p1.horas_oficiais, 12);
  assert.equal(p1.qtd_compulsorias, 1);
  assert.equal(p1.qtd_voluntarias, 1);
  assert.equal(p1.pre_horas_voluntarias, 6);
  assert.equal(p1.total_previsto, 18);
  assert.equal(resultado.find((p) => p.id === "p2").horas_oficiais, 0);
});

test("reabertura move programação para pré-VAR e mantém serviços realizados oficiais", () => {
  const policiais = [{ id: "p1", posto_graduacao: "Soldado", numeral: "1" }];
  const escalas = [{ id: "s1", status: "aberta", data_servico: "2026-12-01", horario_inicio: "06:00", horario_fim: "12:00" }];
  const vinculos = [
    { id: "programado", escala_id: "s1", policial_id: "p1", status: "selecionado", realizacao_status: "PROGRAMADO" },
    { id: "realizado", escala_id: "s1", policial_id: "p1", status: "selecionado", realizacao_status: "REALIZADO" },
  ];
  const resultado = agregarHorasDrso({ policiais, escalas, vinculos, modo: "pre_var" })[0];
  assert.equal(resultado.horas_oficiais, 6);
  assert.equal(resultado.horas_pre_selecionadas, 6);
  assert.equal(resultado.total_previsto, 12);
});

test("ciclo fechar, reabrir, editar e fechar novamente transfere o VAR sem duplicar vínculos", () => {
  const policiais = [
    { id: "p1", posto_graduacao: "Capitão", numeral: "2" },
    { id: "p2", posto_graduacao: "Soldado", numeral: "1" },
  ];
  let escala = { id: "s1", status: "aberta", data_servico: "2041-01-10", horario_inicio: "06:00", horario_fim: "12:00", vagas: 2 };
  const vinculos = policiais.map((policial, index) => ({
    id: `v${index + 1}`, escala_id: "s1", policial_id: policial.id,
    status: "selecionado", realizacao_status: "LEGADO_NAO_CONFIRMADO", modalidade_servico: "VOLUNTARIA",
  }));
  const medir = () => agregarHorasDrso({ policiais, escalas: [escala], vinculos, modo: "pre_var" })
    .reduce((soma, pessoa) => ({
      horas_oficiais: soma.horas_oficiais + pessoa.horas_oficiais,
      horas_pre_selecionadas: soma.horas_pre_selecionadas + pessoa.horas_pre_selecionadas,
      total_previsto: soma.total_previsto + pessoa.total_previsto,
    }), { horas_oficiais: 0, horas_pre_selecionadas: 0, total_previsto: 0 });

  let total = medir();
  assert.equal(total.horas_oficiais, 0);
  assert.equal(total.horas_pre_selecionadas, 12);
  assert.equal(vinculos.length, escala.vagas);

  escala = { ...escala, status: "fechada" };
  vinculos.forEach((vinculo) => { vinculo.realizacao_status = "PROGRAMADO"; });
  total = medir();
  assert.equal(total.horas_oficiais, 12);
  assert.equal(total.horas_pre_selecionadas, 0);
  assert.equal(total.total_previsto, 12);

  escala = { ...escala, status: "aberta" };
  total = medir();
  assert.equal(total.horas_oficiais, 0);
  assert.equal(total.horas_pre_selecionadas, 12);
  assert.equal(total.total_previsto, 12);

  escala = { ...escala, horario_inicio: "07:00", horario_fim: "14:00" };
  total = medir();
  assert.equal(total.horas_pre_selecionadas, 14);
  assert.equal(vinculos.length, escala.vagas);

  escala = { ...escala, status: "fechada" };
  total = medir();
  assert.equal(total.horas_oficiais, 14);
  assert.equal(total.horas_pre_selecionadas, 0);
  assert.equal(total.total_previsto, 14);
  assert.equal(vinculos.length, 2);
});
