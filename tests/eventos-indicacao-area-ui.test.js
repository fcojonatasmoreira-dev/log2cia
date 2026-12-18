import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  aplicarMacroareaIndicada,
  confirmarIndicacaoArea,
  contarIndicacoesAreaPendentes,
  filtrarEventosPorIndicacaoArea,
} from "../src/utils/eventosIndicacaoArea.js";

const eventoId = "evento-sintetico";
const macroareaId = "macroarea-sintetica";

test("indicação confirmada atualiza card, contador e filtros; falha mantém pendência e decisão/OPO", async () => {
  const pendente = {
    id: eventoId,
    macroarea_responsavel_id: null,
    arquivado_em: null,
    status_aprovacao: "pendente",
    opo_numero: null,
  };
  const outroEvento = {
    ...pendente,
    id: "outro-evento-sintetico",
    status_aprovacao: "deferido",
    opo_numero: "OPO-sintética",
  };
  const arquivado = { ...pendente, id: "arquivado-sintetico", arquivado_em: "2026-12-16T12:00:00Z" };
  let eventos = [pendente, outroEvento, arquivado];
  assert.equal(contarIndicacoesAreaPendentes(eventos), 2);
  assert.deepEqual(filtrarEventosPorIndicacaoArea(eventos, "pendentes").map((item) => item.id), [eventoId, outroEvento.id, arquivado.id]);

  const registroPersistidoPelaApi = { ...pendente, macroarea_responsavel_id: macroareaId };
  await confirmarIndicacaoArea({
    eventoId,
    macroareaId,
    salvar: async () => ({ evento: registroPersistidoPelaApi }),
    aoConfirmar: (id, areaId) => { eventos = aplicarMacroareaIndicada(eventos, id, areaId); },
  });

  const atualizado = eventos.find((item) => item.id === eventoId);
  assert.equal(atualizado.macroarea_responsavel_id, macroareaId);
  assert.equal(contarIndicacoesAreaPendentes(eventos), 1);
  assert.deepEqual(filtrarEventosPorIndicacaoArea(eventos, "pendentes").map((item) => item.id), [outroEvento.id, arquivado.id]);
  assert.deepEqual(filtrarEventosPorIndicacaoArea(eventos, "indicadas").map((item) => item.id), [eventoId]);
  assert.equal(atualizado.status_aprovacao, "pendente");
  assert.equal(outroEvento.status_aprovacao, "deferido");
  assert.equal(outroEvento.opo_numero, "OPO-sintética");

  // Uma nova leitura do servidor conserva a indicação já persistida.
  const recarregados = [registroPersistidoPelaApi, outroEvento, arquivado];
  assert.equal(recarregados[0].macroarea_responsavel_id, macroareaId);
  assert.equal(contarIndicacoesAreaPendentes(recarregados), 1);
  assert.deepEqual(filtrarEventosPorIndicacaoArea(recarregados, "indicadas").map((item) => item.id), [eventoId]);

  let confirmou = false;
  await assert.rejects(confirmarIndicacaoArea({
    eventoId,
    macroareaId,
    salvar: async () => { throw new Error("falha sintética de registro"); },
    aoConfirmar: () => { confirmou = true; },
  }), /falha sintética de registro/);
  assert.equal(confirmou, false);
  assert.equal(pendente.macroarea_responsavel_id, null);
  assert.equal(contarIndicacoesAreaPendentes([pendente]), 1);
  assert.equal(filtrarEventosPorIndicacaoArea([pendente], "pendentes").length, 1);

  const page = readFileSync(new URL("../src/pages/Eventos.jsx", import.meta.url), "utf8");
  assert.match(page, /Indicação de área pendente/);
  assert.match(page, /Indicações de área pendentes: \{contarIndicacoesAreaPendentes\(eventos\)\}/);
  assert.match(page, /Filtrar por indicação de área/);
  assert.match(page, /Área indicada/);
  // O status da solicitação continua separado da indicação da macroárea.
  assert.match(page, /evento\.arquivado_em \? "Arquivada" : "Pendente"/);
});
