import test from "node:test";
import assert from "node:assert/strict";
import { calcularAfastamento, contemMarcadorClinicoExplicito, podeAcessarModuloLicencas, permissaoLicenca, validarAnexoMedico, validarComparecimento, validarDocumentoMedico } from "../src/utils/licencasAtestados.js";

test("detecta marcadores clínicos explícitos sem presumir análise semântica", () => {
  assert.equal(contemMarcadorClinicoExplicito("CID-10: M54.5"), true);
  assert.equal(contemMarcadorClinicoExplicito("Registrar diagnóstico informado"), true);
  assert.equal(contemMarcadorClinicoExplicito("Levar documento original ao NUS."), false);
  assert.equal(contemMarcadorClinicoExplicito("CIDada compareceu"), false);
});

test("calcula dias corridos com início inclusivo, categoria e retorno no dia seguinte", () => {
  assert.deepEqual(calcularAfastamento("2026-12-01", 1), {
    data_inicio: "2026-12-01", dias_prescritos: 1, data_fim: "2026-12-01", retorno_previsto: "2026-12-02", categoria: "ATESTADO",
  });
  assert.equal(calcularAfastamento("2026-12-01", 3).categoria, "ATESTADO");
  assert.deepEqual(calcularAfastamento("2026-12-01", 4), {
    data_inicio: "2026-12-01", dias_prescritos: 4, data_fim: "2026-12-04", retorno_previsto: "2026-12-05", categoria: "LTS",
  });
  assert.throws(() => calcularAfastamento("2026-02-30", 1), /data válida/);
  assert.throws(() => calcularAfastamento("2026-12-01", 0), /1 a 365/);
});

test("valida dados mínimos do documento e permite CID somente como campo opcional", () => {
  const dados = validarDocumentoMedico({ emissao: "2026-11-30", inicio: "2026-12-01", dias: 7, medicoNome: "Dra. Exemplo", crmUf: "12345/CE" });
  assert.equal(dados.categoria, "LTS");
  assert.equal(dados.cid, null);
  assert.equal(dados.crm_uf, "12345/CE");
  assert.equal(validarDocumentoMedico({ emissao: "2026-11-30", inicio: "2026-12-01", dias: 1, medicoNome: "Dra. Exemplo", crmUf: "abC123 / ce" }).crm_uf, "ABC123/CE");
  assert.equal(validarDocumentoMedico({ emissao: "2026-11-30", inicio: "2026-12-01", dias: 1, medicoNome: "Dra. Exemplo", crmUf: "123Ab/CE" }).crm_uf, "123AB/CE");
  assert.throws(() => validarDocumentoMedico({ emissao: "2026-11-30", inicio: "2026-12-01", dias: 7, medicoNome: "Dra.", crmUf: "inválido" }), /CRM\/UF/);
  assert.throws(() => validarDocumentoMedico({ emissao: "2026-11-30", inicio: "2026-12-01", dias: 7, medicoNome: "Dra.", crmUf: "AB#3/CE" }), /CRM\/UF/);
});

test("valida declaração com chegada e saída sem gerar período de afastamento", () => {
  assert.deepEqual(validarComparecimento({ data: "2026-12-08", chegada: "08:15", saida: "09:20" }), {
    data_comparecimento: "2026-12-08", horario_chegada: "08:15", horario_saida: "09:20",
    estabelecimento: null, profissional: null, registro_profissional: null, observacao_administrativa: null,
  });
  assert.equal(validarComparecimento({ data: "2026-12-08", chegada: "08:15" }).horario_saida, null);
  assert.equal(validarComparecimento({ data: "2026-12-08", saida: "09:20" }).horario_chegada, null);
  assert.throws(() => validarComparecimento({ data: "2026-12-08" }), /horário de chegada/);
  assert.throws(() => validarComparecimento({ data: "2026-02-30", chegada: "08:15" }), /data.*válida/);
  assert.throws(() => validarComparecimento({ data: "2026-12-08", chegada: "10:00", saida: "09:59" }), /posterior/);
  assert.throws(() => validarComparecimento({ data: "2026-12-08", chegada: "10:00", saida: "10:00" }), /posterior/);
  assert.throws(() => validarComparecimento({ data: "2026-12-08", chegada: "10:00", observacao: "CID-10 Z00" }), /CID/);
});

