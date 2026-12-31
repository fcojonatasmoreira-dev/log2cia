import test from "node:test";
import assert from "node:assert/strict";
import handler, { classificarErroConfirmacao } from "../server/api/permutas/index.js";
import { criarSessao, lerSessao, trocarModoSessao } from "../server/api/auth/_session.js";
import { dataHojeFortaleza, dispensaConflitaServico, dispensaSobrepoePeriodo, filtrarDispensasEscala, periodoDispensasEscala } from "../src/utils/bancoHorasDispensasEscala.js";

const ATOR_ID = "11111111-1111-4111-8111-111111111111";
const OUTRO_ID = "22222222-2222-4222-8222-222222222222";
const TERCEIRO_ID = "44444444-4444-4444-8444-444444444444";
const QUARTO_ID = "66666666-6666-4666-8666-666666666666";
const PERMUTA_ID = "33333333-3333-4333-8333-333333333333";

function resposta() {
  const headers = {};
  return {
    headers,
    statusCode: 200,
    status(codigo) { this.statusCode = codigo; return this; },
    setHeader(nome, valor) { headers[nome.toLowerCase()] = valor; return this; },
    json(body) { this.body = body; return this; },
  };
}

async function executar({ role, modo = null, body, actorId = ATOR_ID, statusAtor = "EM ATIVIDADE", permutaInfo = {}, destinatarioInfo, policiaisPorIdTeste = [], sessaoValida = true, contaSuspensa = false, erroRpc, capturarLogs = false, dispensaAplicacao, aplicacaoFolga = null, reservaFolga = null, unidadeFolga = null, movimentacoesFolgaTeste = [], aplicacaoJaConfirmada = false, policialSolicitacaoNaUnidade = true }) {
  const anterior = {
    fetch: globalThis.fetch,
    consoleWarn: console.warn,
    sessionSecret: process.env.SESSION_SECRET,
    supabaseUrl: process.env.SUPABASE_URL,
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  const chamadas = [];
  const logs = [];
  if (capturarLogs) console.warn = (...argumentos) => logs.push(argumentos);
  process.env.SESSION_SECRET = "segredo-de-teste-com-comprimento-superior-a-32-caracteres";
  process.env.SUPABASE_URL = "https://supabase.mock.invalid";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test-only";
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    const metodo = (init.method || "GET").toUpperCase();
    chamadas.push({ path: url.pathname, metodo, body: init.body ? JSON.parse(init.body) : null, query: Object.fromEntries(url.searchParams) });
    if (url.pathname === "/rest/v1/policiais") {
      const policialPorId = policiaisPorIdTeste.find((item) => url.searchParams.get("id") === `eq.${item.id}`);
      if (policialPorId) return Response.json(policialPorId);
      if (url.searchParams.get("select") === "id,status,posto_graduacao") {
        return Response.json(destinatarioInfo || { id: OUTRO_ID, status: "EM ATIVIDADE", posto_graduacao: "Soldado" });
      }
      if (url.searchParams.get("select") === "id" && url.searchParams.has("unidade")) {
        return Response.json(policialSolicitacaoNaUnidade ? { id: dispensaAplicacao?.policial_id || ATOR_ID } : null);
      }
      return Response.json({ id: actorId, auth_version: 0, role, status: statusAtor, unidade: "15ª CIPM", conta_suspensa: contaSuspensa, credencial_provisionada: true, primeiro_acesso: false });
    }
    if (url.pathname === "/rest/v1/banco_horas_solicitacoes") {
      if (metodo === "PATCH") return aplicacaoJaConfirmada ? Response.json(null) : Response.json({
        id: dispensaAplicacao?.id || "80000000-0000-4000-8000-000000000001",
        status: dispensaAplicacao?.status || "deferida",
        analisada_por: dispensaAplicacao?.analisada_por || QUARTO_ID,
        analisada_em: dispensaAplicacao?.analisada_em || "2026-11-20T12:00:00Z",
        aplicacao_escala_status: "APLICADA_NA_ESCALA",
        aplicacao_escala_por: actorId,
        aplicacao_escala_em: JSON.parse(init.body).aplicacao_escala_em,
      });
      return Response.json(dispensaAplicacao || {
        id: "80000000-0000-4000-8000-000000000001", policial_id: ATOR_ID,
        tipo: "dispensa", status: "deferida", analisada_por: QUARTO_ID,
        analisada_em: "2026-11-20T12:00:00Z", aplicacao_escala_status: "PENDENTE_NA_ESCALA",
      });
    }
    if (url.pathname === "/rest/v1/banco_horas_folgas_reservas") return Response.json(reservaFolga || null);
    if (url.pathname === "/rest/v1/banco_horas_folgas_unidades") {
      if (url.searchParams.has("policial_id") && url.searchParams.get("policial_id") !== `eq.${unidadeFolga?.policial_id}`) return Response.json(null);
      return Response.json(unidadeFolga || null);
    }
    if (url.pathname === "/rest/v1/banco_horas_movimentacoes") return Response.json(movimentacoesFolgaTeste);
    if (url.pathname === "/rest/v1/permutas_servico") {
      return Response.json({ id: PERMUTA_ID, tipo: "SUBSTITUICAO_SIMPLES", solicitante_id: OUTRO_ID, destinatario_id: ATOR_ID, status: "AGUARDANDO_CONFIRMACAO", ...permutaInfo });
    }
    if (url.pathname.startsWith("/rest/v1/rpc/")) {
      if (url.pathname.endsWith("aplicar_dispensa_folga_escala_banco_horas_v1")) return Response.json(aplicacaoFolga || {
        id: dispensaAplicacao?.id, status: "deferida", analisada_por: QUARTO_ID,
        analisada_em: "2026-11-20T12:00:00Z", aplicacao_escala_status: "APLICADA_NA_ESCALA",
        aplicacao_escala_por: actorId, aplicacao_escala_em: "2026-11-22T13:00:00Z",
      });
      if (url.pathname.endsWith("permutas_servico_criar_v1")) return Response.json(PERMUTA_ID);
      if (url.pathname.endsWith("permutas_fluxo_configurar_v1")) return Response.json(JSON.parse(init.body).p_fluxo);
      if (url.pathname.endsWith("permutas_fluxo_encaminhar_v1") && erroRpc) return Response.json(erroRpc, { status: 409 });
      if (url.pathname.endsWith("permutas_fluxo_aplicar_direto_v1") && erroRpc) return Response.json(erroRpc, { status: 409 });
      if (url.pathname.endsWith("permutas_fluxo_encaminhar_v1")) return Response.json("AGUARDANDO_ANALISE");
      if (url.pathname.endsWith("permutas_fluxo_aplicar_direto_v1")) return Response.json("DEFERIDA");
      if (url.pathname.endsWith("permutas_servico_escala_atualizar_v1")) return Response.json("APLICADA_NA_ESCALA");
      if (url.pathname.endsWith("permutas_servico_escala_retificar_v1")) return Response.json({ data_servico: "2026-12-30", turno: "B", horario_inicio: "20:00:00", horario_fim: "06:00:00" });
      if (url.pathname.endsWith("permutas_servico_confirmar_v1") && erroRpc) return Response.json(erroRpc, { status: 409 });
      const status = url.pathname.endsWith("decidir_v2")
        ? (JSON.parse(init.body).p_deferir ? "DEFERIDA" : "INDEFERIDA")
        : url.pathname.endsWith("editar_v1") ? "AGUARDANDO_CONFIRMACAO"
        : url.pathname.endsWith("confirmar_v1") ? "AGUARDANDO_ANALISE" : "CANCELADA";
      return Response.json(status);
    }
    return Response.json({ message: `Requisição inesperada: ${url.pathname}` }, { status: 404 });
  };
  const tokenBase = criarSessao({ id: actorId, role, auth_version: 0 });
  const token = modo ? trocarModoSessao(lerSessao({ headers: { cookie: `log2cia_session=${tokenBase}` } }), modo) : tokenBase;
  const req = {
    method: "POST", query: {}, body,
      headers: { cookie: sessaoValida ? `log2cia_session=${token}` : "log2cia_session=invalida" },
  };
  const res = resposta();
  try {
    await handler(req, res);
    return { status: res.statusCode, body: res.body, headers: res.headers, chamadas, logs };
  } finally {
    globalThis.fetch = anterior.fetch;
    console.warn = anterior.consoleWarn;
    for (const [nome, valor] of [
      ["SESSION_SECRET", anterior.sessionSecret],
      ["SUPABASE_URL", anterior.supabaseUrl],
      ["SUPABASE_SERVICE_ROLE_KEY", anterior.serviceRoleKey],
    ]) {
      if (valor === undefined) delete process.env[nome];
      else process.env[nome] = valor;
    }
  }
}

test("classifica apenas as condições conhecidas da RPC de confirmação", () => {
  assert.deepEqual(classificarErroConfirmacao({ code: "23505", message: "Este policial já confirmou a permuta." }), {
    sqlstate: "23505", condicao: "CONFIRMACAO_DUPLICADA",
  });
  assert.deepEqual(classificarErroConfirmacao({ code: "40001", message: "A permuta não está aguardando confirmação." }), {
    sqlstate: "40001", condicao: "ESTADO_INCOMPATIVEL",
  });
  assert.deepEqual(classificarErroConfirmacao({ code: "23505", message: "Há conflito de horário com outra permuta ativa." }), {
    sqlstate: "23505", condicao: "CONFLITO_SERVICO_RECIPROCO",
  });
  assert.deepEqual(classificarErroConfirmacao({ code: "23505", message: "duplicate key value violates a unique constraint" }), {
    sqlstate: "23505", condicao: "OUTRA_VIOLACAO_UNICIDADE",
  });
  assert.deepEqual(classificarErroConfirmacao({ code: "40001", message: "serialization failure" }), {
    sqlstate: "40001", condicao: "OUTRA_CONDICAO_CONCORRENCIA",
  });
});

test("log de 409 da confirmação contém somente SQLSTATE e categoria allowlisted", async () => {
  const uuidSensivel = "33333333-3333-4333-8333-333333333333";
  const mensagemSensivel = `falha envolvendo matrícula 123456, SD Rocha e ${uuidSensivel}`;
  const resultado = await executar({
    role: "policial",
    body: { acao: "confirmar", permuta_id: uuidSensivel, policial_id: "não confiável" },
    erroRpc: { code: "23505", message: mensagemSensivel, details: `registro pessoal ${uuidSensivel}`, hint: "não registrar" },
    capturarLogs: true,
  });
  assert.equal(resultado.status, 409);
  assert.deepEqual(resultado.logs, [["Falha de confirmação de permuta", {
    sqlstate: "23505", condicao: "OUTRA_VIOLACAO_UNICIDADE",
  }]]);
  const textoLog = JSON.stringify(resultado.logs);
  assert.equal(textoLog.includes(uuidSensivel), false);
  assert.equal(textoLog.includes("123456"), false);
  assert.equal(textoLog.includes("Rocha"), false);
  assert.equal(textoLog.includes(mensagemSensivel), false);
});

