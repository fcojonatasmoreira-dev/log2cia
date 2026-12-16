import test from "node:test";
import assert from "node:assert/strict";
import handler from "../server/api/banco-horas/index.js";
import { criarSessao, lerSessao, trocarModoSessao } from "../server/api/auth/_session.js";
import { podeAcessarNovaInsercaoBancoHoras, telaBancoHoras } from "../src/utils/bancoHorasAccess.js";

test("seleção da tela do Banco de Horas respeita modo e perfil efetivos", () => {
  const policial = { role: "policial", modo_acesso: "policial", modos_disponiveis: ["policial"] };
  assert.equal(telaBancoHoras(policial), "pessoal");

  for (const role of ["master", "p1", "p4", "armeiro", "permanente"]) {
    assert.equal(telaBancoHoras({ role, modo_acesso: "policial", modos_disponiveis: ["administrativo", "policial"] }), "pessoal", `${role} no Modo Policial`);
  }

  for (const role of ["master", "p1", "oficial"]) {
    assert.equal(telaBancoHoras({ role, modo_acesso: "administrativo", modos_disponiveis: ["administrativo"] }), "gestao", `${role} no Modo Administrativo`);
  }

  assert.equal(telaBancoHoras({ role: "oficial", modo_acesso: "policial", modos_disponiveis: ["administrativo"] }), "indisponivel");
  assert.equal(telaBancoHoras({ role: "p4", modo_acesso: "administrativo", modos_disponiveis: ["administrativo", "policial"] }), "indisponivel");
  assert.equal(telaBancoHoras({ role: "master" }), "gestao", "mantém sessão legada sem modo explícito");
  assert.equal(telaBancoHoras({ role: "policial" }), "pessoal", "mantém comportamento do policial comum legado");
});

test("rota de nova inserção fica restrita à gestão autorizada", () => {
  assert.equal(podeAcessarNovaInsercaoBancoHoras({ role: "master", modo_acesso: "administrativo" }), true);
  assert.equal(podeAcessarNovaInsercaoBancoHoras({ role: "p1", modo_acesso: "administrativo" }), true);
  assert.equal(podeAcessarNovaInsercaoBancoHoras({ role: "master", modo_acesso: "policial" }), false);
  assert.equal(podeAcessarNovaInsercaoBancoHoras({ role: "oficial", modo_acesso: "administrativo" }), false);
  assert.equal(podeAcessarNovaInsercaoBancoHoras({ role: "p1" }), true, "mantém compatibilidade da sessão legada");
});

function resposta() {
  return {
    statusCode: 200,
    status(codigo) { this.statusCode = codigo; return this; },
    json(body) { this.body = body; return this; },
  };
}

