import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import CampoDuracaoUtilizacaoFolga from "../src/components/banco-horas/CampoDuracaoUtilizacaoFolga.js";
import { criarPayloadUtilizacaoFolga } from "../src/utils/bancoHorasManual.js";

test("renderiza o campo de duração para utilização no turno Outros", () => {
  const markup = renderToStaticMarkup(createElement(CampoDuracaoUtilizacaoFolga, {
    tipo: "utilizacao_folga",
    turno: "OUTRO",
    horasServico: "10",
    onChange: () => {},
  }));
  assert.match(markup, /Duração do serviço \(h\)/);
  assert.match(markup, /type="number"/);
  assert.match(markup, /value="10"/);
  assert.match(markup, /required=""/);
});

test("não renderiza duração para A/B nem para outros tipos de lançamento", () => {
  for (const props of [
    { tipo: "utilizacao_folga", turno: "A" },
    { tipo: "utilizacao_folga", turno: "B" },
    { tipo: "credito", turno: "OUTRO" },
  ]) {
    const markup = renderToStaticMarkup(createElement(CampoDuracaoUtilizacaoFolga, props));
    assert.equal(markup, "");
  }
});

test("monta o envio para Outros com descrição 14h às 00h e duração de 10 horas", () => {
  const payload = criarPayloadUtilizacaoFolga({
    policialId: "policial-2",
    dataReferencia: "2026-12-23",
    turno: "OUTRO",
    turnoDescricao: "14h às 00h",
    horasServico: "10",
    descricao: "dispensa",
  });

  assert.deepEqual(payload, {
    acao: "utilizar_folga",
    policial_id: "policial-2",
    data_referencia: "2026-12-23",
    horas_servico: 10,
    turno: "OUTRO",
    turno_descricao: "14h às 00h",
    descricao: "dispensa",
  });
});

test("A/B usam 12 horas e turno em branco continua opcional", () => {
  for (const [turno, turnoDescricao] of [["A", ""], ["B", ""], ["", ""]]) {
    const payload = criarPayloadUtilizacaoFolga({
      policialId: "policial-2",
      dataReferencia: "2026-12-23",
      turno,
      turnoDescricao,
      horasServico: "10",
      descricao: "dispensa",
    });
    assert.equal(payload.horas_servico, 12);
    assert.equal(payload.turno, turno || null);
    assert.equal(payload.turno_descricao, null);
  }
});