test("ações pessoais e administrativas de Permutas obedecem ao modo assinado", async () => {
  const motivo = "Necessidade de serviço";
  const servico = { data: "2026-12-01", turno: "A", horario_inicio: "08:00", horario_fim: "16:00", descricao: "Patrulhamento" };
  const corpoCriar = { acao: "criar", tipo: "SUBSTITUICAO_SIMPLES", destinatario_id: OUTRO_ID, motivo, servico };

  const adminCriar = await executar({ role: "master", body: corpoCriar });
  assert.equal(adminCriar.status, 403);
  assert.equal(adminCriar.chamadas.some((item) => item.path.endsWith("permutas_servico_criar_v1")), false);

  const policialCriar = await executar({ role: "master", modo: "policial", body: corpoCriar });
  assert.equal(policialCriar.status, 201);
  assert.ok(policialCriar.chamadas.some((item) => item.path.endsWith("permutas_servico_criar_v1")));

  const policialDecidir = await executar({ role: "master", modo: "policial", body: {
    acao: "decidir", permuta_id: PERMUTA_ID, deferir: true, servicos_conferidos: true,
  } });
  assert.equal(policialDecidir.status, 403);
  assert.equal(policialDecidir.chamadas.some((item) => item.path.endsWith("permutas_servico_decidir_v2")), false);
});

test("somente Master no modo Administrativo pode alterar Fluxo de Permutas", async () => {
  const proibido = await executar({ role: "p1", body: { acao: "configurar_fluxo", fluxo: 2 } });
  assert.equal(proibido.status, 403);
  assert.equal(proibido.chamadas.some((item) => item.path.endsWith("permutas_fluxo_configurar_v1")), false);

  const modoPolicial = await executar({ role: "master", modo: "policial", body: { acao: "configurar_fluxo", fluxo: 2 } });
  assert.equal(modoPolicial.status, 403);
  assert.equal(modoPolicial.chamadas.some((item) => item.path.endsWith("permutas_fluxo_configurar_v1")), false);

  const master = await executar({ role: "master", body: { acao: "configurar_fluxo", fluxo: 2 } });
  assert.equal(master.status, 200);
  assert.equal(master.body.fluxo, 2);
  const rpc = master.chamadas.find((item) => item.path.endsWith("permutas_fluxo_configurar_v1"));
  assert.deepEqual(rpc.body, { p_fluxo: 2, p_ator_id: ATOR_ID });

  const invalido = await executar({ role: "master", body: { acao: "configurar_fluxo", fluxo: 3 } });
  assert.equal(invalido.status, 400);
  assert.equal(invalido.chamadas.some((item) => item.path.endsWith("permutas_fluxo_configurar_v1")), false);
});

test("policial transferido não pode criar nem editar novas solicitações de permuta", async () => {
  for (const body of [
    { acao: "criar" },
    { acao: "editar" },
  ]) {
    const resultado = await executar({ role: "policial", modo: "policial", statusAtor: "TRANSFERIDO", body });
    assert.equal(resultado.status, 409);
    assert.match(resultado.body.error, /em atividade/i);
    assert.equal(resultado.chamadas.some((item) => item.path.endsWith("permutas_servico_criar_v1") || item.path.endsWith("permutas_servico_editar_v1")), false);
  }
});

test("Fluxo 2 permite encaminhar ou aplicar somente aos P1, P1 escalante e Master administrativos", async () => {
  for (const role of ["p1", "p1_escalante_servico_ordinario", "master"]) {
    for (const [acao, rpc, status] of [
      ["encaminhar_ao_oficial", "permutas_fluxo_encaminhar_v1", "AGUARDANDO_ANALISE"],
      ["aplicar_fluxo_direto", "permutas_fluxo_aplicar_direto_v1", "DEFERIDA"],
    ]) {
      const resultado = await executar({ role, body: { acao, permuta_id: PERMUTA_ID, ator_id: QUARTO_ID } });
      assert.equal(resultado.status, 200);
      assert.equal(resultado.body.status, status);
      const chamada = resultado.chamadas.find((item) => item.path.endsWith(rpc));
      assert.deepEqual(chamada.body, { p_permuta_id: PERMUTA_ID, p_ator_id: ATOR_ID });
    }
  }
  for (const { role, modo } of [
    { role: "policial", modo: "policial" }, { role: "oficial" },
    { role: "p1", modo: "policial" }, { role: "p4" },
  ]) {
    const resultado = await executar({ role, modo, body: { acao: "aplicar_fluxo_direto", permuta_id: PERMUTA_ID } });
    assert.equal(resultado.status, 403);
    assert.equal(resultado.chamadas.some((item) => item.path.endsWith("permutas_fluxo_aplicar_direto_v1")), false);
  }
  const corrida = await executar({ role: "p1", body: { acao: "aplicar_fluxo_direto", permuta_id: PERMUTA_ID }, erroRpc: { code: "40001", message: "A permuta não está aguardando aplicação direta pelo Escalante." } });
  assert.equal(corrida.status, 409);
  assert.match(corrida.body.error, /mudou ou já foi processada/);
});

