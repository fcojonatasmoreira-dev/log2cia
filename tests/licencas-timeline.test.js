import test from "node:test";
import assert from "node:assert/strict";
import { montarTimelineLicencas } from "../src/utils/licencasTimeline.js";

test("atestado simples mostra criação e situação física sem etapas de perícia", () => {
  const registro = {
    id: "atestado-1", categoria: "ATESTADO", criado_em: "2026-12-01T12:00:00Z",
    entrega_fisica_status: "PENDENTE",
  };
  const timeline = montarTimelineLicencas(registro, [
    { id: "criado", tipo: "REGISTRO_CRIADO", criado_em: registro.criado_em, ator_id: "p1" },
    { id: "pericia-indevida", tipo: "PERICIA_AGENDADA", pericia_id: "px", criado_em: "2026-12-02T12:00:00Z" },
  ], [{ id: "px", estado: "AGENDADA" }]);

  assert.deepEqual(timeline.map((etapa) => etapa.tipo), ["REGISTRO_CRIADO", "ENTREGA_FISICA_PENDENTE"]);
  assert.equal(timeline[0].situacao, "concluida");
  assert.equal(timeline[1].situacao, "atual");
  assert.equal(timeline[1].derivada, true);
  assert.equal(timeline[1].criado_em, null);
});

test("declaração de comparecimento mostra criação sem linguagem de afastamento", () => {
  const registro = { id: "comparecimento-1", tipo_documental: "DECLARACAO_COMPARECIMENTO", categoria: null, criado_em: "2026-12-08T12:00:00Z", entrega_fisica_status: "PENDENTE" };
  const timeline = montarTimelineLicencas(registro, [
    { id: "criado", tipo: "REGISTRO_CRIADO", criado_em: registro.criado_em, ator_id: "p1" },
  ]);
  assert.equal(timeline[0].descricao, "Declaração de comparecimento registrada no sistema; não representa afastamento integral.");
  assert.deepEqual(timeline.map((item) => item.tipo), ["REGISTRO_CRIADO", "ENTREGA_FISICA_PENDENTE"]);
});

test("entrega recebida usa o evento real, responsável e data sem duplicar etapa", () => {
  const registro = { id: "atestado-2", categoria: "ATESTADO", entrega_fisica_status: "RECEBIDA" };
  const timeline = montarTimelineLicencas(registro, [
    { id: "recebida", tipo: "ENTREGA_FISICA_RECEBIDA", criado_em: "2026-12-02T14:00:00Z", ator_id: "p1" },
  ]);
  assert.equal(timeline.length, 1);
  assert.equal(timeline[0].situacao, "concluida");
  assert.equal(timeline[0].ator_id, "p1");
  assert.equal(timeline[0].criado_em, "2026-12-02T14:00:00Z");
  assert.equal(timeline[0].derivada, false);
});

test("LTS sem histórico de perícia mostra espera como estado atual, não como evento histórico", () => {
  const timeline = montarTimelineLicencas({ id: "lts-2", categoria: "LTS", entrega_fisica_status: "RECEBIDA" }, []);
  const espera = timeline.find((etapa) => etapa.tipo === "PERICIA_AGUARDANDO");
  assert.ok(espera);
  assert.equal(espera.titulo, "Perícia aguardando agendamento");
  assert.equal(espera.situacao, "atual");
  assert.equal(espera.derivada, true);
  assert.equal(espera.criado_em, null);
});