async function executar({ role, modo = null, method, body = {}, query = {}, actorId = "ator-1", movimentacoesTeste = [], auditoriaTeste = [] }) {
  const anterior = {
    fetch: globalThis.fetch,
    sessionSecret: process.env.SESSION_SECRET,
    supabaseUrl: process.env.SUPABASE_URL,
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  const chamadas = [];
  process.env.SESSION_SECRET = "segredo-de-teste-com-comprimento-superior-a-32-caracteres";
  process.env.SUPABASE_URL = "https://supabase.mock.invalid";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test-only";
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    const metodo = (init.method || "GET").toUpperCase();
    chamadas.push({
      path: url.pathname,
      metodo,
      search: url.searchParams,
      body: typeof init.body === "string" ? JSON.parse(init.body) : null,
    });

    if (url.pathname === "/rest/v1/policiais") {
      return Response.json({
        id: actorId,
        auth_version: 0,
        role,
        credencial_provisionada: true,
        primeiro_acesso: false,
      });
    }

    if (url.pathname.startsWith("/rest/v1/rpc/")) {
      return Response.json({ id: "resultado-1" });
    }

    if (url.pathname === "/rest/v1/banco_horas_movimentacoes_auditoria") {
      return Response.json(auditoriaTeste);
    }

    if (url.pathname === "/rest/v1/banco_horas_movimentacoes") {
      if (metodo === "GET") return Response.json(movimentacoesTeste);
      return Response.json({ id: "movimentacao-1" });
    }

    if (url.pathname === "/rest/v1/banco_horas_solicitacoes") {
      return Response.json([{ id: "dispensa-1", tipo: "dispensa", status: "deferida" }]);
    }

    if (url.pathname === "/rest/v1/banco_horas_solicitacao_anexos") {
      return Response.json([]);
    }

    return Response.json({ message: "Requisição inesperada no teste." }, { status: 404 });
  };

  const tokenBase = criarSessao({ id: actorId, role, auth_version: 0 });
  const token = modo ? trocarModoSessao(lerSessao({ headers: { cookie: `log2cia_session=${tokenBase}` } }), modo) : tokenBase;
  const req = {
    method,
    query,
    body,
    headers: {
      cookie: `log2cia_session=${token}`,
    },
  };
  const res = resposta();

  try {
    await handler(req, res);
    return { status: res.statusCode, body: res.body, chamadas };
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

test("solicitação pessoal do Banco de Horas exige modo Policial também na API", async () => {
  const body = { tipo: "dispensa", origem_dispensa: "banco_horas", horas_solicitadas: 4,
    data_servico: "2026-12-01", turno: "A", justificativa: "Necessidade de serviço" };
  const administrativo = await executar({ role: "master", method: "POST", body });
  assert.equal(administrativo.status, 403);
  assert.equal(administrativo.chamadas.some(({ path }) => path === "/rest/v1/banco_horas_solicitacoes"), false);

  const policial = await executar({ role: "master", modo: "policial", method: "POST", body });
  assert.equal(policial.status, 201);
  assert.ok(policial.chamadas.some(({ path }) => path === "/rest/v1/banco_horas_solicitacoes"));
});

test("API aceita dispensa no turno OUTRO com descrição quando há folga disponível", async () => {
  const resultado = await executar({
    role: "policial",
    modo: "policial",
    method: "POST",
    body: {
      tipo: "dispensa",
      origem_dispensa: "folga",
      horas_solicitadas: 12,
      data_servico: "2026-12-06",
      turno: "OUTRO",
      turno_descricao: "ahf",
      justificativa: "teste",
    },
    movimentacoesTeste: [{ tipo: "concessao_folga", quantidade_folgas: 1 }],
  });

  assert.equal(resultado.status, 201);
  const consultaFolgas = resultado.chamadas.find(({ path, metodo }) => path === "/rest/v1/banco_horas_movimentacoes" && metodo === "GET");
  assert.equal(consultaFolgas.search.get("policial_id"), "eq.ator-1");
  const insercao = resultado.chamadas.find(({ path, metodo }) => path === "/rest/v1/banco_horas_solicitacoes" && metodo === "POST");
  assert.equal(insercao.body.turno, "OUTRO");
  assert.equal(insercao.body.turno_descricao, "ahf");
  assert.equal(insercao.body.origem_dispensa, "folga");
});

test("API continua recusando dispensa por folga sem saldo disponível", async () => {
  const resultado = await executar({
    role: "policial",
    modo: "policial",
    method: "POST",
    body: {
      tipo: "dispensa",
      origem_dispensa: "folga",
      horas_solicitadas: 12,
      data_servico: "2026-12-06",
      turno: "OUTRO",
      turno_descricao: "ahf",
      justificativa: "teste",
    },
  });

  assert.equal(resultado.status, 409);
  assert.equal(resultado.chamadas.some(({ path, metodo }) => path === "/rest/v1/banco_horas_solicitacoes" && metodo === "POST"), false);
});

const acoesGestao = [
  {
    nome: "crédito de horas",
    method: "POST",
    body: { acao: "movimentar", policial_id: "policial-2", tipo: "credito", horas: 4, descricao: "Registro de teste", turno: "A" },
    escrita: "/rest/v1/rpc/registrar_movimentacao_banco_horas_audit_v1",
  },
  {
    nome: "utilização de horas por débito",
    method: "POST",
    body: { acao: "movimentar", policial_id: "policial-2", tipo: "debito", horas: 4, descricao: "Registro de teste", turno: "A" },
    escrita: "/rest/v1/rpc/registrar_movimentacao_banco_horas_audit_v1",
  },
  {
    nome: "concessão de folga",
    method: "POST",
    body: { acao: "conceder_folga", policial_id: "policial-2", quantidade_folgas: 1, descricao: "Registro de teste" },
    escrita: "/rest/v1/rpc/conceder_folga_banco_horas_audit_v1",
  },
  {
    nome: "utilização de folga",
    method: "POST",
    body: { acao: "utilizar_folga", policial_id: "policial-2", data_referencia: "2026-11-15", turno: "A", descricao: "Registro de teste" },
    escrita: "/rest/v1/rpc/utilizar_folga_banco_horas_audit_v1",
  },
  {
    nome: "edição de movimentação",
    method: "PATCH",
    body: { acao: "editar_movimentacao", movimentacao_id: "movimentacao-1", tipo: "credito", horas: 4, descricao: "Editado", turno: "A" },
    escrita: "/rest/v1/rpc/editar_movimentacao_banco_horas_audit_v1",
  },
  {
    nome: "exclusão de movimentação",
    method: "DELETE",
    body: { movimentacao_id: "movimentacao-1" },
    escrita: "/rest/v1/rpc/excluir_movimentacao_banco_horas_audit_v1",
  },
  {
    nome: "análise de solicitação",
    method: "PATCH",
    body: { solicitacao_id: "solicitacao-1", status: "deferida", parecer: "Aprovada" },
    escrita: "/rest/v1/rpc/analisar_solicitacao_banco_horas_v3",
  },
];

test("P1 executa as operações de gestão de Banco de Horas previstas no handler", async () => {
  for (const acao of acoesGestao) {
    const resultado = await executar({ role: "p1", ...acao });
    assert.ok([200, 201].includes(resultado.status), `${acao.nome}: ${resultado.body?.error}`);
    assert.ok(resultado.chamadas.some(({ path }) => path === acao.escrita), acao.nome);
  }
});

test("Master e Oficial preservam os limites de escrita existentes", async () => {
  for (const acao of acoesGestao) {
    const master = await executar({ role: "master", ...acao });
    assert.ok([200, 201].includes(master.status), `Master / ${acao.nome}`);

    const oficial = await executar({ role: "oficial", ...acao });
    const oficialPodeExecutar = ["exclusão de movimentação", "análise de solicitação"].includes(acao.nome);
    assert.equal(oficial.status === 200 || oficial.status === 201, oficialPodeExecutar, `Oficial / ${acao.nome}`);
    if (!oficialPodeExecutar) {
      assert.equal(oficial.chamadas.some(({ path }) => path === acao.escrita), false, acao.nome);
    }
  }
});

test("P4 não recebe permissões de gestão de Banco de Horas", async () => {
  for (const acao of acoesGestao) {
    const resultado = await executar({ role: "p4", ...acao });
    assert.equal(resultado.status, 403, acao.nome);
    assert.equal(resultado.chamadas.some(({ path }) => path === acao.escrita), false, acao.nome);
  }
});

test("histórico de movimentações é acessível somente ao Master", async () => {
  const master = await executar({ role: "master", method: "GET", query: { acao: "auditoria_movimentacoes" } });
  assert.equal(master.status, 200);
  assert.ok(master.chamadas.some(({ path }) => path === "/rest/v1/banco_horas_movimentacoes_auditoria"));
  for (const role of ["p1", "oficial", "policial", "p4"]) {
    const resultado = await executar({ role, method: "GET", query: { acao: "auditoria_movimentacoes" } });
    assert.equal(resultado.status, 403, role);
    assert.equal(resultado.chamadas.some(({ path }) => path === "/rest/v1/banco_horas_movimentacoes_auditoria"), false, role);
  }
});

test("RPCs de escrita recebem ator da sessão e leitura geral preserva saldo", async () => {
  const resultado = await executar({
    role: "p1", actorId: "ator-autenticado", method: "POST",
    body: { acao: "movimentar", policial_id: "policial-2", tipo: "credito", horas: 4, descricao: "Registro de teste", turno: "A" },
  });
  const chamada = resultado.chamadas.find(({ path }) => path === "/rest/v1/rpc/registrar_movimentacao_banco_horas_audit_v1");
  assert.equal(chamada.body.p_actor_id, "ator-autenticado");
  assert.equal(chamada.body.p_actor_role, "p1");

  const leitura = await executar({ role: "master", method: "GET", movimentacoesTeste: [
    { tipo: "credito", horas: 8 }, { tipo: "debito", horas: 2 }, { tipo: "ajuste_zeragem", horas: 0 },
    { tipo: "concessao_folga", quantidade_folgas: 2 }, { tipo: "utilizacao_folga", quantidade_folgas: 1 },
  ] });
  assert.equal(leitura.body.saldo, 6);
  assert.equal(leitura.body.folgas_disponiveis, 1);
});

test("validação inválida continua distinta de autorização negada", async () => {
  const body = { acao: "movimentar", policial_id: "policial-2", tipo: "credito", horas: 0, descricao: "Registro de teste", turno: "A" };
  const p1 = await executar({ role: "p1", method: "POST", body });
  assert.equal(p1.status, 400);
  assert.equal(p1.chamadas.some(({ path }) => path === "/rest/v1/banco_horas_movimentacoes"), false);

  const p4 = await executar({ role: "p4", method: "POST", body });
  assert.equal(p4.status, 403);
  assert.equal(p4.chamadas.some(({ path }) => path === "/rest/v1/banco_horas_movimentacoes"), false);
});

test("consulta do calendário devolve somente dispensas deferidas e campos operacionais mínimos", async () => {
  const ator = "11111111-1111-4111-8111-111111111111";
  const resultado = await executar({
    role: "policial",
    actorId: ator,
    method: "GET",
    query: { uso: "permutas-calendario", policiais_ids: ator, data_inicio: "2026-11-01", data_fim: "2026-11-30" },
  });
  assert.equal(resultado.status, 200);
  const consulta = resultado.chamadas.find(({ path }) => path === "/rest/v1/banco_horas_solicitacoes");
  assert.ok(consulta);
  assert.equal(consulta.search.get("select"), "id,policial_id,data_servico,turno,turno_descricao,horas_solicitadas,origem_dispensa,status");
  assert.deepEqual(consulta.search.getAll("tipo"), ["eq.dispensa"]);
  assert.deepEqual(consulta.search.getAll("status"), ["eq.deferida"]);
  assert.equal(consulta.search.get("policial_id"), `in.(${ator})`);
  assert.equal(resultado.chamadas.some(({ path }) => path === "/rest/v1/banco_horas_movimentacoes"), false);
});

test("policial comum não consulta dispensas de outro policial", async () => {
  const ator = "11111111-1111-4111-8111-111111111111";
  const outro = "22222222-2222-4222-8222-222222222222";
  const resultado = await executar({
    role: "policial",
    actorId: ator,
    method: "GET",
    query: { uso: "permutas-calendario", policiais_ids: outro, data_inicio: "2026-11-01", data_fim: "2026-11-30" },
  });
  assert.equal(resultado.status, 403);
  assert.equal(resultado.chamadas.some(({ path }) => path === "/rest/v1/banco_horas_solicitacoes"), false);
});

test("P1, escalante P1, Oficial e Master consultam dispensas do calendário autorizado", async () => {
  const ator = "11111111-1111-4111-8111-111111111111";
  const alvo = "22222222-2222-4222-8222-222222222222";
  for (const role of ["p1", "p1_escalante_servico_ordinario", "oficial", "master"]) {
    const resultado = await executar({
      role,
      actorId: ator,
      method: "GET",
      query: { uso: "permutas-calendario", policiais_ids: alvo, data_inicio: "2026-11-01", data_fim: "2026-11-30" },
    });
    assert.equal(resultado.status, 200, role);
    assert.ok(resultado.chamadas.some(({ path }) => path === "/rest/v1/banco_horas_solicitacoes"), role);
  }
});