async function executarListagem({ role = "oficial", query = {}, calendarioGrande = false, actorId = ATOR_ID, controleEscalaFixture = false, unidadePerfil = "15ª CIPM", reservasFolgaTeste = [], unidadesFolgaTeste = [], movimentacoesFolgaTeste = [] } = {}) {
  const anterior = {
    fetch: globalThis.fetch,
    sessionSecret: process.env.SESSION_SECRET,
    supabaseUrl: process.env.SUPABASE_URL,
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  const chamadas = [];
  const faixas = [];
  let paginasManifestacoesPeriodo = 0;
  const idsGrandes = calendarioGrande
    ? Array.from({ length: 1001 }, (_, indice) => `60000000-0000-4000-8000-${String(indice + 1).padStart(12, "0")}`)
    : [];
  const manifestsGrandes = idsGrandes.map((permutaId, indice) => ({
    id: `manifestacao-${indice}`, permuta_id: permutaId, policial_id: ATOR_ID, substituto_id: OUTRO_ID,
    data_servico: "2026-11-25", turno: "A", horario_inicio: "08:00", horario_fim: "16:00", descricao: "Serviço",
  }));
  const permutasGrandes = idsGrandes.map((id) => ({
    id, tipo: "SUBSTITUICAO_SIMPLES", solicitante_id: ATOR_ID, destinatario_id: OUTRO_ID,
    status: "DEFERIDA", criada_em: "2026-11-20T10:00:00Z",
  }));
  process.env.SESSION_SECRET = "segredo-de-teste-com-comprimento-superior-a-32-caracteres";
  process.env.SUPABASE_URL = "https://supabase.mock.invalid";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test-only";
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    chamadas.push(url);
    const range = init.headers?.get?.("Range") || init.headers?.Range
      || Object.entries(init.headers || {}).find(([nome]) => nome.toLowerCase() === "range")?.[1]
      || input.headers?.get?.("Range") || "";
    if (range) faixas.push({ path: url.pathname, range });
    if (calendarioGrande) {
      if (url.pathname === "/rest/v1/policiais" && url.searchParams.get("select") === "*") {
        return Response.json({ id: actorId, auth_version: 0, role, unidade: unidadePerfil, credencial_provisionada: true, primeiro_acesso: false });
      }
      if (url.pathname === "/rest/v1/permutas_servico_manifestacoes" && url.searchParams.get("select") === "permuta_id") {
        const inicio = paginasManifestacoesPeriodo++ * 1000;
        return Response.json(idsGrandes.slice(inicio, inicio + 1000).map((permuta_id) => ({ permuta_id })));
      }
      if (url.pathname === "/rest/v1/permutas_servico" && url.searchParams.has("id")) {
        const ids = (url.searchParams.get("id").match(/in\.\((.*)\)/)?.[1] || "").split(",").filter(Boolean);
        return Response.json(permutasGrandes.filter((permuta) => ids.includes(permuta.id)));
      }
      if (url.pathname === "/rest/v1/permutas_servico_manifestacoes") {
        const ids = (url.searchParams.get("permuta_id").match(/in\.\((.*)\)/)?.[1] || "").split(",").filter(Boolean);
        return Response.json(manifestsGrandes.filter((item) => ids.includes(item.permuta_id)));
      }
      if (["/rest/v1/permutas_servico_confirmacoes", "/rest/v1/permutas_servico_historico"].includes(url.pathname)) return Response.json([]);
      if (["/rest/v1/permutas_servico_escala", "/rest/v1/permutas_servico_escala_historico", "/rest/v1/permutas_servico_escala_retificacoes"].includes(url.pathname)) return Response.json([]);
      if (url.pathname === "/rest/v1/policiais") return Response.json([]);
      return Response.json({ message: `Requisição inesperada: ${url.pathname}` }, { status: 404 });
    }
    if (url.pathname === "/rest/v1/policiais" && url.searchParams.get("select") === "*") {
      return Response.json({ id: actorId, auth_version: 0, role, unidade: unidadePerfil, credencial_provisionada: true, primeiro_acesso: false });
    }
    if (controleEscalaFixture) {
      const permutaSimplesId = "55555555-5555-4555-8555-555555555555";
      const escalas = [
        { id: "70000000-0000-4000-8000-000000000001", permuta_id: PERMUTA_ID, manifestacao_id: "manifestacao-1", situacao: "PENDENTE_NA_ESCALA", atualizada_em: "2026-11-21T13:00:00Z", responsavel_id: null },
        { id: "70000000-0000-4000-8000-000000000002", permuta_id: PERMUTA_ID, manifestacao_id: "manifestacao-2", situacao: "APLICADA_NA_ESCALA", atualizada_em: "2026-11-22T13:00:00Z", responsavel_id: TERCEIRO_ID },
        { id: "70000000-0000-4000-8000-000000000003", permuta_id: permutaSimplesId, manifestacao_id: "manifestacao-3", situacao: "PENDENTE_NA_ESCALA", atualizada_em: "2026-11-23T13:00:00Z", responsavel_id: null },
      ];
      if (url.pathname === "/rest/v1/permutas_servico_escala") return Response.json(escalas);
      if (url.pathname === "/rest/v1/banco_horas_solicitacoes") return Response.json([
        { id: "80000000-0000-4000-8000-000000000001", policial_id: ATOR_ID, tipo: "dispensa", status: "deferida", data_servico: "2026-11-25", turno: "A", turno_descricao: null, horas_solicitadas: 8, origem_dispensa: "banco_horas", analisada_por: QUARTO_ID, analisada_em: "2026-11-20T12:00:00Z", aplicacao_escala_status: "APLICADA_NA_ESCALA", aplicacao_escala_por: TERCEIRO_ID, aplicacao_escala_em: "2026-11-22T10:00:00Z", parecer: "Dispensa autorizada após análise." },
        { id: "80000000-0000-4000-8000-000000000002", policial_id: OUTRO_ID, tipo: "dispensa", status: "deferida", data_servico: "2026-11-24", turno: "B", turno_descricao: null, horas_solicitadas: 12, origem_dispensa: "folga", analisada_por: null, analisada_em: null, parecer: "Parecer não deve ser divulgado ao P1." },
        { id: "80000000-0000-4000-8000-000000000003", policial_id: TERCEIRO_ID, tipo: "dispensa", status: "pendente", data_servico: "2026-11-26", turno: "A", horas_solicitadas: 8, analisada_por: null, analisada_em: null, parecer: null },
        { id: "80000000-0000-4000-8000-000000000004", policial_id: TERCEIRO_ID, tipo: "dispensa", status: "deferida", data_servico: "2026-12-01", turno: "C", horas_solicitadas: 8, analisada_por: null, analisada_em: "2026-11-20T12:00:00Z", parecer: null },
      ]);
      if (url.pathname === "/rest/v1/banco_horas_movimentacoes") return Response.json(movimentacoesFolgaTeste);
      if (url.pathname === "/rest/v1/banco_horas_folgas_reservas") return Response.json(reservasFolgaTeste);
      if (url.pathname === "/rest/v1/banco_horas_folgas_unidades") return Response.json(unidadesFolgaTeste);
      if (url.pathname === "/rest/v1/permutas_servico_manifestacoes") return Response.json([
        { id: "manifestacao-1", permuta_id: PERMUTA_ID, policial_id: ATOR_ID, substituto_id: OUTRO_ID, data_servico: "2026-11-25", turno: "A", horario_inicio: "08:00", horario_fim: "16:00", descricao: "Serviço original do solicitante" },
        { id: "manifestacao-2", permuta_id: PERMUTA_ID, policial_id: OUTRO_ID, substituto_id: ATOR_ID, data_servico: "2026-11-28", turno: "B", horario_inicio: "18:00", horario_fim: "06:00", descricao: "Serviço original do destinatário" },
        { id: "manifestacao-3", permuta_id: permutaSimplesId, policial_id: ATOR_ID, substituto_id: OUTRO_ID, data_servico: "2026-11-29", turno: "C", horario_inicio: "12:00", horario_fim: "20:00", descricao: "Substituição simples" },
      ]);
      if (url.pathname === "/rest/v1/permutas_servico_escala_historico") return Response.json([
        { id: 1, escala_id: escalas[1].id, permuta_id: PERMUTA_ID, ator_id: QUARTO_ID, acao: "APLICADA", situacao_anterior: "PENDENTE_NA_ESCALA", situacao_nova: "APLICADA_NA_ESCALA", ocorrido_em: "2026-11-22T13:00:00Z" },
      ]);
      if (url.pathname === "/rest/v1/permutas_servico_escala_retificacoes") return Response.json([]);
      if (url.pathname === "/rest/v1/permutas_servico") return Response.json([
        { id: PERMUTA_ID, tipo: "TROCA_RECIPROCA", status: "DEFERIDA", solicitante_id: ATOR_ID, destinatario_id: OUTRO_ID },
        { id: permutaSimplesId, tipo: "SUBSTITUICAO_SIMPLES", status: "DEFERIDA", solicitante_id: ATOR_ID, destinatario_id: OUTRO_ID },
      ]);
      if (url.pathname === "/rest/v1/permutas_servico_confirmacoes") return Response.json([
        { permuta_id: PERMUTA_ID, policial_id: ATOR_ID, confirmada_em: "2026-11-20T10:00:00Z" },
        { permuta_id: PERMUTA_ID, policial_id: OUTRO_ID, confirmada_em: "2026-11-20T11:00:00Z" },
        { permuta_id: permutaSimplesId, policial_id: ATOR_ID, confirmada_em: "2026-11-21T10:00:00Z" },
        { permuta_id: permutaSimplesId, policial_id: OUTRO_ID, confirmada_em: "2026-11-21T11:00:00Z" },
      ]);
      if (url.pathname === "/rest/v1/permutas_servico_historico") return Response.json([
        { id: 11, permuta_id: PERMUTA_ID, ator_id: TERCEIRO_ID, tipo_evento: "DEFERIDA", estado_novo: "DEFERIDA", ocorrido_em: "2026-11-20T12:00:00Z", mensagem_escalante: "Conferir escala do dia 25.", mensagem_policial_1: "Mensagem privada do solicitante", mensagem_policial_2: "Mensagem privada do destinatário" },
        { id: 12, permuta_id: permutaSimplesId, ator_id: TERCEIRO_ID, tipo_evento: "DEFERIDA", estado_novo: "DEFERIDA", ocorrido_em: "2026-11-21T12:00:00Z", mensagem_escalante: null, mensagem_policial_1: "Mensagem simples privada", mensagem_policial_2: null },
      ]);
      if (url.pathname === "/rest/v1/policiais") return Response.json([
        { id: ATOR_ID, nome_completo: "Nome A", nome_guerra: "ALFA", posto_graduacao: "Soldado", numeral: "11", matricula: "1111", unidade: "15ª CIPM" },
        { id: OUTRO_ID, nome_completo: "Nome B", nome_guerra: "BRAVO", posto_graduacao: "Cabo", numeral: "22", matricula: "2222", unidade: "15ª CIPM" },
        { id: TERCEIRO_ID, nome_completo: "Nome C", nome_guerra: "CHARLIE", posto_graduacao: "Tenente", numeral: "33", matricula: "4444", unidade: "15ª CIPM" },
        { id: QUARTO_ID, nome_completo: "Nome D", nome_guerra: "DELTA", posto_graduacao: "Sargento", numeral: "44", matricula: "6666", unidade: "15ª CIPM" },
      ]);
    }
    if (url.pathname === "/rest/v1/permutas_servico") {
      return Response.json([{
        id: PERMUTA_ID, tipo: "TROCA_RECIPROCA", solicitante_id: ATOR_ID, destinatario_id: OUTRO_ID,
        status: "DEFERIDA", motivo: "Motivo original", criada_em: "2026-11-20T10:00:00Z",
      }]);
    }
    if (url.pathname === "/rest/v1/permutas_servico_manifestacoes" && url.searchParams.get("select") === "permuta_id") {
      return Response.json([{ permuta_id: PERMUTA_ID }]);
    }
    if (url.pathname === "/rest/v1/permutas_servico_manifestacoes") {
      return Response.json([
        { id: "manifestacao-1", permuta_id: PERMUTA_ID, policial_id: ATOR_ID, substituto_id: OUTRO_ID, data_servico: "2026-11-25", turno: "A", horario_inicio: "08:00", horario_fim: "16:00", descricao: "Serviço 1" },
        { id: "manifestacao-2", permuta_id: PERMUTA_ID, policial_id: OUTRO_ID, substituto_id: ATOR_ID, data_servico: "2026-11-28", turno: "B", horario_inicio: "18:00", horario_fim: "06:00", descricao: "Serviço 2" },
      ]);
    }
    if (url.pathname === "/rest/v1/permutas_servico_confirmacoes") return Response.json([]);
    if (url.pathname === "/rest/v1/permutas_servico_historico") {
      return Response.json([{
        id: 1, permuta_id: PERMUTA_ID, ator_id: TERCEIRO_ID, tipo_evento: "DEFERIDA",
        estado_novo: "DEFERIDA", ocorrido_em: "2026-11-21T12:00:00Z", justificativa: "Observação antiga privada",
        mensagem_escalante: "Orientação ao escalante", mensagem_policial_1: "Mensagem ao solicitante",
        mensagem_policial_2: "Mensagem ao destinatário",
      }]);
    }
    if (["/rest/v1/permutas_servico_escala", "/rest/v1/permutas_servico_escala_historico"].includes(url.pathname)) return Response.json([]);
    if (url.pathname === "/rest/v1/banco_horas_solicitacoes") return Response.json([]);
    if (url.pathname === "/rest/v1/policiais") {
      return Response.json([
        { id: ATOR_ID, nome_completo: "Nome A", nome_guerra: "ALFA", posto_graduacao: "Soldado", numeral: "11" },
        { id: OUTRO_ID, nome_completo: "Nome B", nome_guerra: "BRAVO", posto_graduacao: "Cabo", numeral: "22" },
        { id: TERCEIRO_ID, nome_completo: "Nome C", nome_guerra: "CHARLIE", posto_graduacao: "Tenente", numeral: "33" },
      ]);
    }
    return Response.json({ message: `Requisição inesperada: ${url.pathname}` }, { status: 404 });
  };
  const req = {
    method: "GET", query,
    headers: { cookie: `log2cia_session=${criarSessao({ id: actorId, auth_version: 0 })}` },
  };
  const res = resposta();
  try {
    await handler(req, res);
    return { status: res.statusCode, body: res.body, chamadas, faixas };
  } finally {
    globalThis.fetch = anterior.fetch;
    for (const [nome, valor] of [
      ["SESSION_SECRET", anterior.sessionSecret],
      ["SUPABASE_URL", anterior.supabaseUrl],
      ["SUPABASE_SERVICE_ROLE_KEY", anterior.serviceRoleKey],
    ]) {
      if (valor === undefined) delete process.env[nome];
      else process.env[nome] = valor;
    }
  }
}

test("policial não pode deferir, indeferir nem cancelar", async () => {
  for (const body of [
    { acao: "decidir", permuta_id: PERMUTA_ID, deferir: true, justificativa: "Deferida" },
    { acao: "decidir", permuta_id: PERMUTA_ID, deferir: false, justificativa: "Indeferida" },
    { acao: "cancelar", permuta_id: PERMUTA_ID, justificativa: "Cancelamento" },
  ]) {
    const resultado = await executar({ role: "policial", body });
    assert.equal(resultado.status, 403);
    assert.equal(resultado.chamadas.some((chamada) => chamada.path.startsWith("/rest/v1/rpc/")), false);
  }
});

