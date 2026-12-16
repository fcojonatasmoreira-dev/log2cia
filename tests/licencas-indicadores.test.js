import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  calcularIndicadoresLicencas,
  FILTROS_INDICADORES_LICENCAS,
  registrosDoIndicadorLicencas,
} from "../src/utils/licencasIndicadores.js";

const HOJE = "2026-12-02";
const registros = [
  { id: "aguardando", categoria: "LTS", estado: "EM_ACOMPANHAMENTO", data_inicio: "2026-12-01", data_fim: "2026-12-03", retorno_previsto: "2026-12-04" },
  { id: "agendada", categoria: "LTS", estado: "EM_ACOMPANHAMENTO", data_inicio: "2026-12-01", data_fim: "2026-12-04", retorno_previsto: "2026-12-05" },
  { id: "falta", categoria: "LTS", estado: "EM_ACOMPANHAMENTO", data_inicio: "2026-12-01", data_fim: "2026-12-05", retorno_previsto: "2026-12-06" },
  { id: "reagendada", categoria: "LTS", estado: "EM_ACOMPANHAMENTO", data_inicio: "2026-12-01", data_fim: "2026-12-06", retorno_previsto: "2026-12-07" },
  { id: "limite", categoria: "ATESTADO", estado: "EM_ACOMPANHAMENTO", data_inicio: "2026-12-01", data_fim: "2026-12-08", retorno_previsto: "2026-12-09" },
  { id: "fora-limite", categoria: "LTS", estado: "EM_ACOMPANHAMENTO", data_inicio: "2026-12-01", data_fim: "2026-12-09", retorno_previsto: "2026-12-10" },
  { id: "concluido", categoria: "LTS", estado: "CONCLUIDO", data_inicio: "2026-11-01", data_fim: "2026-12-02", retorno_previsto: "2026-12-03" },
];
const pericias = [
  { id: "p-agendada-1", registro_id: "agendada", estado: "AGENDADA", data_hora: "2026-12-03T10:00:00Z" },
  { id: "p-agendada-2", registro_id: "agendada", estado: "AGENDADA", data_hora: "2026-12-03T11:00:00Z" },
  { id: "p-falta", registro_id: "falta", estado: "FALTA" },
  { id: "p-falta-reagendada", registro_id: "reagendada", estado: "FALTA" },
  { id: "p-reagendada", registro_id: "reagendada", estado: "AGENDADA", substitui_pericia_id: "p-falta-reagendada", data_hora: "2026-12-04T10:00:00Z" },
  { id: "p-realizada", registro_id: "concluido", estado: "REALIZADA" },
];

test("cada recorte de indicador corresponde exatamente às regras usadas para suas contagens", () => {
  const resumo = calcularIndicadoresLicencas(registros, pericias, { hoje: HOJE, proprio: true, agora: "2026-12-02T12:00:00Z" });
  assert.equal(resumo.declaracoesComparecimento, 0);
  const casos = [
    [FILTROS_INDICADORES_LICENCAS.aguardandoPericia, ["aguardando", "falta", "fora-limite"], resumo.aguardandoPericia],
    [FILTROS_INDICADORES_LICENCAS.periciasAgendadas, ["agendada", "reagendada"], resumo.periciasAgendadas],
    [FILTROS_INDICADORES_LICENCAS.faltasPendentes, ["falta"], resumo.faltasPendentesReagendamento],
    [FILTROS_INDICADORES_LICENCAS.retornosProximos, ["aguardando", "agendada", "falta", "reagendada", "limite"], resumo.retornosProximos],
  ];
  for (const [indicador, esperado, contador] of casos) {
    const ids = registrosDoIndicadorLicencas(registros, pericias, indicador, HOJE).map((item) => item.id);
    assert.deepEqual(ids, esperado, indicador);
    assert.equal(ids.length, contador, `contagem e listagem divergiram: ${indicador}`);
  }
  assert.equal(resumo.proximaPericia.registro_id, "agendada");
  assert.equal(Object.keys(resumo).some((campo) => /cid|medico|crm|anexo/i.test(campo)), false);
});

test("entrega física pendente conta o status exato sem restringir estado, origem ou período", () => {
  const exemplos = [
    { id: "digital-em-acompanhamento", categoria: "LTS", origem: "DIGITAL_POLICIAL", estado: "EM_ACOMPANHAMENTO", data_inicio: "2026-11-01", retorno_previsto: "2026-11-10", entrega_fisica_status: "PENDENTE" },
    { id: "presencial-concluido", categoria: "ATESTADO", origem: "PRESENCIAL_P1", estado: "CONCLUIDO", data_inicio: "2025-01-01", retorno_previsto: "2025-01-02", entrega_fisica_status: "PENDENTE" },
    { id: "comparecimento-pendente", tipo_documental: "DECLARACAO_COMPARECIMENTO", estado: "EM_ACOMPANHAMENTO", data_comparecimento: "2026-12-01", entrega_fisica_status: "PENDENTE" },
    { id: "recebido", categoria: "ATESTADO", origem: "DIGITAL_POLICIAL", estado: "EM_ACOMPANHAMENTO", entrega_fisica_status: "RECEBIDA" },
  ];
  assert.equal(calcularIndicadoresLicencas(exemplos, [], { hoje: HOJE }).aguardandoEntrega, 3);
  assert.equal(calcularIndicadoresLicencas(exemplos, [], { hoje: HOJE }).declaracoesComparecimento, 1);
  assert.deepEqual(exemplos.filter((item) => item.entrega_fisica_status === "PENDENTE").map((item) => item.id), ["digital-em-acompanhamento", "presencial-concluido", "comparecimento-pendente"]);

  const api = readFileSync(new URL("../server/api/licencas/index.js", import.meta.url), "utf8");
  const dashboardApi = readFileSync(new URL("../server/api/dashboard.js", import.meta.url), "utf8");
  const service = readFileSync(new URL("../src/services/licencasService.js", import.meta.url), "utf8");
  assert.match(api, /query\.eq\("entrega_fisica_status", "PENDENTE"\)/);
  assert.match(api, /contar\("licencas_registros", \(query\) => query\.eq\("entrega_fisica_status", "PENDENTE"\)\)/);
  assert.match(dashboardApi, /entrega_fisica_status/);
  assert.match(service, /if \(pendente\) query\.set\("pendente", "sim"\)/);
});

test("a tela preserva o recorte do indicador em filtros, detalhes e retorno à listagem", () => {
  const tela = readFileSync(new URL("../src/pages/LicencasAtestados.jsx", import.meta.url), "utf8");
  const servico = readFileSync(new URL("../src/services/licencasService.js", import.meta.url), "utf8");
  const dashboard = readFileSync(new URL("../src/utils/dashboardLicencas.js", import.meta.url), "utf8");
  assert.match(tela, /params\.get\("indicador"\)/);
  assert.match(tela, /parametrosListagem\(filtrosAplicados, aba\)/);
  assert.match(tela, /onClick=\{\(\) => abrirDetalhe\(registro\.id\)\}/);
  assert.match(servico, /if \(indicador\) query\.set\("indicador", indicador\)/);
  for (const campo of ["aguardandoPericia", "periciasAgendadas", "faltasPendentes", "retornosProximos"]) {
    assert.ok(dashboard.includes(`FILTROS_INDICADORES_LICENCAS.${campo}`), campo);
  }
  assert.equal(Object.values(FILTROS_INDICADORES_LICENCAS).length, 4);
});