test("normaliza horários PostgreSQL com segundos e preserva precisão ao editar um único campo", () => {
  assert.deepEqual(validarComparecimento({
    data: "2026-12-08", chegada: "08:15:00", saida: "09:20:00",
  }), {
    data_comparecimento: "2026-12-08", horario_chegada: "08:15", horario_saida: "09:20",
    estabelecimento: null, profissional: null, registro_profissional: null, observacao_administrativa: null,
  });
  assert.equal(validarComparecimento({
    data: "2026-12-08", chegada: "08:15:01.250000", saida: "09:20:00",
  }).horario_chegada, "08:15:01.25");
  assert.throws(() => validarComparecimento({
    data: "2026-12-08", chegada: "08:15:01.250000", saida: "08:15:01.25",
  }), /posterior/);
});

test("limita anexos por tamanho e exige extensão, MIME e assinatura coerentes", () => {
  assert.equal(validarAnexoMedico({ nome: "atestado.pdf", mime: "application/pdf", tamanho: 5 * 1024 * 1024, assinatura: new TextEncoder().encode("%PDF-1.7") }).extensao, "pdf");
  assert.throws(() => validarAnexoMedico({ nome: "atestado.pdf", mime: "application/pdf", tamanho: 5 * 1024 * 1024 + 1, assinatura: new TextEncoder().encode("%PDF-") }), /5 MB/);
  assert.throws(() => validarAnexoMedico({ nome: "atestado.pdf", mime: "application/pdf", tamanho: 12, assinatura: new TextEncoder().encode("texto") }), /assinatura/);
  assert.throws(() => validarAnexoMedico({ nome: "atestado.exe", mime: "application/pdf", tamanho: 12, assinatura: new TextEncoder().encode("%PDF-") }), /extensão/);
});