test("P1 consulta geral, mas não pode deferir, indeferir nem cancelar", async () => {
  for (const body of [
    { acao: "decidir", permuta_id: PERMUTA_ID, deferir: true, justificativa: "Deferimento", servicos_conferidos: true },
    { acao: "decidir", permuta_id: PERMUTA_ID, deferir: false, justificativa: "Motivo", servicos_conferidos: true },
    { acao: "cancelar", permuta_id: PERMUTA_ID, justificativa: "Motivo" },
  ]) {
    const resultado = await executar({ role: "p1", body });
    assert.equal(resultado.status, 403);
    assert.equal(resultado.chamadas.some((chamada) => chamada.path.startsWith("/rest/v1/rpc/")), false);
  }
});

test("todas as operações protegidas exigem sessão válida antes de acessar o banco", async () => {
  for (const body of [
    { acao: "criar", tipo: "SUBSTITUICAO_SIMPLES", destinatario_id: OUTRO_ID, servico: {} },
    { acao: "editar", permuta_id: PERMUTA_ID, destinatario_id: OUTRO_ID, servico: {} },
    { acao: "confirmar", permuta_id: PERMUTA_ID },
    { acao: "decidir", permuta_id: PERMUTA_ID, deferir: true },
    { acao: "cancelar", permuta_id: PERMUTA_ID },
  ]) {
    const resultado = await executar({ role: "master", body, sessaoValida: false });
    assert.equal(resultado.status, 401);
    assert.deepEqual(resultado.chamadas, []);
  }
});

test("conta suspensa perde acesso a APIs autenticadas antes de executar a operação", async () => {
  const resultado = await executar({
    role: "policial",
    contaSuspensa: true,
    body: { acao: "cancelar", permuta_id: PERMUTA_ID },
  });
  assert.equal(resultado.status, 401);
  assert.equal(resultado.chamadas.some((item) => item.path.endsWith("permutas_servico_cancelar_v1")), false);
});

test("cada policial envolvido pode registrar somente a própria confirmação", async () => {
  for (const actorId of [ATOR_ID, OUTRO_ID]) {
    const resultado = await executar({
      role: "policial", actorId,
      permutaInfo: { solicitante_id: OUTRO_ID, destinatario_id: ATOR_ID },
      body: { acao: "confirmar", permuta_id: PERMUTA_ID, policial_id: "forjado" },
    });
    assert.equal(resultado.status, 200);
    assert.equal(resultado.headers["cache-control"], "private, no-store, max-age=0");
    const chamada = resultado.chamadas.find((item) => item.path.endsWith("permutas_servico_confirmar_v1"));
    assert.equal(chamada.body.p_ator_id, actorId);
  }
});

test("policial alheio à permuta não pode confirmar nem indicar outro ator", async () => {
  const resultado = await executar({
    role: "policial", actorId: TERCEIRO_ID,
    permutaInfo: { solicitante_id: OUTRO_ID, destinatario_id: ATOR_ID },
    body: { acao: "confirmar", permuta_id: PERMUTA_ID, policial_id: ATOR_ID },
  });
  assert.equal(resultado.status, 403);
  assert.equal(resultado.chamadas.some((item) => item.path.endsWith("permutas_servico_confirmar_v1")), false);
});

test("criação mapeia data, turno, horário e descrição para a assinatura SQL", async () => {
  const servico = { data: "2027-01-01", turno: "A", horario_inicio: "08:00", horario_fim: "16:00", descricao: "Patrulhamento" };
  const motivo = "Necessidade de serviço";
  const resultado = await executar({
    role: "policial",
    body: { acao: "criar", tipo: "SUBSTITUICAO_SIMPLES", solicitante_id: TERCEIRO_ID, destinatario_id: OUTRO_ID, ator_id: TERCEIRO_ID, motivo, servico },
  });
  assert.equal(resultado.status, 201);
  const chamada = resultado.chamadas.find((item) => item.path.endsWith("permutas_servico_criar_v1"));
  assert.deepEqual(chamada.body, {
    p_tipo: "SUBSTITUICAO_SIMPLES", p_solicitante_id: ATOR_ID, p_destinatario_id: OUTRO_ID,
    p_data: servico.data, p_turno: servico.turno, p_inicio: servico.horario_inicio,
    p_fim: servico.horario_fim, p_descricao: servico.descricao, p_motivo: motivo,
  });
  assert.deepEqual(resultado.body.confirmacoes_pendentes, [OUTRO_ID], "somente o destinatário permanece pendente");
});

test("edição usa identidade autenticada, valida participante e encaminha campos à RPC", async () => {
  const servico = { data: "2027-01-03", turno: " C ", horario_inicio: "20:00", horario_fim: "04:00", descricao: " Patrulhamento atualizado " };
  const atualizadaEm = "2026-11-24T15:00:00.000Z";
  const resultado = await executar({ role: "policial", body: {
    acao: "editar", permuta_id: PERMUTA_ID, atualizada_em: atualizadaEm, solicitante_id: TERCEIRO_ID, ator_id: TERCEIRO_ID,
    policial_id: TERCEIRO_ID, destinatario_id: OUTRO_ID, motivo: " Motivo revisado ", servico,
  } });
  assert.equal(resultado.status, 200);
  assert.equal(resultado.body.status, "AGUARDANDO_CONFIRMACAO");
  const chamada = resultado.chamadas.find((item) => item.path.endsWith("permutas_servico_editar_v1"));
  assert.deepEqual(chamada.body, {
    p_permuta_id: PERMUTA_ID, p_ator_id: ATOR_ID, p_versao_esperada: atualizadaEm, p_destinatario_id: OUTRO_ID,
    p_motivo: "Motivo revisado", p_data: servico.data, p_turno: "C",
    p_inicio: servico.horario_inicio, p_fim: servico.horario_fim, p_descricao: "Patrulhamento atualizado",
  });
});

test("edição bloqueia destinatário inelegível e campos inválidos antes da RPC", async () => {
  const base = { role: "policial", body: {
    acao: "editar", permuta_id: PERMUTA_ID, atualizada_em: "2026-11-24T15:00:00.000Z", destinatario_id: OUTRO_ID,
    motivo: "Motivo", servico: { data: "2027-01-03", turno: "A", horario_inicio: "08:00", horario_fim: "16:00", descricao: "Serviço" },
  } };
  const oficial = await executar({ ...base, destinatarioInfo: { id: OUTRO_ID, status: "EM ATIVIDADE", posto_graduacao: "Major" } });
  assert.equal(oficial.status, 400);
  assert.equal(oficial.chamadas.some((item) => item.path.endsWith("permutas_servico_editar_v1")), false);
  const invalido = await executar({ role: "policial", body: { ...base.body, motivo: "  " } });
  assert.equal(invalido.status, 400);
  assert.equal(invalido.chamadas.some((item) => item.path.endsWith("permutas_servico_editar_v1")), false);
});

test("criação exige motivo obrigatório com limite de 500 caracteres Unicode antes da RPC", async () => {
  for (const motivo of ["", "  ", "x".repeat(501), "😀".repeat(501)]) {
    const resultado = await executar({ role: "policial", body: {
      acao: "criar", tipo: "SUBSTITUICAO_SIMPLES", destinatario_id: OUTRO_ID, motivo,
      servico: { data: "2027-01-01", turno: "A", horario_inicio: "08:00", horario_fim: "16:00", descricao: "Patrulhamento" },
    } });
    assert.equal(resultado.status, 400);
    assert.equal(resultado.chamadas.some((item) => item.path.endsWith("permutas_servico_criar_v1")), false);
  }
  const limite = await executar({ role: "policial", body: {
    acao: "criar", tipo: "SUBSTITUICAO_SIMPLES", destinatario_id: OUTRO_ID, motivo: "x".repeat(500),
    servico: { data: "2027-01-01", turno: "A", horario_inicio: "08:00", horario_fim: "16:00", descricao: "Patrulhamento" },
  } });
  assert.equal(limite.status, 201);
  const limiteUnicode = await executar({ role: "policial", body: {
    acao: "criar", tipo: "SUBSTITUICAO_SIMPLES", destinatario_id: OUTRO_ID, motivo: "😀".repeat(500),
    servico: { data: "2027-01-01", turno: "A", horario_inicio: "08:00", horario_fim: "16:00", descricao: "Patrulhamento" },
  } });
  assert.equal(limiteUnicode.status, 201);
});

test("backend rejeita destinatário inativo ou ocupante de posto de oficial", async () => {
  const base = { role: "policial", body: {
    acao: "criar", tipo: "SUBSTITUICAO_SIMPLES", destinatario_id: OUTRO_ID, motivo: "Necessidade de serviço",
    servico: { data: "2027-01-01", turno: "A", horario_inicio: "08:00", horario_fim: "16:00", descricao: "Patrulhamento" },
  } };
  for (const destinatarioInfo of [
    { id: OUTRO_ID, status: "INATIVO", posto_graduacao: "Soldado" },
    { id: OUTRO_ID, status: "EM ATIVIDADE", posto_graduacao: "Major" },
  ]) {
    const resultado = await executar({ ...base, destinatarioInfo });
    assert.equal(resultado.status, 400);
    assert.equal(resultado.chamadas.some((item) => item.path.endsWith("permutas_servico_criar_v1")), false);
  }
});

test("confirmação recíproca envia o segundo serviço com os argumentos da RPC", async () => {
  const servico = { data: "2027-01-03", turno: "B", horario_inicio: "18:00", horario_fim: "06:00", descricao: "Permanência" };
  const resultado = await executar({
    role: "policial", actorId: ATOR_ID,
    permutaInfo: { tipo: "TROCA_RECIPROCA", solicitante_id: OUTRO_ID, destinatario_id: ATOR_ID },
    body: { acao: "confirmar", permuta_id: PERMUTA_ID, servico },
  });
  assert.equal(resultado.status, 200);
  const chamada = resultado.chamadas.find((item) => item.path.endsWith("permutas_servico_confirmar_v1"));
  assert.deepEqual(chamada.body, {
    p_permuta_id: PERMUTA_ID, p_ator_id: ATOR_ID, p_data: servico.data,
    p_turno: servico.turno, p_inicio: servico.horario_inicio,
    p_fim: servico.horario_fim, p_descricao: servico.descricao,
  });
});

test("confirmação recíproca rejeita serviço obrigatório ausente ou inválido antes da RPC", async () => {
  const servicosInvalidos = [
    undefined,
    {},
    { data: "2026-12-09", turno: "A", horario_inicio: "06:00", horario_fim: "18:00", descricao: " " },
    { data: "2026-02-30", turno: "A", horario_inicio: "06:00", horario_fim: "18:00", descricao: "Serviço" },
    { data: "2026-12-09", turno: "A", horario_inicio: "06:00", horario_fim: "06:00", descricao: "Serviço" },
  ];

  for (const servico of servicosInvalidos) {
    const resultado = await executar({
      role: "policial", actorId: ATOR_ID,
      permutaInfo: { tipo: "TROCA_RECIPROCA", solicitante_id: OUTRO_ID, destinatario_id: ATOR_ID },
      body: { acao: "confirmar", permuta_id: PERMUTA_ID, servico },
    });
    assert.equal(resultado.status, 400);
    assert.equal(resultado.chamadas.some((item) => item.path.endsWith("permutas_servico_confirmar_v1")), false);
  }
});

