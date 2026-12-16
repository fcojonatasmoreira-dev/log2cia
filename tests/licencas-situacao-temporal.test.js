import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  dataAtualAmericaFortaleza,
  situacaoTemporalAfastamento,
  SITUACOES_TEMPORAIS_AFASTAMENTO as SITUACAO,
  validarComparecimento,
} from "../src/utils/licencasAtestados.js";
import { calcularIndicadoresLicencas } from "../src/utils/licencasIndicadores.js";

const afastamento = (overrides = {}) => ({
  tipo_documental: "LICENCA_ATESTADO",
  estado: "EM_ACOMPANHAMENTO",
  data_inicio: "2026-12-04",
  data_fim: "2026-12-05",
  retorno_previsto: "2026-12-06",
  entrega_fisica_status: "PENDENTE",
  ...overrides,
});

test("situação temporal distingue período futuro, primeiro dia, dia intermediário, último dia e dia seguinte", () => {
  const doisDias = afastamento({ data_fim: "2026-12-05" });
  assert.equal(situacaoTemporalAfastamento(doisDias, "2026-12-03"), SITUACAO.aindaNaoIniciado);
  assert.equal(situacaoTemporalAfastamento(doisDias, "2026-12-04"), SITUACAO.emAndamento);
  const quatroDias = afastamento({ data_fim: "2026-12-07" });
  assert.equal(situacaoTemporalAfastamento(quatroDias, "2026-12-05"), SITUACAO.emAndamento);
  assert.equal(situacaoTemporalAfastamento(doisDias, "2026-12-05"), SITUACAO.emAndamento);
  assert.equal(situacaoTemporalAfastamento(doisDias, "2026-12-06"), SITUACAO.periodoEncerrado);
});

test("cadastro após o último dia continua temporalmente encerrado sem alterar o status administrativo", () => {
  const registro = afastamento({ criado_em: "2026-12-08T12:00:00Z" });
  assert.equal(situacaoTemporalAfastamento(registro, "2026-12-08"), SITUACAO.periodoEncerrado);
  assert.equal(registro.estado, "EM_ACOMPANHAMENTO");
});

test("período efetivo mais recente governa a situação temporal sem alterar o fim do atestado original", () => {
  const registro = afastamento({ data_fim_efetiva: "2026-12-10" });
  assert.equal(situacaoTemporalAfastamento(registro, "2026-12-08"), SITUACAO.emAndamento);
  assert.equal(registro.data_fim, "2026-12-05");
  assert.equal(registro.data_fim_efetiva, "2026-12-10");
});

test("data atual usa America/Fortaleza inclusive na virada de dia UTC", () => {
  assert.equal(dataAtualAmericaFortaleza("2026-12-09T02:59:59.999Z"), "2026-12-08");
  assert.equal(dataAtualAmericaFortaleza("2026-12-09T03:00:00.000Z"), "2026-12-09");
  const comecaHojeNaVirada = afastamento({ data_inicio: "2026-12-09", data_fim: "2026-12-09" });
  assert.equal(situacaoTemporalAfastamento(comecaHojeNaVirada, dataAtualAmericaFortaleza("2026-12-09T02:59:59.999Z")), SITUACAO.aindaNaoIniciado);
  assert.equal(situacaoTemporalAfastamento(comecaHojeNaVirada, dataAtualAmericaFortaleza("2026-12-09T03:00:00.000Z")), SITUACAO.emAndamento);
});

test("entrega física é independente da situação temporal", () => {
  const encerradoPendente = afastamento({ entrega_fisica_status: "PENDENTE" });
  const andamentoConfirmado = afastamento({ data_fim: "2026-12-09", entrega_fisica_status: "RECEBIDA" });
  assert.equal(situacaoTemporalAfastamento(encerradoPendente, "2026-12-06"), SITUACAO.periodoEncerrado);
  assert.equal(encerradoPendente.entrega_fisica_status, "PENDENTE");
  assert.equal(situacaoTemporalAfastamento(andamentoConfirmado, "2026-12-08"), SITUACAO.emAndamento);
  assert.equal(andamentoConfirmado.entrega_fisica_status, "RECEBIDA");
});

test("declaração de comparecimento sem horário, com um horário ou com dois não cria afastamento integral", () => {
  const base = { data: "2026-12-08", estabelecimento: "Unidade", profissional: "Profissional" };
  const soChegada = validarComparecimento({ ...base, chegada: "08:10" });
  const soSaida = validarComparecimento({ ...base, saida: "09:20" });
  const doisHorarios = validarComparecimento({ ...base, chegada: "08:10", saida: "09:20" });
  for (const dados of [soChegada, soSaida, doisHorarios]) {
    assert.equal(dados.data_inicio, undefined);
    assert.equal(dados.dias_prescritos, undefined);
    assert.equal(situacaoTemporalAfastamento({ tipo_documental: "DECLARACAO_COMPARECIMENTO", ...dados }, "2026-12-08"), SITUACAO.semAfastamento);
  }
  assert.throws(() => validarComparecimento(base), /horário de chegada, de saída ou ambos/);
});

test("indicadores excluem do afastamento ativo o período encerrado, mantendo entrega física independente", () => {
  const registros = [
    afastamento({ id: "terminado", data_fim: "2026-12-05", entrega_fisica_status: "PENDENTE" }),
    afastamento({ id: "andamento", data_fim: "2026-12-09", entrega_fisica_status: "RECEBIDA" }),
    { id: "comparecimento", tipo_documental: "DECLARACAO_COMPARECIMENTO", data_comparecimento: "2026-12-08", estado: "EM_ACOMPANHAMENTO", entrega_fisica_status: "PENDENTE" },
  ];
  const indicadores = calcularIndicadoresLicencas(registros, [], { hoje: "2026-12-08" });
  assert.equal(indicadores.afastamentosAtivos, 1);
  assert.equal(indicadores.aguardandoEntrega, 2);
  assert.equal(indicadores.declaracoesComparecimento, 1);
});

test("listas e detalhe mantêm tombstones ocultos e separam estado administrativo, período e entrega", () => {
  const api = readFileSync(new URL("../server/api/licencas/index.js", import.meta.url), "utf8");
  const tela = readFileSync(new URL("../src/pages/LicencasAtestados.jsx", import.meta.url), "utf8");
  assert.match(api, /function aplicarFiltrosLista[\s\S]*consulta = consulta\.is\("excluido_em", null\)/);
  assert.match(api, /CAMPOS_REGISTRO\)\.eq\("id", id\)\.is\("excluido_em", null\)/);
  assert.match(tela, /Administrativo · \{nomeEstadoAdministrativo\(registro\.estado\)\}/);
  assert.match(tela, /Afastamento · \$\{nomeSituacaoTemporal\(registro\)\}/);
  assert.match(tela, /Entrega física · \{entrega\}/);
});
