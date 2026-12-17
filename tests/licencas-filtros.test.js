import test from "node:test";
import assert from "node:assert/strict";
import { filtrarPoliciaisBancoHoras } from "../src/utils/bancoHorasPolicialSearch.js";
import {
  contarFiltrosAtivosLicencas, criarQueryFiltrosLicencas,
  obterAbaLicencas, obterFiltrosAplicadosLicencas, obterFiltrosLicencas,
} from "../src/utils/licencasFiltros.js";

test("autocomplete localiza policiais por nome de guerra, matrícula e numeral sem acentos", () => {
  const policiais = [
    { id: "1", nome_guerra: "Ávila", matricula: "12345", numeral: "078" },
    { id: "2", nome_guerra: "Lima", matricula: "23456", numeral: "113" },
  ];
  assert.deepEqual(filtrarPoliciaisBancoHoras(policiais, "vila").map(({ id }) => id), ["1"]);
  assert.deepEqual(filtrarPoliciaisBancoHoras(policiais, "3456").map(({ id }) => id), ["2"]);
  assert.deepEqual(filtrarPoliciaisBancoHoras(policiais, "078").map(({ id }) => id), ["1"]);
  assert.deepEqual(filtrarPoliciaisBancoHoras(policiais, " "), []);
});

test("restaura filtros e período da URL sem combinar tipo pontual com filtros incompatíveis", () => {
  const params = new URLSearchParams("?aba=concluidos&estado=CONCLUIDO&tipo_documental=LICENCA_ATESTADO&categoria=LTS&situacao_temporal=EM_ANDAMENTO&periodo_inicio=2026-12-01&periodo_fim=2026-12-31&policial_id=p1");
  assert.equal(obterAbaLicencas(params), "concluidos");
  assert.deepEqual(obterFiltrosLicencas(params), {
    busca: "", policial_id: "p1", categoria: "LTS", tipo_documental: "LICENCA_ATESTADO",
    estado: "CONCLUIDO", situacao_temporal: "EM_ANDAMENTO",
    periodo_inicio: "2026-12-01", periodo_fim: "2026-12-31",
  });
  assert.deepEqual(obterFiltrosAplicadosLicencas(params), {
    indicador: "", policial_id: "p1", categoria: "LTS", tipo_documental: "LICENCA_ATESTADO",
    estado: "CONCLUIDO", situacao_temporal: "EM_ANDAMENTO",
    periodo_inicio: "2026-12-01", periodo_fim: "2026-12-31",
  });

  const declaracao = new URLSearchParams("?tipo_documental=DECLARACAO_COMPARECIMENTO&categoria=ATESTADO&situacao_temporal=EM_ANDAMENTO&periodo_inicio=2026-12-01");
  assert.equal(obterFiltrosLicencas(declaracao).categoria, "");
  assert.equal(obterFiltrosLicencas(declaracao).situacao_temporal, "");
  assert.equal(obterFiltrosAplicadosLicencas(declaracao).periodo_inicio, "2026-12-01");
});

test("serializa filtros combinados conforme a consulta existente e conta abas/filtros ativos", () => {
  const filtros = {
    indicador: "AGUARDANDO_PERICIA", policial_id: "p1", categoria: "LTS",
    tipo_documental: "LICENCA_ATESTADO", estado: "EM_ACOMPANHAMENTO",
    situacao_temporal: "EM_ANDAMENTO", periodo_inicio: "2026-12-01", periodo_fim: "2026-12-31",
  };
  const query = criarQueryFiltrosLicencas(filtros, "acompanhamento");
  for (const [campo, valor] of Object.entries(filtros)) assert.equal(query.get(campo), valor);
  assert.equal(query.get("aba"), "acompanhamento");
  assert.equal(query.has("pendente"), false);
  assert.equal(contarFiltrosAtivosLicencas(filtros, "acompanhamento"), 8);

  const pendentes = criarQueryFiltrosLicencas({ ...filtros, estado: "" }, "pendentes");
  assert.equal(pendentes.get("aba"), "pendentes");
  assert.equal(pendentes.get("pendente"), "sim");
  assert.equal(contarFiltrosAtivosLicencas({ ...filtros, estado: "" }, "pendentes"), 8);
  assert.equal(contarFiltrosAtivosLicencas({ indicador: "", policial_id: "", categoria: "", tipo_documental: "", estado: "", situacao_temporal: "", periodo_inicio: "", periodo_fim: "" }, "todos"), 0);
});