test("Oficial registra deferimento e indeferimento como decisões autenticadas", async () => {
  for (const deferir of [true, false]) {
    const resultado = await executar({
      role: "oficial",
      body: { acao: "decidir", permuta_id: PERMUTA_ID, deferir, servicos_conferidos: true, ator_id: "forjado" },
    });
    assert.equal(resultado.status, 200);
    assert.equal(resultado.body.status, deferir ? "DEFERIDA" : "INDEFERIDA");
    const chamada = resultado.chamadas.find((item) => item.path.endsWith("permutas_servico_decidir_v2"));
    assert.equal(chamada.body.p_ator_id, ATOR_ID);
    assert.equal(chamada.body.p_deferir, deferir);
    assert.equal(chamada.body.p_servicos_conferidos, true);
    assert.equal(chamada.body.p_mensagem_escalante, null);
    assert.equal(chamada.body.p_mensagem_policial_1, null);
    assert.equal(chamada.body.p_mensagem_policial_2, null);
  }
});

test("decisão administrativa exige declaração de conferência dos serviços", async () => {
  const resultado = await executar({
    role: "oficial",
    body: { acao: "decidir", permuta_id: PERMUTA_ID, deferir: true, justificativa: "Deferimento" },
  });
  assert.equal(resultado.status, 400);
  assert.equal(resultado.chamadas.some((item) => item.path.endsWith("permutas_servico_decidir_v2")), false);
});

test("decisão administrativa aceita mensagens opcionais e encaminha mensagens diferentes", async () => {
  const resultado = await executar({
    role: "oficial",
    body: { acao: "decidir", permuta_id: PERMUTA_ID, deferir: true, servicos_conferidos: true,
      mensagem_escalante: "Escala ajustada", mensagem_policial_1: "Ciente, solicitante", mensagem_policial_2: "Ciente, destinatário" },
  });
  assert.equal(resultado.status, 200);
  const chamada = resultado.chamadas.find((item) => item.path.endsWith("permutas_servico_decidir_v2"));
  assert.deepEqual({
    escalante: chamada.body.p_mensagem_escalante,
    policial1: chamada.body.p_mensagem_policial_1,
    policial2: chamada.body.p_mensagem_policial_2,
  }, { escalante: "Escala ajustada", policial1: "Ciente, solicitante", policial2: "Ciente, destinatário" });
});

test("indeferimento aceita mensagem parcial, mas limita cada mensagem", async () => {
  const parcial = await executar({
    role: "oficial",
    body: { acao: "decidir", permuta_id: PERMUTA_ID, deferir: false, servicos_conferidos: true, mensagem_policial_2: "Destinatário" },
  });
  assert.equal(parcial.status, 200);
  const chamada = parcial.chamadas.find((item) => item.path.endsWith("permutas_servico_decidir_v2"));
  assert.equal(chamada.body.p_mensagem_escalante, null);
  assert.equal(chamada.body.p_mensagem_policial_1, null);
  assert.equal(chamada.body.p_mensagem_policial_2, "Destinatário");

  const longa = await executar({ role: "oficial", body: {
    acao: "decidir", permuta_id: PERMUTA_ID, deferir: false, servicos_conferidos: true,
    mensagem_escalante: "x".repeat(3001),
  } });
  assert.equal(longa.status, 400);
  assert.equal(longa.body.error, "Cada mensagem pode ter até 3000 caracteres.");
  assert.equal(longa.chamadas.some((item) => item.path.endsWith("permutas_servico_decidir_v2")), false);
});

test("cancelamento administrativo exige justificativa não vazia", async () => {
  const resultado = await executar({
    role: "oficial",
    permutaInfo: { status: "DEFERIDA" },
    body: { acao: "cancelar", permuta_id: PERMUTA_ID, justificativa: " " },
  });
  assert.equal(resultado.status, 400);
  assert.equal(resultado.chamadas.some((item) => item.path.endsWith("permutas_servico_cancelar_v1")), false);
});

test("Master pode cancelar permuta deferida e o endpoint envia sua identidade real", async () => {
  const resultado = await executar({
    role: "master",
    permutaInfo: { status: "DEFERIDA" },
    body: { acao: "cancelar", permuta_id: PERMUTA_ID, justificativa: "Necessidade administrativa", ator_id: "forjado" },
  });
  assert.equal(resultado.status, 200);
  assert.equal(resultado.body.status, "CANCELADA");
  const chamada = resultado.chamadas.find((item) => item.path.endsWith("permutas_servico_cancelar_v1"));
  assert.equal(chamada.body.p_ator_id, ATOR_ID);
});

test("solicitante autenticado pode cancelar pendência com motivo opcional", async () => {
  const resultado = await executar({
    role: "policial",
    permutaInfo: { solicitante_id: ATOR_ID, status: "AGUARDANDO_ANALISE" },
    body: { acao: "cancelar", permuta_id: PERMUTA_ID, justificativa: "  " },
  });
  assert.equal(resultado.status, 200);
  const chamada = resultado.chamadas.find((item) => item.path.endsWith("permutas_servico_cancelar_v1"));
  assert.equal(chamada.body.p_ator_id, ATOR_ID);
  assert.equal(chamada.body.p_justificativa, "");
});

test("solicitante não cancela permuta já decidida nem pedido de terceiro", async () => {
  const deferida = await executar({
    role: "policial",
    permutaInfo: { solicitante_id: ATOR_ID, status: "DEFERIDA" },
    body: { acao: "cancelar", permuta_id: PERMUTA_ID },
  });
  assert.equal(deferida.status, 403);
  assert.equal(deferida.chamadas.some((item) => item.path.endsWith("permutas_servico_cancelar_v1")), false);
  const deTerceiro = await executar({
    role: "policial",
    permutaInfo: { solicitante_id: OUTRO_ID, status: "AGUARDANDO_CONFIRMACAO" },
    body: { acao: "cancelar", permuta_id: PERMUTA_ID },
  });
  assert.equal(deTerceiro.status, 403);
  assert.equal(deTerceiro.chamadas.some((item) => item.path.endsWith("permutas_servico_cancelar_v1")), false);
});

test("calendário filtra por período e resolve apenas nomes mínimos dos atores do histórico", async () => {
  const resultado = await executarListagem({
    role: "p1",
    query: {
      calendario: "individual", policial_id: OUTRO_ID, participacao: "foi_substituido",
      data_inicio: "2026-11-24", data_fim: "2026-12-06",
      tipo: "TROCA_RECIPROCA", status: "DEFERIDA",
    },
  });
  assert.equal(resultado.status, 200);
  assert.equal(resultado.body.permutas[0].motivo, "Motivo original");
  assert.equal(resultado.body.permutas[0].historico[0].ator.nome_guerra, "CHARLIE");
  assert.equal(resultado.body.permutas[0].historico[0].ator.posto_graduacao, "Tenente");
  assert.equal(resultado.body.permutas[0].historico[0].ator.numeral, "33");
  const buscaPeriodo = resultado.chamadas.find((url) => url.pathname.endsWith("permutas_servico_manifestacoes") && url.searchParams.get("select") === "permuta_id");
  assert.equal(buscaPeriodo.searchParams.get("data_servico"), "gte.2026-11-24");
  const consultaPermutas = resultado.chamadas.find((url) => url.pathname.endsWith("permutas_servico"));
  assert.equal(consultaPermutas.searchParams.get("tipo"), "eq.TROCA_RECIPROCA");
  assert.equal(consultaPermutas.searchParams.get("status"), "eq.DEFERIDA");
  const consultaManifestacoesPeriodo = resultado.chamadas.find((url) => url.pathname.endsWith("permutas_servico_manifestacoes") && url.searchParams.get("select") === "permuta_id");
  assert.equal(consultaManifestacoesPeriodo.searchParams.get("policial_id"), `eq.${OUTRO_ID}`);
  const consultaIdentidades = resultado.chamadas.find((url) => url.pathname.endsWith("policiais") && url.searchParams.get("select") === "id,nome_completo,nome_guerra,posto_graduacao,numeral");
  assert.ok(consultaIdentidades.searchParams.get("id").includes(TERCEIRO_ID));
  assert.equal(consultaIdentidades.searchParams.has("matricula"), false);
  assert.equal(consultaIdentidades.searchParams.has("unidade"), false);
});

test("histórico filtra mensagens e justificativa antiga no backend por papel e participação", async () => {
  const eventoVisivel = (resultado) => resultado.body.permutas[0].historico[0];
  const p1 = await executarListagem({ role: "p1", actorId: TERCEIRO_ID });
  const eventoP1 = eventoVisivel(p1);
  assert.equal(eventoP1.mensagem_escalante, "Orientação ao escalante");
  assert.equal(Object.hasOwn(eventoP1, "mensagem_policial_1"), false);
  assert.equal(Object.hasOwn(eventoP1, "mensagem_policial_2"), false);
  assert.equal(Object.hasOwn(eventoP1, "justificativa"), false);

  const escalante = await executarListagem({ role: "p1_escalante_servico_ordinario", actorId: TERCEIRO_ID });
  const eventoEscalante = eventoVisivel(escalante);
  assert.equal(eventoEscalante.mensagem_escalante, "Orientação ao escalante");
  assert.equal(Object.hasOwn(eventoEscalante, "mensagem_policial_1"), false);
  assert.equal(Object.hasOwn(eventoEscalante, "mensagem_policial_2"), false);

  const solicitante = await executarListagem({ role: "policial", actorId: ATOR_ID });
  const eventoSolicitante = eventoVisivel(solicitante);
  assert.equal(eventoSolicitante.mensagem_policial_1, "Mensagem ao solicitante");
  assert.equal(Object.hasOwn(eventoSolicitante, "mensagem_escalante"), false);
  assert.equal(Object.hasOwn(eventoSolicitante, "mensagem_policial_2"), false);
  assert.equal(Object.hasOwn(eventoSolicitante, "justificativa"), false);

  const destinatario = await executarListagem({ role: "policial", actorId: OUTRO_ID });
  const eventoDestinatario = eventoVisivel(destinatario);
  assert.equal(eventoDestinatario.mensagem_policial_2, "Mensagem ao destinatário");
  assert.equal(Object.hasOwn(eventoDestinatario, "mensagem_policial_1"), false);
  assert.equal(Object.hasOwn(eventoDestinatario, "mensagem_escalante"), false);

  for (const role of ["oficial", "master"]) {
    const admin = await executarListagem({ role, actorId: TERCEIRO_ID });
    const eventoAdmin = eventoVisivel(admin);
    assert.equal(eventoAdmin.mensagem_escalante, "Orientação ao escalante");
    assert.equal(eventoAdmin.mensagem_policial_1, "Mensagem ao solicitante");
    assert.equal(eventoAdmin.mensagem_policial_2, "Mensagem ao destinatário");
    assert.equal(eventoAdmin.justificativa, "Observação antiga privada");
  }

  const p1Participante = await executarListagem({ role: "p1", actorId: ATOR_ID });
  const eventoUniao = eventoVisivel(p1Participante);
  assert.equal(eventoUniao.mensagem_escalante, "Orientação ao escalante");
  assert.equal(eventoUniao.mensagem_policial_1, "Mensagem ao solicitante");
  assert.equal(Object.hasOwn(eventoUniao, "mensagem_policial_2"), false);
});

