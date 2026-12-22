import test from "node:test";
import assert from "node:assert/strict";
import {
  montarPayloadSolicitacaoBancoHoras,
  textoOpcaoFolgaDispensa,
  validarSolicitacaoBancoHoras,
  valorHorasFormularioBancoHoras,
} from "../src/utils/bancoHorasSolicitacao.js";

import { readFileSync } from "node:fs";
const fonteFormulario = readFileSync(new URL("../src/pages/BancoHorasPolicial.jsx", import.meta.url), "utf8");

const base = {
  tipo: "dispensa",
  origemDispensa: "folga",
  horas: "24",
  quantidadeFolgas: "1",
  dataFatoFolga: "",
  dataServico: "2026-12-06",
  turno: "A",
  turnoDescricao: "",
  ocorrencia: "",
  justificativa: "teste",
};

test("opção de folga mostra texto correto para 0, 1 e múltiplas folgas", () => {
  assert.equal(textoOpcaoFolgaDispensa(0), "Nenhuma folga disponível");
  assert.equal(textoOpcaoFolgaDispensa(1), "Abater do saldo de folgas (1 disponível)");
  assert.equal(
    textoOpcaoFolgaDispensa(2),
    "Abater do saldo de folgas (2 disponíveis)",
  );
  assert.equal(
    textoOpcaoFolgaDispensa(5),
    "Abater do saldo de folgas (5 disponíveis)",
  );
});

test("dispensa exibe 12 horas fixas e mantém horas editáveis nas demais solicitações", () => {
  assert.equal(valorHorasFormularioBancoHoras("dispensa", "24"), "12");
  assert.equal(valorHorasFormularioBancoHoras("inclusao_horas", "24"), "24");
});

test("payload envia 12 horas para dispensa e não solicita escolha individual da folga", () => {
  const dispensa = montarPayloadSolicitacaoBancoHoras({ ...base, horas: "24" });
  const inclusao = montarPayloadSolicitacaoBancoHoras({
    ...base,
    tipo: "inclusao_horas",
    horas: "24",
  });

  assert.equal(dispensa.horas_solicitadas, 12);
  assert.equal(dispensa.folga_unidade_id, null);
  assert.equal(inclusao.horas_solicitadas, 24);
});

test("solicitação com turno normal mantém a validação atual", () => {
  assert.equal(validarSolicitacaoBancoHoras(base), "");
});

test("turno OUTRO com descrição é válido e segue no payload junto à compensação por folga", () => {
  const formulario = { ...base, turno: "OUTRO", turnoDescricao: "ahf" };
  assert.equal(validarSolicitacaoBancoHoras(formulario), "");

  const payload = montarPayloadSolicitacaoBancoHoras(formulario);
  assert.equal(payload.tipo, "dispensa");
  assert.equal(payload.origem_dispensa, "folga");
  assert.equal(payload.data_servico, "2026-12-06");
  assert.equal(payload.turno, "OUTRO");
  assert.equal(payload.turno_descricao, "ahf");
  assert.equal(payload.justificativa, "teste");
  assert.equal(payload.horas_solicitadas, 12, "dispensa continua seguindo a regra existente de um turno de 12 horas");
});

test("turno OUTRO sem descrição é recusado no frontend", () => {
  assert.equal(
    validarSolicitacaoBancoHoras({ ...base, turno: "OUTRO", turnoDescricao: "  " }),
    "Descreva o outro turno.",
  );
});

test("dispensa compensada por folga só informa a forma de abatimento", () => {
  assert.equal(validarSolicitacaoBancoHoras(base), "");
  assert.equal(validarSolicitacaoBancoHoras({ ...base, origemDispensa: "banco_horas" }), "");
});

test("formulário informa reserva e transfere a escolha individual ao Oficial ou escalante", () => {
  assert.match(fonteFormulario, /Uma folga será reservada para esta solicitação/);
  assert.doesNotMatch(fonteFormulario, /SelecaoFolgaDispensa/);
  assert.match(textoOpcaoFolgaDispensa(2), /Abater do saldo de folgas/);
});

test("campos principais ausentes continuam bloqueando o envio", () => {
  assert.equal(
    validarSolicitacaoBancoHoras({ ...base, dataServico: "" }),
    "Informe a data do serviço, o turno e a justificativa.",
  );
  assert.equal(
    validarSolicitacaoBancoHoras({ ...base, turno: "" }),
    "Informe a data do serviço, o turno e a justificativa.",
  );
  assert.equal(
    validarSolicitacaoBancoHoras({ ...base, justificativa: "  " }),
    "Informe a data do serviço, o turno e a justificativa.",
  );
});

test("solicitação de crédito de folga mantém os campos obrigatórios", () => {
  const folga = { ...base, tipo: "folga", dataFatoFolga: "2026-12-01", ocorrencia: "BO fictício" };
  assert.equal(validarSolicitacaoBancoHoras(folga), "");
  assert.equal(validarSolicitacaoBancoHoras({ ...folga, ocorrencia: "" }).startsWith("Para solicitar folga"), true);
});
