import test from "node:test";
import assert from "node:assert/strict";
import handler from "../server/api/policiais/[id].js";
import { criarSessao } from "../server/api/auth/_session.js";

const ATOR_ID = "10000000-0000-4000-8000-000000000001";
const ALVO_ID = "10000000-0000-4000-8000-000000000002";
const MATRICULA = "SYNTH-002";
const oldEnv = Object.fromEntries(["SESSION_SECRET", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"].map((key) => [key, process.env[key]]));
const oldFetch = globalThis.fetch;

function resposta() {
  return { statusCode: 200, status(code) { this.statusCode = code; return this; }, setHeader() { return this; }, json(body) { this.body = body; return this; } };
}

async function executar({ postoAtual = "1º SARGENTO", body, perfil = "master", idAlvo = ALVO_ID }) {
  process.env.SESSION_SECRET = "synthetic-graduacao-api-test-secret-32-bytes";
  process.env.SUPABASE_URL = "https://synthetic.invalid";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "synthetic-only-key";
  const chamadas = [];
  let alvo = { id: ALVO_ID, role: "policial", posto_graduacao: postoAtual, numeral: "42", matricula: MATRICULA, nome_guerra: "TESTE", unidade: "SINTETICA", status: "EM ATIVIDADE", senha: "HASH-SINTETICO", auth_version: 7, credencial_provisionada: true };
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    const method = (init.method || "GET").toUpperCase();
    const payload = init.body ? JSON.parse(init.body) : null;
    chamadas.push({ path: url.pathname, method, select: url.searchParams.get("select"), payload });
    if (url.pathname === "/rest/v1/policiais" && method === "GET" && url.searchParams.get("select") === "*") {
      return Response.json({ id: ATOR_ID, role: perfil, is_master: perfil === "master", posto_graduacao: postoAtual, auth_version: 0, credencial_provisionada: true, primeiro_acesso: false });
    }
    if (url.pathname === "/rest/v1/policiais" && method === "GET") return Response.json({ ...alvo });
    if (url.pathname === "/rest/v1/policiais" && method === "PATCH") {
      alvo = { ...alvo, ...payload };
      return Response.json(alvo);
    }
    return Response.json({ message: `Chamada sintética inesperada: ${method}` }, { status: 404 });
  };
  const token = criarSessao({ id: ATOR_ID, auth_version: 0, role: perfil });
  const req = { method: "PATCH", headers: { cookie: `log2cia_session=${token}` }, query: { id: idAlvo }, body };
  const res = resposta();
  try {
    await handler(req, res);
    return { status: res.statusCode, body: res.body, chamadas };
  } finally {
    globalThis.fetch = oldFetch;
    for (const [key, value] of Object.entries(oldEnv)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
}

async function executarExclusao({ perfil = "master", codigoErro = "23503" } = {}) {
  process.env.SESSION_SECRET = "synthetic-delete-api-test-secret-32-bytes";
  process.env.SUPABASE_URL = "https://synthetic.invalid";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "synthetic-only-key";
  const chamadas = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    const method = (init.method || "GET").toUpperCase();
    chamadas.push({ path: url.pathname, method });
    if (url.pathname === "/rest/v1/policiais" && method === "GET" && url.searchParams.get("select") === "*") {
      return Response.json({ id: ATOR_ID, role: perfil, is_master: perfil === "master", auth_version: 0, credencial_provisionada: true, primeiro_acesso: false });
    }
    if (url.pathname === "/rest/v1/policiais" && method === "DELETE") {
      return Response.json({ code: codigoErro, message: "synthetic foreign key restriction" }, { status: 409 });
    }
    return Response.json({ message: "synthetic unexpected request" }, { status: 404 });
  };
  const token = criarSessao({ id: ATOR_ID, auth_version: 0, role: perfil });
  const req = { method: "DELETE", headers: { cookie: `log2cia_session=${token}` }, query: { id: ALVO_ID } };
  const res = resposta();
  try {
    await handler(req, res);
    return { status: res.statusCode, body: res.body, chamadas };
  } finally {
    globalThis.fetch = oldFetch;
    for (const [key, value] of Object.entries(oldEnv)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
}

test("exclusão de policial vinculada retorna conflito e orienta suspensão preservando histórico", async () => {
  const resultado = await executarExclusao({ perfil: "master" });
  assert.equal(resultado.status, 409);
  assert.match(resultado.body.error, /vínculos históricos/);
  assert.match(resultado.body.error, /TRANSFERIDO/);
  assert.doesNotMatch(resultado.body.error, /AGREGADO/);
  assert.match(resultado.body.error, /Painel Master/);
  assert.equal(resultado.chamadas.some((call) => call.method === "DELETE"), true);
});

test("P1 continua sem autorização para exclusão de policial", async () => {
  const resultado = await executarExclusao({ perfil: "p1" });
  assert.equal(resultado.status, 403);
  assert.equal(resultado.chamadas.some((call) => call.method === "DELETE"), false);
});

test("P1 pode atualizar dados funcionais, sem alterar privilégios ou conta", async () => {
  const resultado = await executar({ perfil: "p1", body: {
    posto_graduacao: "CABO",
    status: "TRANSFERIDO",
    role: "master",
    drso_escalante: true,
    conta_suspensa: true,
    auth_version: 999,
    credencial_provisionada: true,
  } });
  assert.equal(resultado.status, 200);
  const atualizacao = resultado.chamadas.find((call) => call.method === "PATCH");
  assert.equal(atualizacao.payload.posto_graduacao, "CABO");
  assert.equal(atualizacao.payload.status, "TRANSFERIDO");
  for (const campo of ["role", "drso_escalante", "conta_suspensa", "auth_version", "credencial_provisionada"]) {
    assert.equal(Object.hasOwn(atualizacao.payload, campo), false, `${campo} não pode ser alterado pelo P1`);
  }
});

test("P1 não pode alterar a própria graduação para ampliar a hierarquia no modo Policial", async () => {
  for (const idAlvo of [ATOR_ID, ATOR_ID.toUpperCase()]) {
    const resultado = await executar({ perfil: "p1", postoAtual: "CABO", idAlvo, body: { posto_graduacao: "CAPITÃO", numeral: null } });
    assert.equal(resultado.status, 403);
    assert.match(resultado.body.error, /próprio posto ou graduação/);
    assert.equal(resultado.chamadas.some((call) => call.method === "PATCH"), false);
  }
});

test("perfil autorizado pode transferir e reintegrar sem alterar o perfil de acesso", async () => {
  const transferir = await executar({ perfil: "p4", body: { status: "TRANSFERIDO" } });
  assert.equal(transferir.status, 200);
  assert.equal(transferir.chamadas.find((call) => call.method === "PATCH").payload.status, "TRANSFERIDO");

  const reintegrar = await executar({ perfil: "p4", body: { status: "EM ATIVIDADE" } });
  assert.equal(reintegrar.status, 200);
  assert.equal(reintegrar.chamadas.find((call) => call.method === "PATCH").payload.status, "EM ATIVIDADE");
});

test("promoção de 1º Sargento para Subtenente aceita null e preserva identidade e perfil", async () => {
  const resultado = await executar({ body: {
    posto_graduacao: "SUBTENENTE", numeral: null, matricula: MATRICULA,
    nome_guerra: "TESTE", role: "policial",
  } });
  assert.equal(resultado.status, 200);
  const atualizacao = resultado.chamadas.find((call) => call.method === "PATCH");
  assert.ok(atualizacao);
  assert.equal(atualizacao.payload.posto_graduacao, "SUBTENENTE");
  assert.equal(atualizacao.payload.numeral, null);
  assert.equal(atualizacao.payload.matricula, MATRICULA);
  assert.equal(Object.hasOwn(atualizacao.payload, "id"), false);
  assert.equal(Object.hasOwn(atualizacao.payload, "role"), false);
  assert.equal(Object.hasOwn(atualizacao.payload, "senha"), false);
  assert.equal(Object.hasOwn(atualizacao.payload, "auth_version"), false);
  assert.equal(Object.hasOwn(atualizacao.payload, "credencial_provisionada"), false);
  assert.equal(resultado.body.policial.id, ALVO_ID);
  assert.equal(resultado.body.policial.matricula, MATRICULA);
  assert.equal(resultado.body.policial.role, "policial");
  assert.equal(Object.hasOwn(resultado.body.policial, "senha"), false);
});

test("outras transições para graduações sem numeral mantêm a regra existente", async (t) => {
  for (const posto of ["ASPIRANTE", "2º TENENTE", "1º TENENTE", "CAPITÃO", "MAJOR", "TENENTE CORONEL", "CORONEL"]) {
    await t.test(`aceita null em ${posto}`, async () => {
      const resultado = await executar({ body: { posto_graduacao: posto, numeral: null } });
      assert.equal(resultado.status, 200);
      assert.equal(resultado.chamadas.find((call) => call.method === "PATCH").payload.numeral, null);
    });
  }
});

test("mudança entre praças preserva numeral informado", async () => {
  const resultado = await executar({ postoAtual: "SOLDADO", body: { posto_graduacao: "CABO", numeral: "0042" } });
  assert.equal(resultado.status, 200);
  assert.equal(resultado.chamadas.find((call) => call.method === "PATCH").payload.numeral, "0042");
});

test("PATCH apenas da graduação sem numeral limpa o numeral conforme a regra do formulário", async () => {
  const resultado = await executar({ body: { posto_graduacao: "SUBTENENTE" } });
  assert.equal(resultado.status, 200);
  assert.equal(resultado.chamadas.find((call) => call.method === "PATCH").payload.numeral, null);
});

test("não permite limpar numeral de graduação que o utiliza nem atribuir numeral a Subtenente", async () => {
  const limparPraça = await executar({ body: { numeral: null } });
  assert.equal(limparPraça.status, 400);
  assert.equal(limparPraça.chamadas.some((call) => call.method === "PATCH"), false);

  const atribuirSubtenente = await executar({ body: { posto_graduacao: "SUBTENENTE", numeral: "42" } });
  assert.equal(atribuirSubtenente.status, 400);
  assert.equal(atribuirSubtenente.chamadas.some((call) => call.method === "PATCH"), false);
});

test("não altera automaticamente o perfil de acesso", async () => {
  const resultado = await executar({ body: { posto_graduacao: "SUBTENENTE", numeral: null, role: "policial" } });
  assert.equal(resultado.status, 200);
  assert.equal(resultado.chamadas.find((call) => call.method === "PATCH").payload.role, undefined);

  const tentativaDeTroca = await executar({ body: { posto_graduacao: "SUBTENENTE", numeral: null, role: "p1" } });
  assert.equal(tentativaDeTroca.status, 409);
  assert.equal(tentativaDeTroca.chamadas.some((call) => call.method === "PATCH"), false);
});