test("permissões respeitam modo, titular e separação entre P1, Oficial e escalante", () => {
  const proprio = { id: "pol-1", role: "policial", perfil_base: "policial", modo_acesso: "policial" };
  const outro = { id: "pol-2", role: "policial", modo_acesso: "policial" };
  const adminP1 = { id: "p1-1", role: "p1", modo_acesso: "administrativo" };
  const oficial = { id: "of-1", role: "oficial", modo_acesso: "administrativo" };
  const master = { id: "master-1", role: "master", perfil_base: "master", modo_acesso: "administrativo" };
  const p1ModoPolicial = { id: "p1-1", role: "policial", perfil_base: "p1", modo_acesso: "policial" };
  const p4ModoPolicial = { id: "p4-1", role: "policial", perfil_base: "p4", modo_acesso: "policial" };
  const masterModoPolicial = { id: "master-1", role: "policial", perfil_base: "master", modo_acesso: "policial" };
  const escalante = { id: "esc-1", role: "p1_escalante_servico_ordinario", perfil_base: "p1_escalante_servico_ordinario", modo_acesso: "administrativo" };
  const escalanteNoModoPolicial = { id: "esc-1", role: "policial", perfil_base: "p1_escalante_servico_ordinario", modo_acesso: "policial" };
  const registro = { policial_id: "pol-1" };
  assert.equal(permissaoLicenca(proprio, "ler_proprio", registro), true);
  assert.equal(permissaoLicenca(outro, "ler_proprio", registro), false);
  assert.equal(permissaoLicenca(proprio, "criar_digital"), true);
  assert.equal(permissaoLicenca(adminP1, "receber"), true);
  assert.equal(permissaoLicenca(adminP1, "ler_admin", registro), true);
  assert.equal(permissaoLicenca(adminP1, "anexo_download", registro), true);
  assert.equal(permissaoLicenca(adminP1, "editar_registro", registro), true);
  assert.equal(permissaoLicenca(adminP1, "anexar_laudo", registro), true);
  assert.equal(permissaoLicenca(adminP1, "editar_registro", { policial_id: "p1-1" }), true);
  assert.equal(permissaoLicenca(oficial, "receber"), false);
  assert.equal(permissaoLicenca(oficial, "ler_admin"), true);
  assert.equal(permissaoLicenca(oficial, "anexo_download", registro), true);
  assert.equal(permissaoLicenca(oficial, "editar_registro", registro), false);
  assert.equal(permissaoLicenca(oficial, "anexar_laudo", registro), false);
  assert.equal(permissaoLicenca(master, "ler_admin"), true);
  assert.equal(permissaoLicenca(master, "excluir", registro), true);
  assert.equal(permissaoLicenca(master, "anexo_download", registro), true);
  for (const operacao of ["criar_presencial", "receber", "periodo", "pericia", "anexar", "validar_anexo_proprio"]) {
    assert.equal(permissaoLicenca(master, operacao, registro), true, `Master administrativo: ${operacao}`);
  }
  assert.equal(permissaoLicenca(p1ModoPolicial, "ler_proprio", { policial_id: "p1-1" }), true);
  assert.equal(permissaoLicenca(p1ModoPolicial, "ler_admin", { policial_id: "p1-1" }), false);
  assert.equal(permissaoLicenca(p1ModoPolicial, "editar_registro", { policial_id: "p1-1" }), false);
  assert.equal(permissaoLicenca(p4ModoPolicial, "ler_proprio", { policial_id: "p4-1" }), false);
  assert.equal(permissaoLicenca(masterModoPolicial, "ler_proprio", { policial_id: "master-1" }), true);
  assert.equal(permissaoLicenca(masterModoPolicial, "ler_proprio", registro), false);
  assert.equal(permissaoLicenca(masterModoPolicial, "anexar", { policial_id: "master-1" }), true);
  assert.equal(permissaoLicenca(masterModoPolicial, "anexar_laudo", { policial_id: "master-1" }), true);
  assert.equal(permissaoLicenca(masterModoPolicial, "editar_registro", { policial_id: "master-1" }), false);
  assert.equal(permissaoLicenca(masterModoPolicial, "validar_anexo_proprio", { policial_id: "master-1" }), true);
  assert.equal(permissaoLicenca(masterModoPolicial, "anexar", registro), false);
  assert.equal(permissaoLicenca(masterModoPolicial, "receber", { policial_id: "master-1" }), false);
  assert.equal(permissaoLicenca(masterModoPolicial, "excluir", registro), false);
  assert.equal(permissaoLicenca(adminP1, "excluir", registro), false);
  assert.equal(permissaoLicenca(oficial, "excluir", registro), false);
  assert.equal(permissaoLicenca(masterModoPolicial, "pericia", { policial_id: "master-1" }), false);
  assert.equal(permissaoLicenca(masterModoPolicial, "criar_presencial"), false);
  assert.equal(permissaoLicenca(escalante, "resumo_escala"), true);
  assert.equal(permissaoLicenca(escalante, "ler_admin"), false);
  assert.equal(permissaoLicenca(escalanteNoModoPolicial, "resumo_escala"), false);
  assert.equal(permissaoLicenca(escalanteNoModoPolicial, "ler_proprio", registro), false);
  assert.equal(permissaoLicenca({ id: "m-1", role: "p4", perfil_base: "p4", modo_acesso: "administrativo" }, "ler_admin"), false);
});

test("entrada no módulo acompanha o modo e mantém o P1 escalante no resumo", () => {
  assert.equal(podeAcessarModuloLicencas({ id: "pol-1", role: "policial", modo_acesso: "policial" }), true);
  assert.equal(podeAcessarModuloLicencas({ id: "p1-1", role: "p1", modo_acesso: "administrativo" }), true);
  assert.equal(podeAcessarModuloLicencas({ id: "of-1", role: "oficial", modo_acesso: "administrativo" }), true);
  assert.equal(podeAcessarModuloLicencas({ id: "m-1", role: "master", modo_acesso: "policial" }), true);
  assert.equal(podeAcessarModuloLicencas({ id: "m-1", role: "policial", modo_acesso: "policial" }), true);
  assert.equal(podeAcessarModuloLicencas({ id: "esc-1", role: "p1_escalante_servico_ordinario", modo_acesso: "administrativo" }), true);
  assert.equal(podeAcessarModuloLicencas({ id: "esc-1", role: "p1_escalante_servico_ordinario", modo_acesso: "policial" }), false);
  assert.equal(podeAcessarModuloLicencas({ id: "p4-1", role: "p4", modo_acesso: "administrativo" }), false);
  assert.equal(podeAcessarModuloLicencas({ id: "of-1", role: "oficial", modo_acesso: "policial" }), false);
});
