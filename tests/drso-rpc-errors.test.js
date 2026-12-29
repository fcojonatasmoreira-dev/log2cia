import test from "node:test";
import assert from "node:assert/strict";
import handler from "../server/api/drso/index.js";
import { criarSessao } from "../server/api/auth/_session.js";

const policial = {
  id: "10000000-0000-4000-8000-000000000001",
  nome_completo: "Teste Sintético",
  nome_guerra: "Teste",
  matricula: "000001",
  role: "policial",
  auth_version: 1,
  primeiro_acesso: false,
  credencial_provisionada: true,
  conta_suspensa: false,
};

async function executarComErroRpc(erro) {
  const anterior = {
    fetch: globalThis.fetch,
    sessionSecret: process.env.SESSION_SECRET,
    supabaseUrl: process.env.SUPABASE_URL,
    serviceRole: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  const chamadasRpc = [];
  process.env.SESSION_SECRET = "teste-local-sem-segredo-de-producao-0001";
  process.env.SUPABASE_URL = "http://supabase-fixture.local";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "fixture-service-role-key";
  const token = criarSessao(policial);
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    if (url.pathname === "/rest/v1/policiais") {
      return new Response(JSON.stringify(policial), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (url.pathname === "/rest/v1/rpc/registrar_drso_disponibilidades_v1") {
      chamadasRpc.push(JSON.parse(init.body));
      return erro
        ? new Response(JSON.stringify(erro), { status: erro.code === "PGRST202" ? 404 : 400, headers: { "content-type": "application/json" } })
        : new Response(JSON.stringify(["20000000-0000-4000-8000-000000000001"]), { status: 200, headers: { "content-type": "application/json" } });
    }
    throw new Error(`Chamada inesperada no fixture: ${url.pathname}`);
  };
  const req = {
    method: "POST",
    headers: { cookie: `log2cia_session=${token}` },
    body: {
      acao: "disponibilidades_registrar",
      data_servico: "2099-12-01",
      opcoes: [{ tipo_horario: "06_12_FEIRA", horario_inicio: "06:00", horario_fim: "12:00" }],
    },
  };
  const res = {
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  try {
    await handler(req, res);
    return { res, chamadasRpc };
  } finally {
    globalThis.fetch = anterior.fetch;
    for (const [key, value] of [["SESSION_SECRET", anterior.sessionSecret], ["SUPABASE_URL", anterior.supabaseUrl], ["SUPABASE_SERVICE_ROLE_KEY", anterior.serviceRole]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
}

test("integração isolada reproduz PGRST202 sem afirmar que a migration não foi aplicada", async () => {
  const { res, chamadasRpc } = await executarComErroRpc({
    code: "PGRST202",
    message: "Could not find the function public.registrar_drso_disponibilidades_v1 in the schema cache",
  });
  assert.equal(res.statusCode, 503);
  assert.match(res.body.error, /schema PostgREST consultado/);
  assert.match(res.body.error, /assinatura RPC/);
  assert.doesNotMatch(res.body.error, /migration.*precisa ser instalada/i);
  assert.deepEqual(Object.keys(chamadasRpc[0]).sort(), ["p_data_servico", "p_opcoes", "p_policial_externo_id", "p_policial_id"].sort());
  assert.equal(chamadasRpc[0].p_data_servico, "2099-12-01");
  assert.equal(chamadasRpc[0].p_opcoes[0].tipo_horario, "06_12_FEIRA");
});

test("integração isolada preserva a resposta 409 para o prazo de voluntariado encerrado", async () => {
  const { res } = await executarComErroRpc({ code: "P0001", message: "PRAZO_VOLUNTARIADO_ENCERRADO" });
  assert.equal(res.statusCode, 409);
  assert.match(res.body.error, /prazo de voluntariado.*encerrou às 10h/i);
});

test("integração isolada aceita a resposta da assinatura RPC esperada", async () => {
  const { res } = await executarComErroRpc(null);
  assert.equal(res.statusCode, 201);
  assert.deepEqual(res.body.disponibilidade_ids, ["20000000-0000-4000-8000-000000000001"]);
});