test("calendário individual aplica a mesma filtragem das mensagens no backend", async () => {
  const resultado = await executarListagem({
    role: "p1", actorId: TERCEIRO_ID,
    query: { calendario: "individual", policial_id: OUTRO_ID, data_inicio: "2026-11-24", data_fim: "2026-12-06" },
  });
  const evento = resultado.body.permutas[0].historico[0];
  assert.equal(evento.mensagem_escalante, "Orientação ao escalante");
  assert.equal(Object.hasOwn(evento, "mensagem_policial_1"), false);
  assert.equal(Object.hasOwn(evento, "mensagem_policial_2"), false);
  assert.equal(Object.hasOwn(evento, "justificativa"), false);
});

test("listagem operacional combina data do serviço, situação, tipo e policial sem duplicar troca recíproca", async () => {
  const resultado = await executarListagem({ role: "p1", query: {
    policial_id: OUTRO_ID,
    data_inicio: "2026-11-24",
    data_fim: "2026-11-30",
    status: "DEFERIDA",
    tipo: "TROCA_RECIPROCA",
  } });
  assert.equal(resultado.status, 200);
  assert.equal(resultado.body.permutas.length, 1);
  assert.equal(resultado.body.permutas[0].manifestacoes.length, 2);
  const buscaServicos = resultado.chamadas.find((url) => url.pathname.endsWith("permutas_servico_manifestacoes") && url.searchParams.get("select") === "permuta_id");
  assert.deepEqual(buscaServicos.searchParams.getAll("data_servico"), ["gte.2026-11-24", "lte.2026-11-30"]);
  assert.ok(buscaServicos.searchParams.get("or").includes(`policial_id.eq.${OUTRO_ID}`));
  assert.ok(buscaServicos.searchParams.get("or").includes(`substituto_id.eq.${OUTRO_ID}`));
  const consultaPermutas = resultado.chamadas.find((url) => url.pathname.endsWith("permutas_servico"));
  assert.equal(consultaPermutas.searchParams.get("status"), "eq.DEFERIDA");
  assert.equal(consultaPermutas.searchParams.get("tipo"), "eq.TROCA_RECIPROCA");
  assert.ok(consultaPermutas.searchParams.get("or").includes(OUTRO_ID));
});

test("policial comum pode consultar apenas o calendário derivado da própria sessão", async () => {
  const proprio = await executarListagem({ role: "policial", query: {
    calendario: "individual", data_inicio: "2026-11-01", data_fim: "2026-11-30",
  } });
  assert.equal(proprio.status, 200);
  const consultaPropria = proprio.chamadas.find((url) => url.pathname.endsWith("permutas_servico_manifestacoes") && url.searchParams.get("select") === "permuta_id");
  assert.ok(consultaPropria.searchParams.get("or").includes(`policial_id.eq.${ATOR_ID}`));

  const alheio = await executarListagem({ role: "policial", query: {
    calendario: "individual", policial_id: OUTRO_ID, data_inicio: "2026-11-01", data_fim: "2026-11-30",
  } });
  assert.equal(alheio.status, 403);
  assert.equal(alheio.chamadas.some((url) => url.pathname.endsWith("permutas_servico_manifestacoes")), false);
});

test("P1, escalante P1, Oficial e Master podem consultar o calendário de outro policial", async () => {
  for (const role of ["p1", "p1_escalante_servico_ordinario", "oficial", "master"]) {
    const resultado = await executarListagem({ role, query: {
      calendario: "individual", policial_id: OUTRO_ID, data_inicio: "2026-11-01", data_fim: "2026-11-30",
    } });
    assert.equal(resultado.status, 200, role);
    const consulta = resultado.chamadas.find((url) => url.pathname.endsWith("permutas_servico_manifestacoes") && url.searchParams.get("select") === "permuta_id");
    assert.ok(consulta.searchParams.get("or").includes(`policial_id.eq.${OUTRO_ID}`), role);
  }
});

test("mini calendário de policial comum contém só os próprios movimentos e não retorna histórico", async () => {
  const proprio = await executarListagem({ role: "policial", query: {
    calendario: "mini", policiais_ids: ATOR_ID,
    data_inicio: "2026-11-01", data_fim: "2026-11-30",
  } });
  assert.equal(proprio.status, 200);
  assert.equal(proprio.body.calendarios[0].policial_id, ATOR_ID);
  assert.equal(proprio.body.calendarios[0].permutas.length, 1);
  assert.equal(proprio.body.calendarios[0].permutas[0].historico, undefined);
  assert.equal(proprio.body.calendarios[0].permutas[0].confirmacoes, undefined);
  assert.equal(Object.hasOwn(proprio.body.calendarios[0].permutas[0], "mensagem_escalante"), false);
  assert.equal(Object.hasOwn(proprio.body.calendarios[0].permutas[0], "mensagem_policial_1"), false);
  assert.equal(Object.hasOwn(proprio.body.calendarios[0].permutas[0], "mensagem_policial_2"), false);
  assert.equal(proprio.chamadas.some((url) => url.pathname.endsWith("permutas_servico_historico") || url.pathname.endsWith("permutas_servico_confirmacoes")), false);

  const alheio = await executarListagem({ role: "policial", query: {
    calendario: "mini", policiais_ids: OUTRO_ID,
    data_inicio: "2026-11-01", data_fim: "2026-11-30",
  } });
  assert.equal(alheio.status, 403);
  assert.equal(alheio.chamadas.some((url) => url.pathname.endsWith("permutas_servico_manifestacoes")), false);
});

test("P1, Oficial e Master consultam mini calendários de vários policiais sem buscar histórico", async () => {
  for (const role of ["p1", "p1_escalante_servico_ordinario", "oficial", "master"]) {
    const resultado = await executarListagem({ role, query: {
      calendario: "mini", policiais_ids: `${ATOR_ID},${OUTRO_ID},${ATOR_ID}`,
      data_inicio: "2026-11-01", data_fim: "2026-11-30",
    } });
    assert.equal(resultado.status, 200, role);
    assert.deepEqual(resultado.body.calendarios.map((item) => item.policial_id), [ATOR_ID, OUTRO_ID]);
    assert.ok(resultado.body.calendarios.every((item) => item.permutas.length === 1), role);
    assert.equal(resultado.chamadas.some((url) => url.pathname.endsWith("permutas_servico_historico") || url.pathname.endsWith("permutas_servico_confirmacoes")), false);
  }
});

test("calendário individual pagina além de mil serviços e solicitações", async () => {
  const resultado = await executarListagem({
    role: "p1",
    calendarioGrande: true,
    query: {
      calendario: "individual", policial_id: ATOR_ID, participacao: "foi_substituido",
      data_inicio: "2026-11-01", data_fim: "2026-11-30", status: "DEFERIDA",
    },
  });
  assert.equal(resultado.status, 200);
  assert.equal(resultado.body.permutas.length, 1001);
  const consultasPaginadas = resultado.chamadas.filter((url) => url.pathname.endsWith("permutas_servico_manifestacoes") && url.searchParams.get("select") === "permuta_id");
  assert.equal(consultasPaginadas.length, 2, "a busca de IDs consulta a segunda página após os primeiros mil serviços");
});

test("filtro de calendário rejeita datas inválidas antes da consulta de permutas", async () => {
  const resultado = await executarListagem({ role: "p1", query: { data_inicio: "2026-02-30", data_fim: "2026-03-05" } });
  assert.equal(resultado.status, 400);
  assert.equal(resultado.chamadas.some((url) => url.pathname.endsWith("permutas_servico")), false);
});

test("Controle de Escala deriva o responsável da sessão e encaminha a operação à RPC", async () => {
  const resultado = await executar({ role: "p1", body: { acao: "controle_escala", escala_id: PERMUTA_ID, operacao: "APLICAR", ator_id: OUTRO_ID } });
  assert.equal(resultado.status, 200);
  const chamada = resultado.chamadas.find((item) => item.path.endsWith("permutas_servico_escala_atualizar_v1"));
  assert.deepEqual(chamada.body, { p_escala_id: PERMUTA_ID, p_ator_id: ATOR_ID, p_acao: "APLICAR" });
});

test("Oficial administrativo pode retificar serviço deferido com ator derivado da sessão", async () => {
  const escalaId = "70000000-0000-4000-8000-000000000021";
  const resultado = await executar({ role: "oficial", modo: "administrativo", body: {
    acao: "controle_escala", operacao: "RETIFICAR", escala_id: escalaId,
    data_servico: "2026-12-30", turno: "B", horario_inicio: "20:00", horario_fim: "06:00",
    justificativa: "Ajuste administrativo da escala", ator_id: OUTRO_ID,
  } });
  assert.equal(resultado.status, 200);
  const chamada = resultado.chamadas.find((item) => item.path.endsWith("permutas_servico_escala_retificar_v1"));
  assert.deepEqual(chamada.body, {
    p_escala_id: escalaId, p_ator_id: ATOR_ID, p_data_servico: "2026-12-30",
    p_turno: "B", p_horario_inicio: "20:00", p_horario_fim: "06:00", p_justificativa: "Ajuste administrativo da escala",
  });
});