test("LTS preserva agendamentos, falta, cancelamento, comparecimento e perícia complementar", () => {
  const registro = { id: "lts-3", categoria: "LTS", criado_em: "2026-12-01T08:00:00Z", entrega_fisica_status: "RECEBIDA" };
  const pericias = [
    { id: "p1", estado: "FALTA", criado_em: "2026-12-02T08:00:00Z", data_hora: "2026-12-03T10:00:00Z", local: "NUS", observacoes: "diagnóstico privado" },
    { id: "p2", estado: "CANCELADA", criado_em: "2026-12-04T08:00:00Z", data_hora: "2026-12-05T10:00:00Z", substitui_pericia_id: "p1" },
    { id: "p3", estado: "REALIZADA", criado_em: "2026-12-06T08:00:00Z", data_hora: "2026-12-07T10:00:00Z", substitui_pericia_id: "p2" },
    { id: "p4", estado: "AGENDADA", criado_em: "2026-12-08T08:00:00Z", data_hora: "2026-12-10T10:00:00Z", substitui_pericia_id: "p3" },
  ];
  const eventos = [
    { id: "create", tipo: "REGISTRO_CRIADO", criado_em: "2026-12-01T08:00:00Z", ator_id: "policial" },
    { id: "receipt", tipo: "ENTREGA_FISICA_RECEBIDA", criado_em: "2026-12-01T09:00:00Z", ator_id: "p1" },
    { id: "schedule-1", tipo: "PERICIA_AGENDADA", pericia_id: "p1", criado_em: "2026-12-02T08:00:00Z", ator_id: "p1" },
    { id: "absence", tipo: "PERICIA_FALTA", pericia_id: "p1", criado_em: "2026-12-03T10:00:00Z", ator_id: "p1" },
    { id: "schedule-2", tipo: "PERICIA_REAGENDADA", pericia_id: "p2", criado_em: "2026-12-04T08:00:00Z", ator_id: "p1" },
    { id: "cancel", tipo: "PERICIA_CANCELADA", pericia_id: "p2", criado_em: "2026-12-05T09:00:00Z", ator_id: "p1" },
    { id: "schedule-3", tipo: "PERICIA_REAGENDADA", pericia_id: "p3", criado_em: "2026-12-06T08:00:00Z", ator_id: "p1" },
    { id: "attended", tipo: "PERICIA_REALIZADA", pericia_id: "p3", criado_em: "2026-12-07T10:00:00Z", ator_id: "p1" },
    { id: "complement", tipo: "PERICIA_AGENDADA", pericia_id: "p4", criado_em: "2026-12-08T08:00:00Z", dados: { relacao: "COMPLEMENTAR", cid: "CID-SENSIVEL", observacoes_administrativas: "diagnóstico" } },
    { id: "ignored", tipo: "ANEXO_URL_EMITIDA", criado_em: "2026-12-09T08:00:00Z" },
  ];
  const timeline = montarTimelineLicencas(registro, eventos, pericias);
  assert.deepEqual(timeline.map((etapa) => etapa.id), ["create", "receipt", "schedule-1", "absence", "schedule-2", "cancel", "schedule-3", "attended", "complement"]);
  assert.equal(timeline.find((etapa) => etapa.id === "absence").situacao, "falha");
  assert.equal(timeline.find((etapa) => etapa.id === "cancel").situacao, "cancelada");
  assert.equal(timeline.find((etapa) => etapa.id === "complement").titulo, "Perícia complementar");
  assert.equal(timeline.find((etapa) => etapa.id === "complement").situacao, "atual");
  assert.equal(timeline.find((etapa) => etapa.id === "complement").pericia.observacoes, undefined);
  assert.match(timeline.find((etapa) => etapa.id === "attended").descricao, /não homologa/);
  assert.doesNotMatch(JSON.stringify(timeline), /CID-SENSIVEL|diagnóstico privado|diagnóstico/);
});

test("após falta ou cancelamento sem novo agendamento, aguardar é o único estado derivado atual", () => {
  const registro = { id: "lts-4", categoria: "LTS", entrega_fisica_status: "RECEBIDA" };
  const pericias = [{ id: "p1", estado: "FALTA", criado_em: "2026-12-03T12:00:00Z" }];
  const timeline = montarTimelineLicencas(registro, [
    { id: "falta", tipo: "PERICIA_FALTA", pericia_id: "p1", criado_em: "2026-12-03T12:00:00Z" },
  ], pericias);
  assert.equal(timeline.find((etapa) => etapa.id === "falta").situacao, "falha");
  const espera = timeline.find((etapa) => etapa.tipo === "PERICIA_AGUARDANDO");
  assert.equal(espera.situacao, "atual");
  assert.equal(espera.titulo, "Aguardando novo agendamento");
});

test("dados administrativos de eventos não repassam campos clínicos nem metadados de anexo", () => {
  const timeline = montarTimelineLicencas({ id: "lts-5", categoria: "LTS" }, [
    { id: "complementar", tipo: "PERICIA_AGENDADA", pericia_id: "p1", criado_em: "2026-12-02T12:00:00Z", dados: { relacao: "COMPLEMENTAR", cid: "CID-SENSIVEL", observacoes_administrativas: "diagnóstico" } },
    { id: "pendente", tipo: "ENTREGA_FISICA_PENDENTE", criado_em: "2026-12-01T12:00:00Z", dados: {} },
    { id: "url", tipo: "ANEXO_URL_EMITIDA", criado_em: "2026-12-03T12:00:00Z", dados: {} },
  ], [{ id: "p1", estado: "AGENDADA", criado_em: "2026-12-02T12:00:00Z" }]);
  assert.deepEqual(timeline.map(({ id }) => id), ["complementar"]);
  assert.equal(timeline[0].relacao, "COMPLEMENTAR");
  assert.doesNotMatch(JSON.stringify(timeline), /CID-SENSIVEL|diagnóstico/);
});

test("correção administrativa é humanizada e preserva a comparação registrada", () => {
  const timeline = montarTimelineLicencas({ id: "lts-edit", categoria: "LTS" }, [{
    id: "edit", tipo: "ESTADO_ALTERADO", criado_em: "2026-12-15T12:30:00Z", ator_id: "p1",
    dados: { acao: "REGISTRO_EDITADO", campos_alterados: {
      data_inicio: { antes: "2026-12-01", depois: "2026-12-02" },
      observacao_administrativa: { antes: "Antiga", depois: "Nova" },
    } },
  }]);
  assert.equal(timeline[0].titulo, "Registro corrigido");
  assert.equal(timeline[0].alteracoes[0].rotulo, "Início do período");
  assert.equal(timeline[0].alteracoes[0].antes, "01/12/2026");
  assert.equal(timeline[0].alteracoes[0].depois, "02/12/2026");
  assert.equal(timeline[0].alteracoes[1].rotulo, "Observação administrativa");
});
