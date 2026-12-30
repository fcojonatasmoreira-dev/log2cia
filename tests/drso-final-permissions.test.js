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

test("subtenente não consulta VAR geral ou pré-VAR por chamada direta à API", async () => {
  for (const perfil of [{ role: "policial" }, { role: "p1" }]) {
    for (const acao of ["var_geral", "pre_var"]) {
      const { res, chamadas } = await chamarApi({ acao, ...perfil });
      assert.equal(res.statusCode, 403);
      assert.equal(chamadas.length, 1, "nenhuma consulta de totais pode ocorrer após a validação da hierarquia");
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
