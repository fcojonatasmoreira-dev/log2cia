import test from "node:test";
import assert from "node:assert/strict";
import { autorizarLeituraPoliciais } from "../server/api/policiais/index.js";
import policiaisHandler from "../server/api/policiais/index.js";
import viaturasHandler from "../server/api/viaturas/index.js";
import { criarSessao } from "../server/api/auth/_session.js";
import {
  calcularDuracaoServico, filtrarHistoricoServico, policialCorrespondeBusca,
  quilometragemPercorrida, temIntegrantesDuplicados,
} from "../src/utils/entradaSaidaServico.js";

const ACTOR_ID = "10000000-0000-4000-8000-000000000001";
const THIRD_PARTY_ID = "10000000-0000-4000-8000-000000000004";
const OWN_SERVICE_ID = "20000000-0000-4000-8000-000000000011";
const MEMBER_SERVICE_ID = "20000000-0000-4000-8000-000000000012";
const OTHER_SERVICE_ID = "20000000-0000-4000-8000-000000000013";
const SESSION_SECRET = "test-secret-long-enough-to-sign-log2cia-sessions";
const ENV_OLD = { SESSION_SECRET: process.env.SESSION_SECRET, SUPABASE_URL: process.env.SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY };
const FETCH_OLD = globalThis.fetch;

function response() {
  return { statusCode: 200, status(code) { this.statusCode = code; return this; }, setHeader() { return this; }, json(body) { this.body = body; return this; } };
}

function prepareFetch(role, responder) {
  process.env.SESSION_SECRET = SESSION_SECRET;
  process.env.SUPABASE_URL = "https://supabase.mock.invalid";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "synthetic-service-role";
  const token = criarSessao({ id: ACTOR_ID, role, auth_version: 0 });
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    if (url.pathname === "/rest/v1/policiais" && url.searchParams.get("select") === "*") {
      return Response.json({ id: ACTOR_ID, role, auth_version: 0, conta_suspensa: false, credencial_provisionada: true, primeiro_acesso: false, status: "EM ATIVIDADE", nome_guerra: "Comandante Sintético", nome_completo: "Comandante de Teste", matricula: "TEST-1", posto_graduacao: "SD PM", numeral: "01" });
    }
    return responder(url, init);
  };
  return `log2cia_session=${token}`;
}

function mockConsultaServicosPolicial() {
  const checkins = [
    { id: OWN_SERVICE_ID, viatura_id: "30000000-0000-4000-8000-000000000011", responsavel_id: ACTOR_ID, ativo: true, tipo_entrada: "inicio_servico", data_hora_inicio: "2026-12-18T12:00:00Z", km_inicial: 10 },
    { id: MEMBER_SERVICE_ID, viatura_id: "30000000-0000-4000-8000-000000000012", responsavel_id: THIRD_PARTY_ID, ativo: false, tipo_entrada: "inicio_servico", data_hora_inicio: "2026-12-17T12:00:00Z", km_inicial: 20 },
    { id: OTHER_SERVICE_ID, viatura_id: "30000000-0000-4000-8000-000000000013", responsavel_id: THIRD_PARTY_ID, ativo: false, tipo_entrada: "inicio_servico", data_hora_inicio: "2026-12-16T12:00:00Z", km_inicial: 30 },
  ];
  const cookie = prepareFetch("policial", async (url) => {
    if (url.pathname === "/rest/v1/viatura_checkin_efetivo") {
      if (url.searchParams.get("select") === "checkin_id" && url.searchParams.get("policial_id") === `eq.${ACTOR_ID}`) return Response.json([{ checkin_id: MEMBER_SERVICE_ID }]);
      return Response.json([]);
    }
    if (url.pathname === "/rest/v1/viatura_checkins") {
      const select = url.searchParams.get("select");
      if (select === "id" && url.searchParams.get("responsavel_id") === `eq.${ACTOR_ID}`) return Response.json([{ id: OWN_SERVICE_ID }]);
      if (select === "viatura_id, responsavel_id") return Response.json([]);
      if (select === "*") {
        const filtroId = url.searchParams.get("id");
        const ids = filtroId?.startsWith("in.(") ? filtroId.slice(4, -1).split(",") : filtroId?.startsWith("eq.") ? [filtroId.slice(3)] : null;
        return Response.json(ids ? checkins.filter((item) => ids.includes(item.id)) : []);
      }
    }
    return Response.json([]);
  });
  return { cookie, checkins };
}