test("retificação exige autorização administrativa, justificativa e horários diferentes", async () => {
  const base = { acao: "controle_escala", operacao: "RETIFICAR", escala_id: PERMUTA_ID, data_servico: "2026-12-30", turno: "B", horario_inicio: "20:00", horario_fim: "06:00", justificativa: "Correção" };
  const negado = await executar({ role: "policial", modo: "administrativo", body: base });
  assert.equal(negado.status, 403);
  assert.equal(negado.chamadas.some((item) => item.path.endsWith("permutas_servico_escala_retificar_v1")), false);
  const semJustificativa = await executar({ role: "p1", modo: "administrativo", body: { ...base, justificativa: "  " } });
  assert.equal(semJustificativa.status, 400);
  const horarioIgual = await executar({ role: "master", modo: "administrativo", body: { ...base, horario_fim: base.horario_inicio } });
  assert.equal(horarioIgual.status, 400);
});

test("P1 confirma uma dispensa da própria unidade sem substituir o Oficial que autorizou", async () => {
  const solicitacaoId = "80000000-0000-4000-8000-000000000001";
  const resultado = await executar({ role: "p1", body: { acao: "controle_escala", operacao: "APLICAR_DISPENSA", solicitacao_id: solicitacaoId, ator_id: OUTRO_ID } });
  assert.equal(resultado.status, 200);
  assert.equal(resultado.body.solicitacao_id, solicitacaoId);
  assert.equal(resultado.body.autorizada_por, QUARTO_ID);
  assert.equal(resultado.body.aplicacao_escala_por, ATOR_ID);
  assert.equal(resultado.body.aplicacao_escala_status, "APLICADA_NA_ESCALA");
  const patch = resultado.chamadas.find((item) => item.path === "/rest/v1/banco_horas_solicitacoes" && item.metodo === "PATCH");
  assert.deepEqual(patch.body, {
    aplicacao_escala_status: "APLICADA_NA_ESCALA",
    aplicacao_escala_por: ATOR_ID,
    aplicacao_escala_em: resultado.body.aplicacao_escala_em,
  });
  assert.equal(patch.query.aplicacao_escala_status, "eq.PENDENTE_NA_ESCALA");
  assert.equal(patch.query.status, "eq.deferida");
  assert.equal(patch.query.tipo, "eq.dispensa");
});

test("aplicação de dispensa por folga usa a RPC protegida, vincula a escolha posterior e não atualiza o ledger via API", async () => {
  const solicitacaoId = "80000000-0000-4000-8000-000000000021";
  const unidadeId = "80000000-0000-4000-8000-000000000022";
  const resultado = await executar({
    role: "p1_escalante_servico_ordinario",
    body: { acao: "controle_escala", operacao: "APLICAR_DISPENSA", solicitacao_id: solicitacaoId, folga_unidade_id: unidadeId, ator_id: TERCEIRO_ID },
    dispensaAplicacao: { id: solicitacaoId, policial_id: ATOR_ID, tipo: "dispensa", origem_dispensa: "folga", status: "deferida" },
    reservaFolga: { folga_unidade_id: unidadeId, indicada_por: null, identificada_por: ATOR_ID, identificada_em: "2026-11-22T12:59:00Z" },
    unidadeFolga: { id: unidadeId, origem_descricao: "Saldo anterior — origem não identificada", data_concessao: null, concedida_por: null },
  });
  assert.equal(resultado.status, 200);
  const rpc = resultado.chamadas.find((item) => item.path.endsWith("aplicar_dispensa_folga_escala_banco_horas_v1"));
  assert.deepEqual(rpc.body, { p_solicitacao_id: solicitacaoId, p_folga_unidade_id: unidadeId, p_ator_id: ATOR_ID });
  assert.equal(resultado.chamadas.some((item) => item.path === "/rest/v1/banco_horas_solicitacoes" && item.metodo === "PATCH"), false);
  assert.equal(resultado.chamadas.some((item) => item.path === "/rest/v1/banco_horas_movimentacoes" && item.metodo !== "GET"), false);
  assert.equal(resultado.body.origem_folga, "Origem não registrada");
  assert.equal(resultado.body.data_concessao_folga, null);
  assert.equal(resultado.body.autorizada_por, QUARTO_ID);
  assert.equal(resultado.body.aplicacao_escala_por, ATOR_ID);
});

test("retorno da aplicação identifica a origem somente pela concessão vinculada à unidade", async () => {
  const solicitacaoId = "80000000-0000-4000-8000-000000000031";
  const unidadeId = "80000000-0000-4000-8000-000000000032";
  const concessaoId = "80000000-0000-4000-8000-000000000033";
  const resultado = await executar({
    role: "p1_escalante_servico_ordinario",
    body: { acao: "controle_escala", operacao: "APLICAR_DISPENSA", solicitacao_id: solicitacaoId, folga_unidade_id: unidadeId },
    dispensaAplicacao: { id: solicitacaoId, policial_id: ATOR_ID, tipo: "dispensa", origem_dispensa: "folga", status: "deferida" },
    reservaFolga: { folga_unidade_id: unidadeId, indicada_por: null, identificada_por: ATOR_ID },
    unidadeFolga: { id: unidadeId, policial_id: ATOR_ID, concessao_movimentacao_id: concessaoId, origem_movimentacao_uuid: concessaoId, origem_descricao: "Saldo anterior — origem não identificada", data_concessao: null, concedida_por: null },
    movimentacoesFolgaTeste: [{ id: concessaoId, policial_id: ATOR_ID, tipo: "concessao_folga", descricao: "Folga por apreensão de arma de fogo", created_at: "2026-12-19T09:15:00.000Z", registrado_por: TERCEIRO_ID }],
    policiaisPorIdTeste: [{ id: TERCEIRO_ID, nome_guerra: "Sargento responsável", posto_graduacao: "SGT PM", matricula: "12345", numeral: "12" }],
  });

  assert.equal(resultado.status, 200);
  assert.equal(resultado.body.origem_folga, "Folga por apreensão de arma de fogo");
  assert.equal(resultado.body.data_concessao_folga, "2026-12-19T09:15:00.000Z");
  assert.equal(resultado.body.responsavel_concessao_folga.id, TERCEIRO_ID);
});

test("retorno da aplicação não expõe origem quando a unidade pertence a outro policial", async () => {
  const solicitacaoId = "80000000-0000-4000-8000-000000000034";
  const unidadeId = "80000000-0000-4000-8000-000000000035";
  const resultado = await executar({
    role: "p1_escalante_servico_ordinario",
    body: { acao: "controle_escala", operacao: "APLICAR_DISPENSA", solicitacao_id: solicitacaoId, folga_unidade_id: unidadeId },
    dispensaAplicacao: { id: solicitacaoId, policial_id: ATOR_ID, tipo: "dispensa", origem_dispensa: "folga", status: "deferida" },
    reservaFolga: { folga_unidade_id: unidadeId, indicada_por: null, identificada_por: ATOR_ID },
    unidadeFolga: { id: unidadeId, policial_id: OUTRO_ID, concessao_movimentacao_id: "80000000-0000-4000-8000-000000000036", origem_descricao: "Origem de outro policial" },
  });

  assert.equal(resultado.status, 200);
  assert.equal(resultado.body.folga_unidade_id, null);
  assert.equal(resultado.body.origem_folga, "Origem não registrada");
  assert.equal(resultado.body.data_concessao_folga, null);
  assert.equal(resultado.body.responsavel_concessao_folga, null);
  const consultaUnidade = resultado.chamadas.find((item) => item.path === "/rest/v1/banco_horas_folgas_unidades");
  assert.equal(consultaUnidade.query.policial_id, `eq.${ATOR_ID}`);
});

test("confirmação de dispensa nega Oficial, policial comum e modo policial", async () => {
  for (const [role, modo] of [["oficial", null], ["policial", null], ["p1", "policial"]]) {
    const resultado = await executar({ role, modo, body: { acao: "controle_escala", operacao: "APLICAR_DISPENSA", solicitacao_id: "80000000-0000-4000-8000-000000000001" } });
    assert.equal(resultado.status, 403, `${role}/${modo || "administrativo"}`);
    assert.equal(resultado.chamadas.some((item) => item.path === "/rest/v1/banco_horas_solicitacoes"), false);
  }
});

test("repetição de aplicação falha com conflito e não gera uma segunda atualização", async () => {
  const resultado = await executar({ role: "master", body: { acao: "controle_escala", operacao: "APLICAR_DISPENSA", solicitacao_id: "80000000-0000-4000-8000-000000000001" }, aplicacaoJaConfirmada: true });
  assert.equal(resultado.status, 409);
  assert.equal(resultado.body.error, "A dispensa já foi aplicada ou não está mais pendente.");
});

test("solicitação de outra unidade retorna 404 uniforme antes de revelar tipo ou situação", async () => {
  const resultado = await executar({
    role: "p1",
    policialSolicitacaoNaUnidade: false,
    dispensaAplicacao: { id: "80000000-0000-4000-8000-000000000009", policial_id: OUTRO_ID, tipo: "inclusao_horas", status: "pendente" },
    body: { acao: "controle_escala", operacao: "APLICAR_DISPENSA", solicitacao_id: "80000000-0000-4000-8000-000000000009" },
  });
  assert.equal(resultado.status, 404);
  assert.equal(resultado.body.error, "Solicitação não encontrada.");
  assert.equal(resultado.chamadas.some((item) => item.metodo === "PATCH"), false);
});

test("P1, Oficial e Master consultam o Controle; policial comum recebe 403", async () => {
  for (const role of ["p1", "oficial", "master"]) {
    const resultado = await executarListagem({ role, query: { controle_escala: "1" } });
    assert.equal(resultado.status, 200, role);
    assert.deepEqual(resultado.body.servicos, []);
  }
  const comum = await executarListagem({ role: "policial", query: { controle_escala: "1" } });
  assert.equal(comum.status, 403);
  assert.equal(comum.chamadas.some((url) => !url.pathname.endsWith("/policiais")), false);
});

test("Controle de Escala falha fechado se a unidade da sessão não estiver disponível", async () => {
  const resultado = await executarListagem({ role: "p1", unidadePerfil: null, query: { controle_escala: "1" } });
  assert.equal(resultado.status, 403);
  assert.equal(resultado.chamadas.some((url) => url.pathname === "/rest/v1/banco_horas_solicitacoes"), false);
});

