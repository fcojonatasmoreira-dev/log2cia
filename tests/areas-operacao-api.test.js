import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { criarSessao } from "../server/api/auth/_session.js";
import areasHandler from "../server/api/viaturas/index.js";

const oldEnv = Object.fromEntries(["SESSION_SECRET", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"].map((key) => [key, process.env[key]]));
const oldFetch = globalThis.fetch;
const sessionSecret = "areas-operacao-api-synthetic-test-secret-32-bytes";
function response() { return { statusCode: 200, status(code) { this.statusCode = code; return this; }, setHeader(name, value) { this[name] = value; return this; }, json(body) { this.body = body; return this; } }; }
function requestFor(role, method, body = {}) {
  const token = criarSessao({ id: `synthetic-${role}`, role, auth_version: 1 });
  return { method, headers: { cookie: `log2cia_session=${token}` }, query: { recurso: "areas-operacao" }, body };
}
function configure(role, calls) {
  process.env.SESSION_SECRET = sessionSecret;
  process.env.SUPABASE_URL = "https://synthetic.invalid";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "synthetic-only-key";
  globalThis.fetch = async (input) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    calls.push({ path: url.pathname, method: typeof input === "string" ? "GET" : input.method });
    if (url.pathname.endsWith("/policiais")) return Response.json({ id: `synthetic-${role}`, role, auth_version: 1, credencial_provisionada: true, primeiro_acesso: false });
    return Response.json([]);
  };
}
afterEach(() => {
  globalThis.fetch = oldFetch;
  for (const [key, value] of Object.entries(oldEnv)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
});

test("policial não consegue iniciar importação e não consulta tabelas de áreas", async () => {
  const calls = []; configure("policial", calls);
  const res = response();
  await areasHandler(requestFor("policial", "POST", { acao: "preparar_importacao_geografica" }), res);
  assert.equal(res.statusCode, 403);
  assert.deepEqual(calls.map((item) => item.path), ["/rest/v1/policiais"]);
});

test("perfil de gestão pode preparar prévia sintética sem executar gravações", async () => {
  const calls = []; configure("oficial", calls);
  const text = '<kml><Document><Placemark><name>Área exemplo</name><Polygon><outerBoundaryIs><LinearRing><coordinates>-38,-3 -37,-3 -37,-2 -38,-3</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark></Document></kml>';
  const res = response();
  await areasHandler(requestFor("oficial", "POST", { acao: "preparar_importacao_geografica", nome_arquivo: "synthetic.kml", conteudo_base64: Buffer.from(text).toString("base64") }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.feicoes.length, 1);
  assert.equal(res.body.feicoes[0].geometria_geojson.type, "Polygon");
  assert.deepEqual(calls.filter((item) => item.method !== "GET"), []);
  assert.ok(calls.some((item) => item.path.endsWith("/macroareas_operacao")));
  assert.ok(calls.some((item) => item.path.endsWith("/microareas_operacao")));
});