test.afterEach(() => {
  globalThis.fetch = FETCH_OLD;
  for (const [key, value] of Object.entries(ENV_OLD)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});

test("autocomplete é parcial e ignora acentos e caixa nos campos permitidos", () => {
  const pessoa = { nome_guerra: "João Ávila", matricula: "AB-123", numeral: "17" };
  assert.equal(policialCorrespondeBusca(pessoa, "joao av"), true);
  assert.equal(policialCorrespondeBusca(pessoa, "ab-1"), true);
  assert.equal(policialCorrespondeBusca(pessoa, "7"), true);
  assert.equal(policialCorrespondeBusca(pessoa, "outro"), false);
});

test("rejeita integrantes duplicados e calcula distâncias sem aceitar KM regressivo", () => {
  assert.equal(temIntegrantesDuplicados(["a", "b"]), false);
  assert.equal(temIntegrantesDuplicados(["a", "a"]), true);
  assert.equal(temIntegrantesDuplicados(null), true);
  assert.equal(quilometragemPercorrida(100, 112.5), 12.5);
  assert.equal(quilometragemPercorrida(100, 99), null);
});

test("duração aceita serviço que cruza meia-noite e rejeita fim anterior", () => {
  assert.equal(calcularDuracaoServico("2026-12-18T23:30:00-03:00", "2026-12-19T01:15:00-03:00"), "1 h 45 min");
  assert.equal(calcularDuracaoServico("2026-12-19T01:15:00-03:00", "2026-12-18T23:30:00-03:00"), "Não disponível");
});

test("filtros de histórico combinam período, viatura, área e policiais", () => {
  const registros = [{ data_hora_inicio: "2026-12-18T14:00:00Z", viatura_id: "v1", macroarea_id: "a1", responsavel: { nome_guerra: "João Ávila" }, motorista: null, integrantes: [] }];
  assert.equal(filtrarHistoricoServico(registros, { de: "2026-12-18", ate: "2026-12-18", viatura: "v1", macroarea: "a1", policial: "joao" }).length, 1);
  assert.equal(filtrarHistoricoServico(registros, { viatura: "v2" }).length, 0);
});

test("pesquisa mínima de integrantes fica limitada aos perfis existentes de check-in", () => {
  for (const role of ["policial", "p4", "oficial", "master"]) assert.equal(autorizarLeituraPoliciais({ role }, "entrada-servico"), true);
  for (const role of ["p1", "armeiro", "permanente"]) assert.equal(autorizarLeituraPoliciais({ role }, "entrada-servico"), false);
});

test("API de pesquisa retorna somente efetivo ativo e campos mínimos para perfis de check-in", async () => {
  const cookie = prepareFetch("policial", (url) => {
    assert.equal(url.pathname, "/rest/v1/policiais");
    assert.equal(url.searchParams.get("status"), "eq.EM ATIVIDADE");
    return Response.json([
      { id: ACTOR_ID, status: "EM ATIVIDADE", nome_guerra: "João Ávila", matricula: "TEST-2", numeral: "02", posto_graduacao: "CB PM" },
      { id: THIRD_PARTY_ID, status: "RESERVA", nome_guerra: "João Antigo", matricula: "TEST-3", numeral: "03", posto_graduacao: "CB PM" },
    ].filter((pessoa) => pessoa.status === "EM ATIVIDADE"));
  });
  const res = response();
  await policiaisHandler({ method: "GET", headers: { cookie }, query: { uso: "entrada-servico", q: "joao" } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.policiais.length, 1);
  assert.deepEqual(Object.keys(res.body.policiais[0]).sort(), ["id", "matricula", "nome_guerra", "numeral", "posto_graduacao", "status"].sort());
});

test("API não aceita pesquisa de guarnição para perfil sem acesso ao check-in", async () => {
  const cookie = prepareFetch("p1", async () => { throw new Error("não deve consultar a lista"); });
  const res = response();
  await policiaisHandler({ method: "GET", headers: { cookie }, query: { uso: "entrada-servico", q: "xx" } }, res);
  assert.equal(res.statusCode, 403);
});

test("API obtém comandante exclusivamente da sessão autenticada", async () => {
  let payloadRpc;
  const cookie = prepareFetch("policial", async (url, init) => {
    assert.equal(url.pathname, "/rest/v1/rpc/viatura_servico_entrada_v1");
    payloadRpc = JSON.parse(init.body);
    return Response.json({ id: "20000000-0000-4000-8000-000000000001" });
  });
  const res = response();
  await viaturasHandler({ method: "POST", headers: { cookie }, query: { recurso: "checkins" }, body: {
    acao: "servico_entrada", viatura_id: "30000000-0000-4000-8000-000000000001",
    comandante_id: THIRD_PARTY_ID, motorista_id: "10000000-0000-4000-8000-000000000002",
    integrantes_ids: ["10000000-0000-4000-8000-000000000003"], macroarea_id: "20000000-0000-4000-8000-000000000001",
    data_hora_inicio: "2026-12-18T12:00:00.000Z", quilometragem: 10, observacoes: "", fotos: [],
  } }, res);
  assert.equal(res.statusCode, 201);
  assert.equal(payloadRpc.p_comandante_id, ACTOR_ID);
  assert.notEqual(payloadRpc.p_comandante_id, THIRD_PARTY_ID);
});

test("API aceita guarnições com mais de 20 integrantes sem limitar o payload", async () => {
  let payloadRpc;
  const integrantes = Array.from({ length: 25 }, (_, index) => `10000000-0000-4000-8000-${String(index + 10).padStart(12, "0")}`);
  const cookie = prepareFetch("policial", async (url, init) => {
    assert.equal(url.pathname, "/rest/v1/rpc/viatura_servico_entrada_v1");
    payloadRpc = JSON.parse(init.body);
    return Response.json({ id: "20000000-0000-4000-8000-000000000025" });
  });
  const res = response();
  await viaturasHandler({ method: "POST", headers: { cookie }, query: { recurso: "checkins" }, body: {
    acao: "servico_entrada", viatura_id: "30000000-0000-4000-8000-000000000001",
    motorista_id: "10000000-0000-4000-8000-000000000002", integrantes_ids: integrantes,
    macroarea_id: "20000000-0000-4000-8000-000000000001", data_hora_inicio: "2026-12-18T12:00:00.000Z",
    quilometragem: 10, observacoes: "",
  } }, res);
  assert.equal(res.statusCode, 201);
  assert.equal(payloadRpc.p_integrantes_ids.length, 25);
  assert.deepEqual(payloadRpc.p_integrantes_ids, integrantes);
});

test("policial recebe serviços próprios e das composições em que participou, sem registros alheios", async () => {
  const { cookie } = mockConsultaServicosPolicial();
  const res = response();
  await viaturasHandler({ method: "GET", headers: { cookie }, query: { recurso: "checkins" } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.checkins.map((item) => item.id).sort(), [OWN_SERVICE_ID, MEMBER_SERVICE_ID].sort());
  assert.equal(res.body.checkins.filter((item) => item.ativo).length, 1);
});

test("Oficial e Master recebem serviços ativos e encerrados da unidade", async () => {
  const checkins = [
    { id: OWN_SERVICE_ID, viatura_id: "30000000-0000-4000-8000-000000000011", responsavel_id: ACTOR_ID, ativo: true, tipo_entrada: "inicio_servico", data_hora_inicio: "2026-12-18T12:00:00Z", km_inicial: 10 },
    { id: MEMBER_SERVICE_ID, viatura_id: "30000000-0000-4000-8000-000000000012", responsavel_id: THIRD_PARTY_ID, ativo: false, tipo_entrada: "inicio_servico", data_hora_inicio: "2026-12-17T12:00:00Z", km_inicial: 20 },
    { id: OTHER_SERVICE_ID, viatura_id: "30000000-0000-4000-8000-000000000013", responsavel_id: THIRD_PARTY_ID, ativo: false, tipo_entrada: "inicio_servico", data_hora_inicio: "2026-12-16T12:00:00Z", km_inicial: 30 },
  ];
  for (const role of ["oficial", "master"]) {
    const cookie = prepareFetch(role, async (url) => {
      if (url.pathname === "/rest/v1/viatura_checkins" && url.searchParams.get("select") === "*") {
        const ativo = url.searchParams.get("ativo");
        return Response.json(checkins.filter((item) => !ativo || item.ativo === (ativo === "eq.true")));
      }
      return Response.json([]);
    });
    const res = response();
    await viaturasHandler({ method: "GET", headers: { cookie }, query: { recurso: "checkins" } }, res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.checkins.map((item) => item.id).sort(), [OWN_SERVICE_ID, MEMBER_SERVICE_ID, OTHER_SERVICE_ID].sort());
  }
});

test("a consulta de participação e as listas de gestão paginam além de 500 serviços", async () => {
  const checkins = Array.from({ length: 501 }, (_, index) => ({
    id: `20000000-0000-4000-8000-${String(index + 1000).padStart(12, "0")}`,
    viatura_id: `30000000-0000-4000-8000-${String(index + 1000).padStart(12, "0")}`,
    responsavel_id: THIRD_PARTY_ID, ativo: false, tipo_entrada: "inicio_servico",
    data_hora_inicio: "2026-12-16T12:00:00Z", km_inicial: index,
  }));
  const porId = new Map(checkins.map((item) => [item.id, item]));
  for (const role of ["policial", "oficial", "master"]) {
    const cookie = prepareFetch(role, async (url) => {
      const offset = Number(url.searchParams.get("offset") || 0);
      const limit = Number(url.searchParams.get("limit") || 1000);
      if (url.pathname === "/rest/v1/viatura_checkin_efetivo" && url.searchParams.get("select") === "checkin_id") {
        assert.equal(url.searchParams.get("policial_id"), `eq.${ACTOR_ID}`);
        return Response.json(checkins.slice(offset, offset + limit).map(({ id }) => ({ checkin_id: id })));
      }
      if (url.pathname === "/rest/v1/viatura_checkins") {
        const select = url.searchParams.get("select");
        if (select === "id") return Response.json([]);
        if (select === "viatura_id, responsavel_id") return Response.json([]);
        if (select === "*") {
          const filtroId = url.searchParams.get("id");
          if (filtroId?.startsWith("in.(")) return Response.json(filtroId.slice(4, -1).split(",").map((id) => porId.get(id)).filter(Boolean));
          const ativos = url.searchParams.get("ativo");
          if (ativos === "eq.true") return Response.json([]);
          if (ativos === "eq.false") return Response.json(checkins.slice(offset, offset + limit));
        }
      }
      return Response.json([]);
    });
    const res = response();
    await viaturasHandler({ method: "GET", headers: { cookie }, query: { recurso: "checkins" } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.checkins.length, 501, `lista completa para ${role}`);
  }
});

test("consulta direta por ID permite participante e oculta serviço de não participante", async () => {
  let { cookie } = mockConsultaServicosPolicial();
  let res = response();
  await viaturasHandler({ method: "GET", headers: { cookie }, query: { recurso: "checkins", checkin_id: MEMBER_SERVICE_ID } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.checkins.map((item) => item.id), [MEMBER_SERVICE_ID]);

  ({ cookie } = mockConsultaServicosPolicial());
  res = response();
  await viaturasHandler({ method: "GET", headers: { cookie }, query: { recurso: "checkins", checkin_id: OTHER_SERVICE_ID } }, res);
  assert.equal(res.statusCode, 404);
});

test("policial não recebe fallback amplo quando falta a estrutura de participação", async () => {
  const cookie = prepareFetch("policial", async (url) => {
    if (url.pathname === "/rest/v1/viatura_checkin_efetivo") return Response.json({ code: "42P01" }, { status: 400 });
    return Response.json([]);
  });
  const res = response();
  await viaturasHandler({ method: "GET", headers: { cookie }, query: { recurso: "checkins" } }, res);
  assert.equal(res.statusCode, 503);
  assert.deepEqual(res.body, { error: "A consulta segura por participação ainda não está disponível. A estrutura da composição do serviço precisa ser aplicada." });
});

test("API também deriva o comandante da sessão ao encerrar serviço", async () => {
  let payloadRpc;
  const cookie = prepareFetch("policial", async (url, init) => {
    assert.equal(url.pathname, "/rest/v1/rpc/viatura_servico_saida_v1");
    payloadRpc = JSON.parse(init.body);
    return Response.json({ id: "20000000-0000-4000-8000-000000000001" });
  });
  const res = response();
  await viaturasHandler({ method: "POST", headers: { cookie }, query: { recurso: "checkins" }, body: {
    acao: "servico_saida", checkin_id: "20000000-0000-4000-8000-000000000001",
    comandante_id: THIRD_PARTY_ID, quilometragem: 125, observacoes: "",
  } }, res);
  assert.equal(res.statusCode, 201);
  assert.equal(payloadRpc.p_comandante_id, ACTOR_ID);
  assert.notEqual(payloadRpc.p_comandante_id, THIRD_PARTY_ID);
});