test("dispensas deferidas são consultadas na unidade, incluem a sobreposição do turno B e não expõem sigilo ao P1", async () => {
  const query = { controle_escala: "1", dispensas_data_inicio: "2026-11-25", dispensas_data_fim: "2026-11-30" };
  const p1 = await executarListagem({ role: "p1", query, controleEscalaFixture: true });
  assert.equal(p1.status, 200);
  assert.equal(p1.body.dispensas_autorizadas.length, 2);
  assert.deepEqual(p1.body.dispensas_autorizadas.map((item) => [item.data_servico, item.turno]), [["2026-11-24", "B"], ["2026-11-25", "A"]]);
  const primeira = p1.body.dispensas_autorizadas.find((item) => item.data_servico === "2026-11-25");
  assert.equal(primeira.responsavel.nome_guerra, "DELTA");
  assert.equal(primeira.aplicacao_escala_status, "APLICADA_NA_ESCALA");
  assert.equal(primeira.aplicacao_escala_em, "2026-11-22T10:00:00Z");
  assert.equal(primeira.aplicador.nome_guerra, "CHARLIE");
  assert.notEqual(primeira.responsavel.id, primeira.aplicador.id);
  assert.equal(Object.hasOwn(primeira, "parecer"), false);
  assert.equal(JSON.stringify(p1.body).includes("Dispensa autorizada após análise"), false);
  for (const campo of ["saldo_horas", "saldo_folgas", "movimentacoes", "anexos", "url_documento"]) {
    assert.equal(Object.hasOwn(primeira, campo), false, `não expõe ${campo}`);
  }
  const consultaEfetivo = p1.chamadas.find((url) => url.pathname === "/rest/v1/policiais" && url.searchParams.get("select")?.includes("unidade") === false && url.searchParams.has("unidade"));
  assert.equal(consultaEfetivo?.searchParams.get("unidade"), "eq.15ª CIPM");
  const consultaDispensas = p1.chamadas.find((url) => url.pathname === "/rest/v1/banco_horas_solicitacoes");
  assert.equal(consultaDispensas.searchParams.get("tipo"), "eq.dispensa");
  assert.equal(consultaDispensas.searchParams.get("status"), "eq.deferida");
  assert.equal(consultaDispensas.searchParams.get("select")?.includes("parecer"), false);
  assert.deepEqual(consultaDispensas.searchParams.getAll("data_servico"), ["gte.2026-11-24", "lte.2026-11-30"]);
});

test("Controle de Escala mostra a descrição original da concessão ligada à folga", async () => {
  const unidadeId = "80000000-0000-4000-8000-000000000041";
  const concessaoId = "80000000-0000-4000-8000-000000000042";
  const resultado = await executarListagem({
    role: "p1",
    query: { controle_escala: "1", dispensas_data_inicio: "2026-11-25", dispensas_data_fim: "2026-11-30" },
    controleEscalaFixture: true,
    reservasFolgaTeste: [{ solicitacao_id: "80000000-0000-4000-8000-000000000002", folga_unidade_id: unidadeId, situacao: "consumida" }],
    unidadesFolgaTeste: [{ id: unidadeId, policial_id: OUTRO_ID, concessao_movimentacao_id: concessaoId, origem_movimentacao_uuid: concessaoId, origem_descricao: "Saldo anterior — origem não identificada", data_concessao: null, concedida_por: null, legado: true, situacao: "utilizada" }],
    movimentacoesFolgaTeste: [{ id: concessaoId, policial_id: OUTRO_ID, tipo: "concessao_folga", descricao: "Folga por cumprimento de mandado de prisão", created_at: "2026-11-18T15:30:00.000Z", registrado_por: TERCEIRO_ID }],
  });

  const dispensa = resultado.body.dispensas_autorizadas.find((item) => item.id === "80000000-0000-4000-8000-000000000002");
  assert.equal(dispensa.origem_folga, "Folga por cumprimento de mandado de prisão");
  assert.equal(dispensa.data_concessao_folga, "2026-11-18T15:30:00.000Z");
  assert.equal(dispensa.responsavel_concessao_folga.id, TERCEIRO_ID);
});

test("Controle de Escala não associa reserva à unidade de outro policial", async () => {
  const unidadeId = "80000000-0000-4000-8000-000000000051";
  const concessaoId = "80000000-0000-4000-8000-000000000052";
  const resultado = await executarListagem({
    role: "p1",
    query: { controle_escala: "1", dispensas_data_inicio: "2026-11-25", dispensas_data_fim: "2026-11-30" },
    controleEscalaFixture: true,
    reservasFolgaTeste: [{ solicitacao_id: "80000000-0000-4000-8000-000000000002", folga_unidade_id: unidadeId, situacao: "consumida" }],
    unidadesFolgaTeste: [{ id: unidadeId, policial_id: ATOR_ID, concessao_movimentacao_id: concessaoId, origem_movimentacao_uuid: concessaoId, origem_descricao: "Saldo anterior — origem não identificada", legado: true, situacao: "utilizada" }],
    movimentacoesFolgaTeste: [{ id: concessaoId, policial_id: ATOR_ID, tipo: "concessao_folga", descricao: "Origem que pertence a outro policial", created_at: "2026-11-18T15:30:00.000Z", registrado_por: TERCEIRO_ID }],
  });

  const dispensa = resultado.body.dispensas_autorizadas.find((item) => item.id === "80000000-0000-4000-8000-000000000002");
  assert.equal(dispensa.origem_folga, "Origem não registrada");
  assert.equal(dispensa.data_concessao_folga, null);
  assert.equal(dispensa.responsavel_concessao_folga, null);
  assert.deepEqual(dispensa.folgas_disponiveis_lista, []);
});

test("Oficial e Master podem ver parecer da decisão existente, sem inventar responsável ausente", async () => {
  const query = { controle_escala: "1", dispensas_data_inicio: "2026-11-25", dispensas_data_fim: "2026-11-30" };
  for (const role of ["oficial", "master"]) {
    const resultado = await executarListagem({ role, query, controleEscalaFixture: true });
    const consultaDispensas = resultado.chamadas.find((url) => url.pathname === "/rest/v1/banco_horas_solicitacoes");
    assert.equal(consultaDispensas.searchParams.get("select")?.includes("parecer"), true);
    const dispensa = resultado.body.dispensas_autorizadas.find((item) => item.data_servico === "2026-11-24");
    assert.equal(Object.hasOwn(dispensa, "parecer"), true);
    assert.equal(dispensa.responsavel, null);
  }
});

test("períodos, busca sem acentos e indisponibilidade respeitam datas efetivas e turno", () => {
  assert.deepEqual(periodoDispensasEscala("7", "2026-12-21"), { inicio: "2026-12-22", fim: "2026-12-28", erro: "" });
  assert.deepEqual(periodoDispensasEscala("15", "2026-12-21"), { inicio: "2026-12-22", fim: "2027-01-05", erro: "" });
  assert.deepEqual(periodoDispensasEscala("30", "2026-12-21"), { inicio: "2026-12-22", fim: "2027-01-20", erro: "" });
  assert.deepEqual(periodoDispensasEscala("personalizado", "2026-12-21", "2026-12-24", "2026-12-26"), { inicio: "2026-12-24", fim: "2026-12-26", erro: "" });
  assert.equal(dataHojeFortaleza(new Date("2026-12-21T02:00:00Z")), "2026-12-20");
  assert.equal(dispensaSobrepoePeriodo({ data_servico: "2026-12-21", turno: "A" }, "2026-12-22", "2026-12-28"), false);
  assert.equal(dispensaSobrepoePeriodo({ data_servico: "2026-12-21", turno: "B" }, "2026-12-22", "2026-12-28"), true);
  assert.equal(filtrarDispensasEscala([{ policial: { nome_guerra: "Ávila", matricula: "1234", numeral: "09" } }], "avila").length, 1);
  const servico = { manifestacao: { data_servico: "2026-12-22", turno: "A", horario_inicio: "08:00" } };
  assert.equal(dispensaConflitaServico({ data_servico: "2026-12-22", turno: "A" }, servico), true);
  assert.equal(dispensaConflitaServico({ data_servico: "2026-12-21", turno: "B" }, servico), false);
  assert.equal(dispensaConflitaServico({ data_servico: "2026-12-21", turno: "B" }, { manifestacao: { ...servico.manifestacao, horario_inicio: "05:00" } }), true);
});

test("Controle de Escala associa corretamente os serviços e protege mensagens por perfil", async () => {
  const p1 = await executarListagem({ role: "p1", actorId: ATOR_ID, query: { controle_escala: "1" }, controleEscalaFixture: true });
  assert.equal(p1.status, 200);
  assert.equal(p1.body.servicos.length, 3);

  const servicosReciprocos = p1.body.servicos.filter((item) => item.permuta.tipo === "TROCA_RECIPROCA");
  assert.equal(servicosReciprocos.length, 2);
  assert.deepEqual(servicosReciprocos.map((item) => [item.manifestacao.data_servico, item.policial.nome_guerra, item.substituto.nome_guerra]), [
    ["2026-11-25", "ALFA", "BRAVO"],
    ["2026-11-28", "BRAVO", "ALFA"],
  ]);
  const primeiraReciproca = servicosReciprocos[0];
  assert.equal(primeiraReciproca.permuta.confirmacoes.length, 2);
  assert.equal(primeiraReciproca.permuta.historico_decisao[0].mensagem_escalante, "Conferir escala do dia 25.");
  assert.equal(p1.body.servicos.find((item) => item.id === "70000000-0000-4000-8000-000000000002").historico[0].ator.nome_guerra, "DELTA");
  assert.equal(Object.hasOwn(primeiraReciproca.permuta.historico_decisao[0], "mensagem_policial_1"), false);
  assert.equal(Object.hasOwn(primeiraReciproca.permuta.historico_decisao[0], "mensagem_policial_2"), false);
  assert.equal(JSON.stringify(p1.body).includes("Mensagem privada do"), false);

  const simples = p1.body.servicos.find((item) => item.permuta.tipo === "SUBSTITUICAO_SIMPLES");
  assert.equal(simples.manifestacao.data_servico, "2026-11-29");
  assert.equal(simples.permuta.historico_decisao[0].mensagem_escalante, null);
  assert.equal(Object.hasOwn(simples.permuta.historico_decisao[0], "mensagem_policial_1"), false);

  for (const role of ["oficial", "master"]) {
    const admin = await executarListagem({ role, query: { controle_escala: "1" }, controleEscalaFixture: true });
    const decisao = admin.body.servicos.find((item) => item.permuta.tipo === "TROCA_RECIPROCA").permuta.historico_decisao[0];
    assert.equal(decisao.mensagem_escalante, "Conferir escala do dia 25.");
    assert.equal(decisao.mensagem_policial_1, "Mensagem privada do solicitante");
    assert.equal(decisao.mensagem_policial_2, "Mensagem privada do destinatário");
  }
});

test("Oficial consulta o Controle de Escala sem poder alterar marcações", async () => {
  const resultado = await executar({ role: "oficial", body: { acao: "controle_escala", escala_id: PERMUTA_ID, operacao: "APLICAR" } });
  assert.equal(resultado.status, 403);
  assert.equal(resultado.chamadas.some((item) => item.path.endsWith("permutas_servico_escala_atualizar_v1")), false);
});
