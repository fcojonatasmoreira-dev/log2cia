import test from "node:test";
import assert from "node:assert/strict";
import { montarTimelineLicencas } from "../src/utils/licencasTimeline.js";

test("timeline ordena eventos persistidos e associa a perícia correspondente", () => {
  const eventos = [
    { id: "falta", tipo: "PERICIA_FALTA", pericia_id: "p1", criado_em: "2026-12-03T12:00:00Z", dados: { motivo_informado: "texto administrativo" } },
    { id: "criado", tipo: "REGISTRO_CRIADO", criado_em: "2026-12-01T12:00:00Z", dados: {} },
    { id: "agenda", tipo: "PERICIA_AGENDADA", pericia_id: "p1", criado_em: "2026-12-02T12:00:00Z", dados: {} },
  ];
  const pericias = [{ id: "p1", estado: "FALTA", data_hora: "2026-12-02T15:00:00Z", local: "NUS" }];
  const timeline = montarTimelineLicencas(eventos, pericias);
  assert.deepEqual(timeline.map(({ id }) => id), ["criado", "agenda", "falta"]);
  assert.equal(timeline[1].pericia.id, "p1");
  assert.match(timeline[1].descricao, /Atendimento previsto para/);
  assert.match(timeline[1].descricao, /NUS/);
});

test("timeline usa descrições administrativas fixas e exclui tipos não previstos", () => {
  const timeline = montarTimelineLicencas([
    { id: "complementar", tipo: "PERICIA_AGENDADA", criado_em: "2026-12-02T12:00:00Z", dados: { relacao: "COMPLEMENTAR", cid: "CID-SENSIVEL", observacoes_administrativas: "diagnóstico" } },
    { id: "pendente", tipo: "ENTREGA_FISICA_PENDENTE", criado_em: "2026-12-01T12:00:00Z", dados: {} },
    { id: "url", tipo: "ANEXO_URL_EMITIDA", criado_em: "2026-12-03T12:00:00Z", dados: {} },
  ]);
  assert.deepEqual(timeline.map(({ id }) => id), ["complementar"]);
  assert.equal(timeline[0].relacao, "COMPLEMENTAR");
  assert.doesNotMatch(JSON.stringify(timeline), /CID-SENSIVEL|diagnóstico/);
});

test("agendamento futuro permanece descrito como previsto, não como concluído", () => {
  const timeline = montarTimelineLicencas([
    { id: "futuro", tipo: "PERICIA_AGENDADA", pericia_id: "p1", criado_em: "2026-12-01T12:00:00Z", dados: {} },
  ], [{ id: "p1", estado: "AGENDADA", data_hora: "2027-01-01T15:00:00Z" }]);
  assert.match(timeline[0].descricao, /Atendimento previsto para/);
  assert.doesNotMatch(timeline[0].descricao, /realizado|concluído/i);
});
