import test from "node:test";
import assert from "node:assert/strict";
import { cartoesLicencasDashboard } from "../src/utils/dashboardLicencas.js";
import { FILTROS_INDICADORES_LICENCAS } from "../src/utils/licencasIndicadores.js";

const metrics = { licencas: {
  afastamentosAtivos: 3,
  declaracoesComparecimento: 5,
  aguardandoEntrega: 2,
  aguardandoPericia: 1,
  periciasAgendadas: 4,
  faltasPendentesReagendamento: 1,
  retornosProximos: 2,
  cid: "não deve aparecer",
  medico_nome: "não deve aparecer",
} };

test("cards do Dashboard preservam os filtros de listagem correspondentes", () => {
  const cards = cartoesLicencasDashboard(metrics);
  assert.equal(cards.length, 7);
  assert.deepEqual(cards.map(({ valor }) => valor), [3, 5, 2, 1, 4, 1, 2]);
  assert.equal(cards[0].rota, "/licencas-atestados?estado=EM_ACOMPANHAMENTO&situacao_temporal=EM_ANDAMENTO");
  assert.equal(cards[1].rota, "/licencas-atestados?tipo_documental=DECLARACAO_COMPARECIMENTO");
  assert.equal(cards[2].rota, "/licencas-atestados?pendente=sim");
  assert.match(cards[3].rota, new RegExp(FILTROS_INDICADORES_LICENCAS.aguardandoPericia));
  assert.match(cards[4].rota, new RegExp(FILTROS_INDICADORES_LICENCAS.periciasAgendadas));
  assert.match(cards[5].rota, new RegExp(FILTROS_INDICADORES_LICENCAS.faltasPendentes));
  assert.match(cards[6].rota, new RegExp(FILTROS_INDICADORES_LICENCAS.retornosProximos));
  assert.doesNotMatch(JSON.stringify(cards), /cid|médico|medico_nome/i);
});

test("Dashboard pessoal usa a mesma listagem de indicadores com rótulo próprio", () => {
  const cards = cartoesLicencasDashboard(metrics, true);
  assert.equal(cards[0].titulo, "Meus afastamentos em andamento");
  assert.ok(cards.every((item) => item.rota.startsWith("/licencas-atestados")));
  assert.equal(cartoesLicencasDashboard({}).length, 0);
});
