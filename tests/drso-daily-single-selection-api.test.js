import test from "node:test";
import assert from "node:assert/strict";
import handler from "../server/api/drso/index.js";
import { criarSessao } from "../server/api/auth/_session.js";

const ids = {
  escalante: "10000000-0000-4000-8000-000000000001",
  policial: "10000000-0000-4000-8000-000000000002",
  alvo: "20000000-0000-4000-8000-000000000001",
  conflito: "20000000-0000-4000-8000-000000000002",
  disponibilidade: "30000000-0000-4000-8000-000000000001",
};

async function chamarSelecao(acao, statusAlvo = "EM ATIVIDADE") {
  const anterior = {
    fetch: globalThis.fetch,
    sessionSecret: process.env.SESSION_SECRET,
    supabaseUrl: process.env.SUPABASE_URL,
    serviceRole: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  const chamadasRpc = [];
  const usuario = {
    id: ids.escalante, role: "p1", drso_escalante: true, posto_graduacao: "Capitão",
    modo_acesso: "administrativo", auth_version: 1, primeiro_acesso: false,
    credencial_provisionada: true, conta_suspensa: false,
  };
  process.env.SESSION_SECRET = "teste-local-drso-dupla-selecao-0001";
  process.env.SUPABASE_URL = "http://supabase-fixture.local";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "fixture-service-role-key";
  const token = criarSessao(usuario);
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    const params = url.searchParams;
    if (url.pathname === "/rest/v1/policiais") {
      if (params.get("id") === `eq.${ids.policial}`) return Response.json({ id: ids.policial, status: statusAlvo });
      return Response.json(usuario);
    }
    if (url.pathname === "/rest/v1/drso_policiais_externos") return Response.json(null);
    if (url.pathname === "/rest/v1/drso_escalas") {
      if (params.has("data_servico")) return Response.json([{ id: ids.conflito, local: "Outra DRSO", horario_inicio: "18:00", horario_fim: "22:00" }]);
      return Response.json({ id: ids.alvo, data_servico: "2099-12-01", status: "aberta" });
    }
    if (url.pathname === "/rest/v1/drso_voluntarios") {
      if (params.has("escala_id") && params.get("escala_id") === `eq.${ids.alvo}`) {
        return Response.json({ id: "40000000-0000-4000-8000-000000000001", escala_id: ids.alvo, policial_id: ids.policial, status: "voluntario" });
      }
      return Response.json([{ escala_id: ids.conflito }]);
    }
    if (url.pathname === "/rest/v1/drso_disponibilidades") {
      return Response.json({ id: ids.disponibilidade, policial_id: ids.policial, data_servico: "2099-12-01" });
    }
    if (url.pathname.startsWith("/rest/v1/rpc/")) {
      chamadasRpc.push(url.pathname);
      throw new Error("A seleção conflitante não deveria alcançar a RPC de escrita.");
    }
    throw new Error(`Chamada inesperada no fixture: ${url.pathname}`);
  };
  const res = { status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  try {
    const body = acao === "selecionar_disponibilidade"
      ? { acao, disponibilidade_id: ids.disponibilidade, escala_id: ids.alvo }
      : acao === "escalar_diretamente"
        ? { acao, escala_id: ids.alvo, policial_id: ids.policial, funcao: "Motorista" }
        : { acao, escala_id: ids.alvo, policial_id: ids.policial, selecionar: true };
    await handler({ method: "POST", headers: { cookie: `log2cia_session=${token}` }, body }, res);
    return { res, chamadasRpc };
  } finally {
    globalThis.fetch = anterior.fetch;
    for (const [key, value] of [["SESSION_SECRET", anterior.sessionSecret], ["SUPABASE_URL", anterior.supabaseUrl], ["SUPABASE_SERVICE_ROLE_KEY", anterior.serviceRole]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
}

test("API bloqueia segunda escala DRSO do dia por voluntário, disponibilidade e inclusão direta", async () => {
  for (const acao of ["selecionar_voluntario", "selecionar_disponibilidade", "escalar_diretamente"]) {
    const { res, chamadasRpc } = await chamarSelecao(acao);
    assert.equal(res.statusCode, 409, acao);
    assert.match(res.body.error, /já está escalado em outra DRSO nesta data/i, acao);
    assert.deepEqual(chamadasRpc, [], `${acao} deve bloquear antes da RPC`);
  }
});

test("API bloqueia policial transferido na seleção por disponibilidade e inclusão direta", async () => {
  for (const acao of ["selecionar_disponibilidade", "escalar_diretamente"]) {
    const { res, chamadasRpc } = await chamarSelecao(acao, "TRANSFERIDO");
    assert.equal(res.statusCode, 409, acao);
    assert.match(res.body.error, /transferidos|fora de atividade/i, acao);
    assert.deepEqual(chamadasRpc, [], `${acao} deve bloquear antes da RPC`);
  }
});
