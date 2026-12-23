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
  horas: "12",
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

test("dispensa apresenta a duração escolhida e mantém horas editáveis nas demais solicitações", () => {
  assert.equal(valorHorasFormularioBancoHoras("dispensa", "24"), "24");
  assert.equal(valorHorasFormularioBancoHoras("inclusao_horas", "24"), "24");
});

test("payload envia a duração autorizada e não solicita escolha individual da folga", () => {
  const dispensa = montarPayloadSolicitacaoBancoHoras(base);
  const inclusao = montarPayloadSolicitacaoBancoHoras({
    ...base,
    tipo: "inclusao_horas",
    horas: "24",
  });

  assert.equal(dispensa.horas_solicitadas, 12);
  assert.equal(dispensa.folga_unidade_id, null);
  assert.equal(inclusao.horas_solicitadas, 24);
});

test("turnos A e B aceitam 12 horas e rejeitam duração incompatível", () => {
  assert.equal(validarSolicitacaoBancoHoras(base), "");
  assert.equal(validarSolicitacaoBancoHoras({ ...base, turno: "B", horas: "12" }), "");
  assert.match(validarSolicitacaoBancoHoras({ ...base, horas: "10" }), /A e B correspondem a 12 horas/);
});

test("duracões personalizadas de 10 e 6 horas preservam turno, origem e valor no payload", () => {
  for (const horas of ["10", "6"]) {
    const formulario = { ...base, turno: "OUTRO", turnoDescricao: "14h às 00h", horas };
    assert.equal(validarSolicitacaoBancoHoras(formulario), "");
    const payload = montarPayloadSolicitacaoBancoHoras(formulario);
    assert.equal(payload.horas_solicitadas, Number(horas));
    assert.equal(payload.turno, "OUTRO");
    assert.equal(payload.turno_descricao, "14h às 00h");
    assert.equal(payload.origem_dispensa, "folga");
  }
});

test("24 horas seleciona A+B e só permite compensação pelo Banco de Horas", () => {
  const formulario = { ...base, turno: "A+B", origemDispensa: "banco_horas", horas: "24" };
  assert.equal(validarSolicitacaoBancoHoras(formulario), "");
  assert.equal(montarPayloadSolicitacaoBancoHoras(formulario).horas_solicitadas, 24);
  assert.match(validarSolicitacaoBancoHoras({ ...formulario, turno: "A" }), /A e B correspondem a 12 horas/);
  assert.match(validarSolicitacaoBancoHoras({ ...formulario, origemDispensa: "folga" }), /só pode ser abatido do Banco de Horas/);
  assert.match(validarSolicitacaoBancoHoras({ ...formulario, turno: "A+B", horas: "12" }), /A \+ B corresponde a 24 horas/);
});

test("carga inválida e combinações incompatíveis são rejeitadas", () => {
  for (const horas of ["", "0", "-1", "10.001", "abc"]) {
    assert.ok(validarSolicitacaoBancoHoras({ ...base, turno: "OUTRO", turnoDescricao: "plantão", horas }));
  }
  assert.ok(validarSolicitacaoBancoHoras({ ...base, turno: "OUTRO", turnoDescricao: "plantão", horas: "24" }));
  assert.ok(validarSolicitacaoBancoHoras({ ...base, turno: "A+B", horas: "24", origemDispensa: "folga" }));
});

test("descrições de turno e formulário expõem as opções e explicam A+B", async () => {
  const formulario = fonteFormulario;
  assert.match(formulario, /12 horas/);
  assert.match(formulario, /24 horas/);
  assert.match(formulario, /A \+ B \(serviço de 24 horas\)/);
  assert.match(formulario, /carga horária personalizada da dispensa/i);
  assert.match(formulario, /origemDispensa === "banco_horas"/);
  assert.match(formulario, /setTurno\("A\+B"\)/);
});

test("turno OUTRO sem descrição é recusado no frontend", () => {
  assert.equal(
    validarSolicitacaoBancoHoras({ ...base, turno: "OUTRO", turnoDescricao: "  ", horas: "10" }),
    "Descreva o outro turno.",
  );
});

test("descrição personalizada do turno continua no payload", () => {
  const formulario = { ...base, turno: "OUTRO", turnoDescricao: "ahf", horas: "10" };
  const payload = montarPayloadSolicitacaoBancoHoras(formulario);
  assert.equal(payload.tipo, "dispensa");
  assert.equal(payload.origem_dispensa, "folga");
  assert.equal(payload.data_servico, "2026-12-06");
  assert.equal(payload.turno, "OUTRO");
  assert.equal(payload.turno_descricao, "ahf");
  assert.equal(payload.justificativa, "teste");
  assert.equal(payload.horas_solicitadas, 10);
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
