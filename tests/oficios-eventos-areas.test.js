import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { criarSessao } from "../server/api/auth/_session.js";
import handler from "../server/api/oficios.js";

const fetchOriginal = globalThis.fetch;
const envOriginal = {
  SESSION_SECRET: process.env.SESSION_SECRET,
  SUPABASE_URL: process.env.SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
};
const secret = "eventos-areas-test-secret-com-mais-de-32-caracteres";
const eventoId = "e15a4226-8ec3-4f5e-a94e-8e9c2d7898f5";
const macroareaId = "8a7c4e4b-f027-4a22-b792-5b86377cf2bc";
const p1Id = "d8810378-60bc-450a-ae3d-8408f85f2c04";

function resposta() {
  return {
    headers: {},
    status(code) { this.statusCode = code; return this; },
    setHeader(name, value) { this.headers[name] = value; return this; },
    json(body) { this.body = body; return this; },
  };
}

function json(data, status = 200) {
  return Response.json(data, { status });
}

function cookie(id = p1Id) {
  const token = criarSessao({ id, auth_version: 0 });
  return `log2cia_session=${token}`;
}

function policial(role, id = p1Id) {
  return { id, auth_version: 0, role, primeiro_acesso: false, credencial_provisionada: true };
}

beforeEach(() => {
  process.env.SESSION_SECRET = secret;
  process.env.SUPABASE_URL = "https://supabase.mock.invalid";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-only";
});

afterEach(() => {
  globalThis.fetch = fetchOriginal;
  for (const [name, value] of Object.entries(envOriginal)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

test("P1 indica macroárea ativa; ator vem da sessão e a RPC recebe somente UUID", async () => {
  let rpcPayload;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    const tabela = url.pathname.split("/").at(-1);
    const metodo = (init.method || "GET").toUpperCase();
    if (tabela === "policiais") return json(policial("p1"));
    if (tabela === "solicitacoes_eventos") return json({ id: eventoId });
    if (tabela === "macroareas_operacao") return json({ id: macroareaId });
    if (tabela === "solicitacao_evento_definir_area" && metodo === "POST") {
      rpcPayload = JSON.parse(init.body);
      return json({ id: eventoId, macroarea_responsavel_id: macroareaId });
    }
    return json({ message: "unexpected synthetic request" }, 404);
  };

  const res = resposta();
  await handler({
    method: "PATCH",
    headers: { cookie: cookie() },
    query: { recurso: "eventos" },
    body: { acao: "area", evento_id: eventoId, macroarea_id: macroareaId, usuario_id: "untrusted-body-id", p_usuario_id: "also-untrusted" },
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(rpcPayload.p_evento_id, eventoId);
  assert.equal(rpcPayload.p_macroarea_id, macroareaId);
  assert.equal(rpcPayload.p_usuario_id, p1Id);
});

test("área inativa ou inexistente é rejeitada sem chamar a RPC", async () => {
  let rpcChamadas = 0;
  globalThis.fetch = async (input) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    const tabela = url.pathname.split("/").at(-1);
    if (tabela === "policiais") return json(policial("p1"));
    if (tabela === "solicitacoes_eventos") return json({ id: eventoId });
    if (tabela === "macroareas_operacao") return json(null);
    if (tabela === "solicitacao_evento_definir_area") rpcChamadas += 1;
    return json([], 404);
  };

  const res = resposta();
  await handler({
    method: "PATCH",
    headers: { cookie: cookie() },
    query: { recurso: "eventos" },
    body: { acao: "area", evento_id: eventoId, macroarea_id: macroareaId },
  }, res);

  assert.equal(res.statusCode, 400);
  assert.equal(rpcChamadas, 0);
});

test("bloqueia macroárea desativada entre preflight e RPC", async () => {
  globalThis.fetch = async (input) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    const tabela = url.pathname.split("/").at(-1);
    if (tabela === "policiais") return json(policial("p1"));
    if (tabela === "solicitacoes_eventos") return json({ id: eventoId });
    if (tabela === "macroareas_operacao") return json({ id: macroareaId });
    if (tabela === "solicitacao_evento_definir_area") {
      return json({ code: "P0001", message: "MACROAREA_EVENTO_INATIVA" }, 400);
    }
    return json([], 404);
  };

  const res = resposta();
  await handler({
    method: "PATCH",
    headers: { cookie: cookie() },
    query: { recurso: "eventos" },
    body: { acao: "area", evento_id: eventoId, macroarea_id: macroareaId },
  }, res);

  assert.equal(res.statusCode, 409);
  assert.match(res.body.error, /desativada durante a operação/);
});

test("Oficial continua sem permissão para indicar área", async () => {
  let leituraEvento = false;
  globalThis.fetch = async (input) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    const tabela = url.pathname.split("/").at(-1);
    if (tabela === "policiais") return json(policial("oficial"));
    if (tabela === "solicitacoes_eventos") leituraEvento = true;
    return json([], 404);
  };

  const res = resposta();
  await handler({
    method: "PATCH",
    headers: { cookie: cookie() },
    query: { recurso: "eventos" },
    body: { acao: "area", evento_id: eventoId, macroarea_id: macroareaId },
  }, res);

  assert.equal(res.statusCode, 403);
  assert.equal(leituraEvento, false);
});

test("GET devolve histórico sintético com responsável e horário", async () => {
  const ator = { ...policial("p1", p1Id), nome_guerra: "P1 Teste", posto_graduacao: "CAP PM", numeral: "901" };
  const registro = {
    id: "e024512e-d933-4d12-a614-6e6e7050d3ab", evento_id: eventoId,
    macroarea_id: macroareaId, macroarea_nome: "Macroárea sintética",
    registrado_por: p1Id, created_at: "2026-12-17T15:00:00.000Z",
  };
  globalThis.fetch = async (input) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    const tabela = url.pathname.split("/").at(-1);
    if (tabela === "policiais") return url.searchParams.get("id")?.includes(p1Id) ? json([ator]) : json(ator);
    if (tabela === "solicitacoes_eventos") return json([{
      id: eventoId, macroarea_responsavel_id: macroareaId,
      estante_id: null, oficio_path: null, opo_pdf_path: null,
      created_at: "2026-12-17T14:00:00.000Z", interacoes: [],
    }]);
    if (tabela === "solicitacao_evento_anexos" || tabela === "solicitacao_evento_interacoes" || tabela === "arquivos_estantes" || tabela === "oficios") return json([]);
    if (tabela === "solicitacao_evento_areas_historico") return json([registro]);
    return json([], 404);
  };

  const res = resposta();
  await handler({ method: "GET", headers: { cookie: cookie() }, query: { recurso: "eventos" } }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.eventos[0].historico_areas[0].macroarea_id, macroareaId);
  assert.equal(res.body.eventos[0].historico_areas[0].policial.nome_guerra, "P1 Teste");
  assert.equal(res.body.eventos[0].historico_areas[0].created_at, registro.created_at);
});

test("interface usa área e preserva indicação de equipe legada", () => {
  const page = readFileSync(new URL("../src/pages/Eventos.jsx", import.meta.url), "utf8");
  assert.match(page, /Indicar área responsável/);
  assert.match(page, /Registrar área/);
  assert.match(page, /Equipe registrada anteriormente/);
  assert.match(page, /macroareas\.filter\(\(item\) => item\.ativa\)/);
  assert.doesNotMatch(page, /Indicar equipe responsável|Registrar equipe/);
});
