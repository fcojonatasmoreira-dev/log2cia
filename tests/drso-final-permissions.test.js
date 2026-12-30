import test from "node:test";
import assert from "node:assert/strict";
import handler from "../server/api/drso/index.js";
import { criarSessao } from "../server/api/auth/_session.js";

const ids = {
  pessoa: "10000000-0000-4000-8000-000000000001",
  escala: "20000000-0000-4000-8000-000000000001",
  disponibilidade: "30000000-0000-4000-8000-000000000001",
};

async function chamarApi({ acao, posto = "Subtenente", role = "policial", dataServico = "2020-01-01" }) {
  const anterior = {
    fetch: globalThis.fetch,
    sessionSecret: process.env.SESSION_SECRET,
    supabaseUrl: process.env.SUPABASE_URL,
    serviceRole: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  const usuario = {
    id: ids.pessoa,
    role,
    drso_escalante: role === "p1",
    posto_graduacao: posto,
    modo_acesso: "administrativo",
    auth_version: 1,
    primeiro_acesso: false,
    credencial_provisionada: true,
    conta_suspensa: false,
  };
  const chamadas = [];
  process.env.SESSION_SECRET = "teste-local-sem-segredo-de-producao-0001";
  process.env.SUPABASE_URL = "http://supabase-fixture.local";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "fixture-service-role-key";
  const token = criarSessao(usuario);
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    chamadas.push(url.pathname);
    if (url.pathname === "/rest/v1/policiais") return new Response(JSON.stringify(usuario), { status: 200 });
    if (url.pathname === "/rest/v1/drso_escalas") return new Response(JSON.stringify({ id: ids.escala, data_servico: dataServico, status: "aberta" }), { status: 200 });
    if (url.pathname === "/rest/v1/drso_disponibilidades") return new Response(JSON.stringify({ id: ids.disponibilidade, data_servico: dataServico }), { status: 200 });
    if (url.pathname.startsWith("/rest/v1/rpc/")) throw new Error("RPC não deveria ser chamada depois do prazo.");
    throw new Error(`Chamada inesperada no fixture: ${url.pathname}`);
  };
  const req = {
    method: acao === "var_geral" || acao === "pre_var" ? "GET" : "POST",
    headers: { cookie: `log2cia_session=${token}` },
    query: { acao },
    body: acao === "retirar_voluntariado"
      ? { acao, escala_id: ids.escala }
      : { acao, disponibilidade_id: ids.disponibilidade },
  };
  const res = { status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  try {
    await handler(req, res);
    return { res, chamadas };
  } finally {
    globalThis.fetch = anterior.fetch;
    for (const [key, value] of [["SESSION_SECRET", anterior.sessionSecret], ["SUPABASE_URL", anterior.supabaseUrl], ["SUPABASE_SERVICE_ROLE_KEY", anterior.serviceRole]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
}

test("P1 subtenente não consulta VAR geral ou Pré-VAR administrativo por chamada direta", async () => {
  for (const acao of ["var_geral", "pre_var"]) {
    const { res, chamadas } = await chamarApi({ acao, role: "p1" });
    assert.equal(res.statusCode, 403);
    assert.equal(chamadas.length, 1, "nenhuma consulta de totais pode ocorrer após a validação da hierarquia");
  }
});

test("modo Policial recebe parcelas mensais das graduações permitidas sem totais de oficiais", async () => {
  const anterior = { fetch: globalThis.fetch, sessionSecret: process.env.SESSION_SECRET, supabaseUrl: process.env.SUPABASE_URL, serviceRole: process.env.SUPABASE_SERVICE_ROLE_KEY };
  const oficialId = "10000000-0000-4000-8000-000000000002";
  const usuario = { id: ids.pessoa, role: "policial", posto_graduacao: "Subtenente", modo_acesso: "policial", auth_version: 1, primeiro_acesso: false, credencial_provisionada: true, conta_suspensa: false };
  const policiais = [
    { ...usuario, nome_guerra: "SUBTENENTE SINTÉTICO", numeral: "001", matricula: "900001" },
    { id: oficialId, role: "policial", posto_graduacao: "Capitão", nome_guerra: "CAPITÃO SINTÉTICO", numeral: "002", matricula: "900002" },
  ];
  const escala = { id: ids.escala, data_servico: "2020-01-01", horario_inicio: "06:00", horario_fim: "12:00", status: "fechada" };
  const vinculos = policiais.map((policial) => ({ id: `vinculo-${policial.id}`, escala_id: escala.id, policial_id: policial.id, status: "selecionado", modalidade_servico: "VOLUNTARIA", realizacao_status: "PROGRAMADO" }));
  process.env.SESSION_SECRET = "teste-local-sem-segredo-de-producao-0001";
  process.env.SUPABASE_URL = "http://supabase-fixture.local";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "fixture-service-role-key";
  const token = criarSessao(usuario);
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname === "/rest/v1/policiais") return new Response(JSON.stringify(url.searchParams.has("id") ? usuario : policiais), { status: 200 });
    if (url.pathname === "/rest/v1/drso_escalas") return new Response(JSON.stringify([escala]), { status: 200 });
    if (url.pathname === "/rest/v1/drso_policiais_externos") return new Response("[]", { status: 200 });
    if (url.pathname === "/rest/v1/drso_voluntarios") return new Response(JSON.stringify(vinculos), { status: 200 });
    if (url.pathname === "/rest/v1/drso_disponibilidades" || url.pathname === "/rest/v1/drso_escalas_areas") return new Response("[]", { status: 200 });
    throw new Error(`Chamada inesperada no fixture: ${url.pathname}`);
  };
  const req = { method: "GET", headers: { cookie: `log2cia_session=${token}` }, query: { acao: "var_geral", mes: "2020-01" } };
  const res = { status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  try {
    await handler(req, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.pode_ver_totais_oficiais, false);
    assert.ok(res.body.resultado.some((linha) => linha.id === ids.pessoa));
    assert.ok(!res.body.resultado.some((linha) => linha.id === oficialId));
    const reqPainel = { ...req, query: { mes: "2020-01" } };
    const resPainel = { status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
    await handler(reqPainel, resPainel);
    assert.equal(resPainel.statusCode, 200);
    assert.equal(resPainel.body.permissoes.consultar_var, true, "a aba VAR geral deve ficar disponível no modo Policial");
    assert.equal(resPainel.body.permissoes.consultar_pre_var, false);
    const reqPreVar = { ...req, query: { acao: "pre_var", mes: "2020-01" } };
    const resPreVar = { status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
    await handler(reqPreVar, resPreVar);
    assert.equal(resPreVar.statusCode, 200, "o VAR do dia precisa da agregação Pré-VAR para compor as três colunas");
    assert.equal(resPreVar.body.pode_ver_totais_oficiais, false);
    assert.ok(resPreVar.body.resultado.some((linha) => linha.id === ids.pessoa));
    assert.ok(!resPreVar.body.resultado.some((linha) => linha.id === oficialId), "a API não pode incluir linhas de oficiais para Subtenente");
  } finally {
    globalThis.fetch = anterior.fetch;
    for (const [key, value] of [["SESSION_SECRET", anterior.sessionSecret], ["SUPABASE_URL", anterior.supabaseUrl], ["SUPABASE_SERVICE_ROLE_KEY", anterior.serviceRole]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test("API bloqueia retirada de voluntariado depois das 10h locais antes de chamar a RPC", async () => {
  const { res, chamadas } = await chamarApi({ acao: "retirar_voluntariado" });
  assert.equal(res.statusCode, 409);
  assert.match(res.body.error, /10h \(America\/Fortaleza\)/);
  assert.deepEqual(chamadas, ["/rest/v1/policiais", "/rest/v1/drso_escalas"]);
});

test("API bloqueia cancelamento de disponibilidade depois das 10h locais antes de chamar a RPC", async () => {
  const { res, chamadas } = await chamarApi({ acao: "disponibilidade_cancelar" });
  assert.equal(res.statusCode, 409);
  assert.match(res.body.error, /10h \(America\/Fortaleza\)/);
  assert.deepEqual(chamadas, ["/rest/v1/policiais", "/rest/v1/drso_disponibilidades"]);
});
