import test from "node:test";
import assert from "node:assert/strict";
import {
  ehPerfilMaster,
  podeAcessarGestaoEfetivo,
  podeCadastrarPolicial,
  podeEditarCadastroPolicial,
  podeExcluirPolicial,
} from "../src/utils/policiaisPermissions.js";
import { modulosDashboard } from "../src/utils/dashboardAccess.js";
import { autorizarLeituraPoliciais } from "../server/api/policiais/index.js";
import handlerPoliciais from "../server/api/policiais/index.js";
import { criarSessao } from "../server/api/auth/_session.js";

test("P1 acessa Gestão de Efetivo e pode cadastrar e editar dados cadastrais", () => {
  const p1 = { role: "p1", modo_acesso: "administrativo" };
  assert.equal(podeAcessarGestaoEfetivo(p1), true);
  assert.equal(podeCadastrarPolicial(p1), true);
  assert.equal(podeEditarCadastroPolicial(p1, { role: "master" }), true);
  assert.equal(modulosDashboard(p1).some((item) => item.caminho === "/policiais"), true);
  assert.equal(autorizarLeituraPoliciais(p1, "gestao"), true);
});

test("P1 não pode excluir, enquanto as permissões anteriores de P4 e Master são preservadas", () => {
  assert.equal(podeExcluirPolicial({ role: "p1" }), false);
  assert.equal(podeExcluirPolicial({ role: "p4" }), false);
  assert.equal(podeExcluirPolicial({ role: "master" }), true);
  assert.equal(podeEditarCadastroPolicial({ role: "p4" }, { role: "p4" }), false);
  assert.equal(podeEditarCadastroPolicial({ role: "p4" }, { role: "policial" }), true);
  assert.equal(ehPerfilMaster({ is_master: true, role: "user" }), true);
});

test("a navegação não mostra Gestão de Efetivo no modo Policial", () => {
  const p1Policial = { role: "p1", modo_acesso: "policial" };
  assert.equal(modulosDashboard(p1Policial).some((item) => item.caminho === "/policiais"), false);
});

test("cadastro direto por P1 cria perfil policial sem reutilizar ID ou conceder acesso", async () => {
  const anterior = {
    fetch: globalThis.fetch,
    sessionSecret: process.env.SESSION_SECRET,
    supabaseUrl: process.env.SUPABASE_URL,
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  const chamadas = [];
  const atorId = "10000000-0000-4000-8000-000000000001";
  const idFornecido = "20000000-0000-4000-8000-000000000001";
  process.env.SESSION_SECRET = "synthetic-p1-gestao-efetivo-test-secret";
  process.env.SUPABASE_URL = "https://synthetic.invalid";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "synthetic-only-key";
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    const method = (init.method || "GET").toUpperCase();
    const payload = init.body ? JSON.parse(init.body) : null;
    chamadas.push({ path: url.pathname, method, payload });
    if (url.pathname === "/rest/v1/policiais" && method === "GET") {
      return Response.json({ id: atorId, role: "p1", auth_version: 0, credencial_provisionada: true, primeiro_acesso: false });
    }
    if (url.pathname === "/rest/v1/policiais" && method === "POST") {
      return Response.json({ ...payload, id: "30000000-0000-4000-8000-000000000001" });
    }
    return Response.json({ message: "synthetic unexpected request" }, { status: 404 });
  };
  const token = criarSessao({ id: atorId, auth_version: 0, role: "p1" });
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, setHeader() { return this; }, json(body) { this.body = body; return this; } };
  try {
    await handlerPoliciais({
      method: "POST",
      headers: { cookie: `log2cia_session=${token}` },
      body: {
        id: idFornecido,
        nome_completo: "POLICIAL SINTÉTICO",
        nome_guerra: "TESTE P1",
        matricula: "SYNTH-P1",
        role: "master",
        drso_escalante: true,
        primeiro_acesso: false,
        conta_suspensa: true,
        auth_version: 88,
        credencial_provisionada: true,
      },
    }, res);
    assert.equal(res.statusCode, 201);
    const insercao = chamadas.find((item) => item.method === "POST");
    assert.ok(insercao);
    const registro = Array.isArray(insercao.payload) ? insercao.payload[0] : insercao.payload;
    assert.equal(registro.role, "policial");
    assert.equal(registro.primeiro_acesso, true);
    assert.equal(registro.credencial_provisionada, false);
    assert.equal(registro.auth_version, 0);
    assert.equal(Object.hasOwn(registro, "id"), false);
    assert.equal(Object.hasOwn(registro, "drso_escalante"), false);
    assert.equal(Object.hasOwn(registro, "conta_suspensa"), false);
  } finally {
    globalThis.fetch = anterior.fetch;
    for (const [key, value] of Object.entries({ SESSION_SECRET: anterior.sessionSecret, SUPABASE_URL: anterior.supabaseUrl, SUPABASE_SERVICE_ROLE_KEY: anterior.serviceRoleKey })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
