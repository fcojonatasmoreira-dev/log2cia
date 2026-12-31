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

async function executar({ role, modo = null, method, body = {}, query = {}, actorId = "ator-1", movimentacoesTeste = [], auditoriaTeste = [], solicitacoesTeste = [], unidadesTeste = [], reservasTeste = [], estornosTeste = [], estornosConcessaoTeste = [], rpcErro = null, policialUnidadeEscopo = true }) {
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
      if (url.searchParams.get("select") === "id,unidade") {
        return Response.json({ id: "10000000-0000-4000-8000-000000000003", unidade: policialUnidadeEscopo ? "Unidade sintética" : "Outra unidade" });
      }
      if ((url.searchParams.get("id") || "").startsWith("in.")) {
        return Response.json([{
          id: actorId,
          nome_guerra: "SD Teste",
          posto_graduacao: "SD PM",
          unidade: "Unidade sintética",
        }]);
      }
      if (url.searchParams.has("unidade") && !policialUnidadeEscopo) return Response.json(null);
      return Response.json({
        id: actorId,
        auth_version: 0,
        role,
        unidade: "Unidade sintética",
        credencial_provisionada: true,
        primeiro_acesso: false,
      });
    }

    if (url.pathname.startsWith("/rest/v1/rpc/")) {
      if (rpcErro) return Response.json({ code: "P0001", message: rpcErro }, { status: 400 });
      return Response.json({ id: "resultado-1" });
    }

    if (url.pathname === "/rest/v1/banco_horas_folgas_estornos") {
      return Response.json(estornosTeste);
    }

    if (url.pathname === "/rest/v1/banco_horas_folgas_concessao_estornos") {
      return Response.json(estornosConcessaoTeste);
    }

    if (url.pathname === "/rest/v1/banco_horas_movimentacoes_auditoria") {
      return Response.json(auditoriaTeste);
    }

    if (url.pathname === "/rest/v1/banco_horas_movimentacoes") {
      if (metodo === "GET" && url.searchParams.get("select") === "id,tipo") {
        return Response.json({ id: "movimentacao-1", tipo: "credito" });
      }
      if (metodo === "GET") return Response.json(movimentacoesTeste);
      return Response.json({ id: "movimentacao-1" });
    }

    if (url.pathname === "/rest/v1/banco_horas_solicitacoes") {
      if (metodo === "GET" && url.searchParams.has("chave_idempotencia")) return Response.json([]);
      const linhas = solicitacoesTeste.length ? solicitacoesTeste : [{ id: "dispensa-1", tipo: "dispensa", status: "deferida" }];
      if (metodo === "POST") {
        const inserted = typeof init.body === "string" ? JSON.parse(init.body) : {};
        return Response.json([{ ...linhas[0], ...inserted, id: "solicitacao-nova" }], { status: 201 });
      }
      return Response.json(linhas.map((linha) => ({ anexo_submissao_pendente: false, ...linha })));
    }

    if (url.pathname === "/rest/v1/banco_horas_solicitacao_anexos") {
      return Response.json([]);
    }

    if (url.pathname === "/rest/v1/banco_horas_movimentacao_anexos") {
      return Response.json([]);
    }

    if (url.pathname === "/rest/v1/banco_horas_folgas_reservas") {
      return Response.json(reservasTeste);
    }

    if (url.pathname === "/rest/v1/banco_horas_folgas_unidades") {
      return Response.json(unidadesTeste);
    }

    return Response.json({ message: `Requisição inesperada no teste: ${url.pathname}` }, { status: 404 });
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
  const body = { protocolo_submissao: 2, chave_idempotencia: "50000000-0000-4000-8000-000000000010", tipo: "dispensa", origem_dispensa: "banco_horas", horas_solicitadas: 12,
    data_servico: "2026-12-01", turno: "A", justificativa: "Necessidade de serviço" };
  const administrativo = await executar({ role: "master", method: "POST", body });
  assert.equal(administrativo.status, 403);
  assert.equal(administrativo.chamadas.some(({ path }) => path === "/rest/v1/banco_horas_solicitacoes"), false);

  const policial = await executar({ role: "master", modo: "policial", method: "POST", body });
  assert.equal(policial.status, 201);
  assert.ok(policial.chamadas.some(({ path }) => path === "/rest/v1/banco_horas_solicitacoes"));
});

test("API aceita 24h somente em A+B no Banco de Horas e preserva 10h/6h em Outros", async () => {
  for (const body of [
    { protocolo_submissao: 2, chave_idempotencia: "50000000-0000-4000-8000-000000000011", tipo: "dispensa", origem_dispensa: "banco_horas", horas_solicitadas: 24, data_servico: "2026-12-01", turno: "A+B", justificativa: "Necessidade de serviço" },
    { protocolo_submissao: 2, chave_idempotencia: "50000000-0000-4000-8000-000000000012", tipo: "dispensa", origem_dispensa: "banco_horas", horas_solicitadas: 10, data_servico: "2026-12-01", turno: "OUTRO", turno_descricao: "14h às 00h", justificativa: "Necessidade de serviço" },
    { protocolo_submissao: 2, chave_idempotencia: "50000000-0000-4000-8000-000000000013", tipo: "dispensa", origem_dispensa: "folga", horas_solicitadas: 6, data_servico: "2026-12-01", turno: "OUTRO", turno_descricao: "06h às 12h", justificativa: "Necessidade de serviço" },
  ]) {
    const resultado = await executar({ role: "policial", modo: "policial", method: "POST", body });
    assert.equal(resultado.status, 201, `payload válido: ${JSON.stringify(body)}`);
    const chamada = resultado.chamadas.find(({ path, metodo }) => (path === "/rest/v1/banco_horas_solicitacoes" && metodo === "POST")
      || path === "/rest/v1/rpc/solicitar_dispensa_folga_banco_horas_protocolo_v2");
    assert.ok(chamada);
    if (chamada.path.endsWith("banco_horas_solicitacoes")) assert.equal(chamada.body.horas_solicitadas, body.horas_solicitadas);
    else assert.equal(chamada.body.p_horas_solicitadas, body.horas_solicitadas);
  }
});

test("API rejeita duração inválida e turnos/carga incompatíveis antes de escrever", async () => {
  for (const body of [
    { tipo: "dispensa", origem_dispensa: "banco_horas", horas_solicitadas: 10, data_servico: "2026-12-01", turno: "A", justificativa: "teste" },
    { tipo: "dispensa", origem_dispensa: "banco_horas", horas_solicitadas: 12, data_servico: "2026-12-01", turno: "A+B", justificativa: "teste" },
    { tipo: "dispensa", origem_dispensa: "folga", horas_solicitadas: 24, data_servico: "2026-12-01", turno: "A+B", justificativa: "teste" },
    { tipo: "dispensa", origem_dispensa: "banco_horas", horas_solicitadas: 10.001, data_servico: "2026-12-01", turno: "OUTRO", turno_descricao: "plantão", justificativa: "teste" },
  ]) {
    const resultado = await executar({ role: "policial", modo: "policial", method: "POST", body });
    assert.equal(resultado.status, 400);
    assert.equal(resultado.chamadas.some(({ path }) => path === "/rest/v1/banco_horas_solicitacoes"
      || path === "/rest/v1/rpc/solicitar_dispensa_folga_banco_horas_v1"), false);
  }
});

test("API reserva atomicamente uma unidade sem aceitar escolha individual do policial", async () => {
  const resultado = await executar({
    role: "policial",
    modo: "policial",
    method: "POST",
    body: {
      protocolo_submissao: 2,
      chave_idempotencia: "50000000-0000-4000-8000-000000000014",
      tipo: "dispensa",
      origem_dispensa: "folga",
      folga_unidade_id: "10000000-0000-4000-8000-000000000001",
      horas_solicitadas: 12,
      data_servico: "2026-12-06",
      turno: "OUTRO",
      turno_descricao: "ahf",
      justificativa: "teste",
    },
  });

  assert.equal(resultado.status, 201);
  const rpc = resultado.chamadas.find(({ path }) => path === "/rest/v1/rpc/solicitar_dispensa_folga_banco_horas_protocolo_v2");
  assert.ok(rpc, "solicitação e reserva precisam ser feitas numa única RPC");
  assert.equal("p_folga_unidade_id" in rpc.body, false);
  assert.equal(rpc.body.p_protocolo_submissao, 2);
  assert.equal(rpc.body.p_anexo_submissao_pendente, false);
  assert.equal(rpc.body.p_turno, "OUTRO");
  assert.equal(rpc.body.p_turno_descricao, "ahf");
});

test("API aceita dispensa por folga sem UUID individual e reserva pela RPC", async () => {
  const resultado = await executar({
    role: "policial",
    modo: "policial",
    method: "POST",
    body: {
      protocolo_submissao: 2,
      chave_idempotencia: "50000000-0000-4000-8000-000000000015",
      tipo: "dispensa",
      origem_dispensa: "folga",
      horas_solicitadas: 12,
      data_servico: "2026-12-06",
      turno: "OUTRO",
      turno_descricao: "ahf",
      justificativa: "teste",
    },
  });

  assert.equal(resultado.status, 201);
  const rpc = resultado.chamadas.find(({ path }) => path === "/rest/v1/rpc/solicitar_dispensa_folga_banco_horas_protocolo_v2");
  assert.equal("p_folga_unidade_id" in rpc.body, false);
  assert.equal(rpc.body.p_protocolo_submissao, 2);
  assert.equal(rpc.body.p_anexo_submissao_pendente, false);
});

test("só gestão administrativa da unidade consulta saldo e unidades da solicitação pendente", async () => {
  const solicitacao = { id: "10000000-0000-4000-8000-000000000031", policial_id: "10000000-0000-4000-8000-000000000003", tipo: "dispensa", origem_dispensa: "folga", status: "pendente" };
  const reserva = { id: "10000000-0000-4000-8000-000000000032", solicitacao_id: solicitacao.id, folga_unidade_id: "10000000-0000-4000-8000-000000000033", situacao: "reservada", indicada_por: null, indicada_em: null };
  const base = { method: "GET", query: { acao: "opcoes_folga_dispensa", solicitacao_id: solicitacao.id }, actorId: "10000000-0000-4000-8000-000000000001", solicitacoesTeste: [solicitacao], reservasTeste: [reserva], unidadesTeste: [
    { id: reserva.folga_unidade_id, policial_id: solicitacao.policial_id, origem_descricao: "Origem não registrada", data_concessao: null, legado: true, situacao: "reservada" },
  ] };
  const negado = await executar({ ...base, role: "policial", modo: "policial" });
  assert.equal(negado.status, 403);
  const gestor = await executar({ ...base, role: "p1", modo: "administrativo", movimentacoesTeste: [{ tipo: "concessao_folga", quantidade_folgas: 2 }] });
  assert.equal(gestor.status, 200);
  assert.equal(gestor.body.saldo_folgas, 2);
  assert.equal(gestor.body.folgas_disponiveis_lista[0].id, reserva.folga_unidade_id);
  assert.equal(gestor.body.folgas_disponiveis_lista[0].reservada_para_solicitacao, true);
  const foraUnidade = await executar({ ...base, role: "p1", modo: "administrativo", policialUnidadeEscopo: false });
  assert.equal(foraUnidade.status, 404, JSON.stringify(foraUnidade.chamadas.map(({ path, search }) => ({ path, query: Object.fromEntries(search) }))));
});

test("opções administrativas usam a descrição da concessão ligada por UUID", async () => {
  const solicitacao = { id: "10000000-0000-4000-8000-000000000051", policial_id: "10000000-0000-4000-8000-000000000003", tipo: "dispensa", origem_dispensa: "folga", status: "pendente" };
  const unidadeId = "10000000-0000-4000-8000-000000000052";
  const concessaoId = "10000000-0000-4000-8000-000000000053";
  const resultado = await executar({
    role: "p1", modo: "administrativo", method: "GET", actorId: "10000000-0000-4000-8000-000000000001",
    query: { acao: "opcoes_folga_dispensa", solicitacao_id: solicitacao.id },
    solicitacoesTeste: [solicitacao],
    reservasTeste: [{ id: "reserva-1", solicitacao_id: solicitacao.id, folga_unidade_id: unidadeId, situacao: "reservada" }],
    unidadesTeste: [{ id: unidadeId, policial_id: solicitacao.policial_id, concessao_movimentacao_id: concessaoId, origem_movimentacao_uuid: concessaoId, origem_descricao: "Saldo anterior — origem não identificada", data_concessao: null, concedida_por: null, legado: true, situacao: "reservada" }],
    movimentacoesTeste: [{ id: concessaoId, policial_id: solicitacao.policial_id, tipo: "concessao_folga", descricao: "Folga por apreensão de arma de fogo", created_at: "2026-12-20T12:00:00.000Z", registrado_por: "10000000-0000-4000-8000-000000000001", quantidade_folgas: 1 }],
  });

  assert.equal(resultado.status, 200);
  assert.equal(resultado.body.folgas_disponiveis_lista[0].origem_descricao, "Folga por apreensão de arma de fogo");
  assert.equal(resultado.body.folgas_disponiveis_lista[0].data_concessao, "2026-12-20T12:00:00.000Z");
  assert.equal(resultado.body.folgas_disponiveis_lista[0].responsavel.id, "10000000-0000-4000-8000-000000000001");
  const consultaOrigem = resultado.chamadas.find(({ path, search }) => path === "/rest/v1/banco_horas_movimentacoes" && search.has("id"));
  assert.equal(consultaOrigem.search.get("id"), `in.(${concessaoId})`);
  assert.equal(consultaOrigem.search.get("tipo"), "eq.concessao_folga");
});

test("descrição de concessão de outro policial não é associada à unidade", async () => {
  const solicitacao = { id: "10000000-0000-4000-8000-000000000061", policial_id: "10000000-0000-4000-8000-000000000003", tipo: "dispensa", origem_dispensa: "folga", status: "pendente" };
  const unidadeId = "10000000-0000-4000-8000-000000000062";
  const concessaoId = "10000000-0000-4000-8000-000000000063";
  const resultado = await executar({
    role: "p1", modo: "administrativo", method: "GET",
    query: { acao: "opcoes_folga_dispensa", solicitacao_id: solicitacao.id },
    solicitacoesTeste: [solicitacao],
    reservasTeste: [{ id: "reserva-2", solicitacao_id: solicitacao.id, folga_unidade_id: unidadeId, situacao: "reservada" }],
    unidadesTeste: [{ id: unidadeId, policial_id: solicitacao.policial_id, concessao_movimentacao_id: concessaoId, origem_movimentacao_uuid: concessaoId, origem_descricao: "Saldo anterior — origem não identificada", legado: true, situacao: "reservada" }],
    movimentacoesTeste: [{ id: concessaoId, policial_id: "10000000-0000-4000-8000-000000000099", tipo: "concessao_folga", descricao: "Origem de outro policial", created_at: "2026-12-20T12:00:00.000Z", registrado_por: "10000000-0000-4000-8000-000000000001" }],
  });

  assert.equal(resultado.status, 200);
  assert.equal(resultado.body.folgas_disponiveis_lista[0].origem_descricao, "Origem não registrada");
  assert.equal(resultado.body.folgas_disponiveis_lista[0].data_concessao, null);
  assert.equal(resultado.body.folgas_disponiveis_lista[0].responsavel, null);
});

test("indicação do Oficial usa identidade da sessão e RPC transacional, após validar unidade", async () => {
  const solicitacaoId = "10000000-0000-4000-8000-000000000041";
  const resultado = await executar({
    role: "oficial", modo: "administrativo", method: "PATCH", actorId: "10000000-0000-4000-8000-000000000001",
    body: { acao: "indicar_folga_dispensa", solicitacao_id: solicitacaoId, folga_unidade_id: "10000000-0000-4000-8000-000000000042", ator_id: "identidade-falsificada" },
    solicitacoesTeste: [{ id: solicitacaoId, policial_id: "10000000-0000-4000-8000-000000000003", tipo: "dispensa", origem_dispensa: "folga", status: "pendente" }],
  });
  assert.equal(resultado.status, 200);
  const rpc = resultado.chamadas.find(({ path }) => path === "/rest/v1/rpc/indicar_folga_dispensa_banco_horas_v1");
  assert.deepEqual(rpc.body, { p_solicitacao_id: solicitacaoId, p_folga_unidade_id: "10000000-0000-4000-8000-000000000042", p_ator_id: "10000000-0000-4000-8000-000000000001" });
});

test("consulta pessoal devolve apenas as unidades disponíveis do próprio policial", async () => {
  const resultado = await executar({
    role: "policial",
    modo: "policial",
    method: "GET",
    actorId: "10000000-0000-4000-8000-000000000003",
    solicitacoesTeste: [],
    unidadesTeste: [{
      id: "10000000-0000-4000-8000-000000000011",
      origem_descricao: "Concessão sintética",
      data_concessao: "2026-12-20T12:00:00Z",
      concedida_por: "ator-1",
      legado: false,
    }],
  });

  assert.equal(resultado.status, 200);
  assert.equal(resultado.body.saldo, 0);
  assert.equal(resultado.body.folgas_disponiveis, 1);
  assert.equal(resultado.body.folgas_disponiveis_lista[0].id, "10000000-0000-4000-8000-000000000011");
  const unidadeQuery = resultado.chamadas.find(({ path }) => path === "/rest/v1/banco_horas_folgas_unidades");
  assert.equal(unidadeQuery.search.get("policial_id"), "eq.10000000-0000-4000-8000-000000000003");
  assert.equal(unidadeQuery.search.get("situacao"), "eq.disponivel");
});

test("movimentação administrativa de folga identifica a unidade consumida sem reconciliar uso antigo", async () => {
  const unidadeId = "10000000-0000-4000-8000-000000000021";
  const resultado = await executar({
    role: "master",
    modo: "administrativo",
    method: "GET",
    query: { policial_id: "10000000-0000-4000-8000-000000000003" },
    actorId: "10000000-0000-4000-8000-000000000003",
    movimentacoesTeste: [{ id: "mov-1", tipo: "utilizacao_folga", folga_unidade_id: unidadeId, quantidade_folgas: 1 }],
    unidadesTeste: [{
      id: unidadeId,
      origem_descricao: "Apreensão sintética",
      data_concessao: "2026-12-20T12:00:00Z",
      concedida_por: "10000000-0000-4000-8000-000000000003",
      legado: false,
      situacao: "utilizada",
    }],
  });

  assert.equal(resultado.status, 200);
  assert.equal(resultado.body.movimentacoes[0].folga_unidade.origem_descricao, "Apreensão sintética");
  assert.equal(resultado.body.movimentacoes[0].folga_unidade.situacao, "utilizada");
  assert.equal(resultado.body.movimentacoes[0].folga_unidade.responsavel.nome_guerra, "SD Teste");
  assert.equal(resultado.chamadas.some(({ path }) => path === "/rest/v1/banco_horas_folgas_unidades"), true);
});

test("GET preserva o estorno no histórico e apresenta a mesma unidade restabelecida", async () => {
  const policialId = "10000000-0000-4000-8000-000000000003";
  const movimentacaoId = "10000000-0000-4000-8000-000000000023";
  const unidadeId = "10000000-0000-4000-8000-000000000024";
  const resultado = await executar({
    role: "master",
    method: "GET",
    query: { policial_id: policialId },
    actorId: policialId,
    movimentacoesTeste: [
      { id: "10000000-0000-4000-8000-000000000025", policial_id: policialId, tipo: "concessao_folga", quantidade_folgas: 1, horas: 0, registrado_por: policialId },
      { id: movimentacaoId, policial_id: policialId, tipo: "utilizacao_folga", quantidade_folgas: 1, horas: 0, folga_unidade_id: unidadeId, registrado_por: policialId, solicitacao_id: null },
    ],
    unidadesTeste: [{ id: unidadeId, policial_id: policialId, situacao: "disponivel", origem_descricao: "Concessão preservada", data_concessao: "2026-12-20", concedida_por: policialId }],
    estornosTeste: [{ id: "estorno-1", movimentacao_original_id: movimentacaoId, folga_unidade_id: unidadeId, ator_id: policialId, ocorrido_em: "2026-12-23T12:00:00Z", justificativa: "Correção autorizada" }],
  });

  assert.equal(resultado.status, 200);
  assert.equal(resultado.body.saldo, 0);
  assert.equal(resultado.body.folgas_disponiveis, 1);
  const utilizacao = resultado.body.movimentacoes.find((item) => item.id === movimentacaoId);
  assert.equal(utilizacao.horas, 0);
  assert.equal(utilizacao.estorno.folga_unidade_id, unidadeId);
  assert.equal(utilizacao.estorno.justificativa, "Correção autorizada");
  assert.equal(utilizacao.estorno.responsavel.nome_guerra, "SD Teste");

  const geral = await executar({
    role: "master",
    method: "GET",
    actorId: policialId,
    movimentacoesTeste: [
      { id: "10000000-0000-4000-8000-000000000025", policial_id: policialId, tipo: "concessao_folga", quantidade_folgas: 1, horas: 0, registrado_por: policialId },
      { id: movimentacaoId, policial_id: policialId, tipo: "utilizacao_folga", quantidade_folgas: 1, horas: 0, folga_unidade_id: unidadeId, registrado_por: policialId, solicitacao_id: null },
    ],
    unidadesTeste: [{ id: unidadeId, policial_id: policialId, situacao: "disponivel", origem_descricao: "Concessão preservada", data_concessao: "2026-12-20", concedida_por: policialId }],
    estornosTeste: [{ id: "estorno-1", movimentacao_original_id: movimentacaoId, folga_unidade_id: unidadeId, ator_id: policialId, ocorrido_em: "2026-12-23T12:00:00Z", justificativa: "Correção autorizada" }],
  });
  assert.equal(geral.status, 200);
  assert.equal(geral.body.folgas_disponiveis, 1);
});

test("estorno manual de folga exige Master ou Oficial, justificativa e encaminha identidade da sessão", async () => {
  const movimentacaoId = "10000000-0000-4000-8000-000000000021";
  const body = { acao: "estornar_utilizacao_folga", movimentacao_id: movimentacaoId, justificativa: "Correção de lançamento manual" };
  for (const role of ["master", "oficial"]) {
    const resultado = await executar({ role, method: "PATCH", actorId: "10000000-0000-4000-8000-000000000001", body });
    assert.equal(resultado.status, 200);
    const rpc = resultado.chamadas.find(({ path }) => path === "/rest/v1/rpc/estornar_utilizacao_folga_banco_horas_v1");
    assert.equal(rpc.body.p_actor_id, "10000000-0000-4000-8000-000000000001");
    assert.equal(rpc.body.p_actor_role, role);
    assert.equal(rpc.body.p_movimentacao_id, movimentacaoId);
    assert.equal(rpc.body.p_justificativa, body.justificativa);
  }

  for (const role of ["p1", "policial", "p4"]) {
    const negado = await executar({ role, method: "PATCH", body });
    assert.equal(negado.status, 403, role);
    assert.equal(negado.chamadas.some(({ path }) => path === "/rest/v1/rpc/estornar_utilizacao_folga_banco_horas_v1"), false);
  }

  const semJustificativa = await executar({ role: "master", method: "PATCH", body: { ...body, justificativa: " " } });
  assert.equal(semJustificativa.status, 400);
  assert.equal(semJustificativa.chamadas.some(({ path }) => path === "/rest/v1/rpc/estornar_utilizacao_folga_banco_horas_v1"), false);
});

test("API comunica duplicidade e mantém utilizações de dispensas no fluxo próprio", async () => {
  const body = { acao: "estornar_utilizacao_folga", movimentacao_id: "10000000-0000-4000-8000-000000000022", justificativa: "Correção aprovada" };
  const duplicado = await executar({ role: "master", method: "PATCH", body, rpcErro: "BH_FOLGA_ESTORNO_JA_REALIZADO" });
  assert.equal(duplicado.status, 409);
  assert.match(duplicado.body.error, /já foi estornada/i);

  const vinculada = await executar({ role: "oficial", method: "PATCH", body, rpcErro: "BH_FOLGA_ESTORNO_UTILIZACAO_VINCULADA" });
  assert.equal(vinculada.status, 409);
  assert.match(vinculada.body.error, /dispensa deferida/i);
});

test("cancelamento pessoal usa RPC transacional e exige modo Policial", async () => {
  const body = { acao: "cancelar_solicitacao", solicitacao_id: "10000000-0000-4000-8000-000000000002" };
  const administrativo = await executar({ role: "master", method: "POST", body });
  assert.equal(administrativo.status, 403);
  assert.equal(administrativo.chamadas.some(({ path }) => path === "/rest/v1/rpc/cancelar_solicitacao_banco_horas_v1"), false);

  const policial = await executar({ role: "policial", modo: "policial", method: "POST", body });
  assert.equal(policial.status, 200);
  const rpc = policial.chamadas.find(({ path }) => path === "/rest/v1/rpc/cancelar_solicitacao_banco_horas_v1");
  assert.equal(rpc.body.p_actor_id, "ator-1");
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
    body: { acao: "conceder_folga", policial_id: "policial-2", quantidade_folgas: 1, descricao: "Registro de teste", chave_idempotencia: "50000000-0000-4000-8000-000000000001" },
    escrita: "/rest/v1/rpc/conceder_folga_banco_horas_idempotente_v1",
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

test("utilização manual de folga envia 12 horas para a RPC quando o turno é A ou B", async () => {
  for (const turno of ["A", "B"]) {
    const resultado = await executar({
      role: "p1",
      method: "POST",
      body: {
        acao: "utilizar_folga",
        policial_id: "policial-2",
        data_referencia: "2026-12-23",
        turno,
        horas_servico: 4,
        descricao: "dispensa",
      },
    });
    assert.equal(resultado.status, 201);
    const rpc = resultado.chamadas.find(({ path }) => path === "/rest/v1/rpc/utilizar_folga_banco_horas_audit_v1");
    assert.equal(rpc.body.p_horas_servico, 12);
    assert.equal(rpc.body.p_actor_id, "ator-1");
    assert.equal(rpc.body.p_actor_role, "p1");
  }
});

test("API encaminha a descrição e as 10 horas do turno 14h às 00h à RPC", async () => {
  const resultado = await executar({
    role: "p1",
    method: "POST",
    body: {
      acao: "utilizar_folga",
      policial_id: "policial-2",
      data_referencia: "2026-12-23",
      turno: "OUTRO",
      turno_descricao: "14h às 00h",
      horas_servico: 10,
      descricao: "dispensa",
    },
  });
  assert.equal(resultado.status, 201);
  const rpc = resultado.chamadas.find(({ path }) => path === "/rest/v1/rpc/utilizar_folga_banco_horas_audit_v1");
  assert.equal(rpc.body.p_horas_servico, 10);
  assert.equal(rpc.body.p_turno, "OUTRO");
  assert.equal(rpc.body.p_turno_descricao, "14h às 00h");
});

test("utilização de folga exige duração positiva para OUTRO antes de chamar a RPC", async () => {
  const resultado = await executar({
    role: "p1",
    method: "POST",
    body: {
      acao: "utilizar_folga",
      policial_id: "policial-2",
      data_referencia: "2026-12-23",
      turno: "OUTRO",
      turno_descricao: "08h às 16h",
      descricao: "dispensa",
    },
  });
  assert.equal(resultado.status, 400);
  assert.match(resultado.body.error, /duração do serviço/i);
  assert.equal(resultado.chamadas.some(({ path }) => path === "/rest/v1/rpc/utilizar_folga_banco_horas_audit_v1"), false);
});

test("utilização de folga mantém turno não informado e envia duração compatível com a v2", async () => {
  const resultado = await executar({
    role: "p1",
    method: "POST",
    body: {
      acao: "utilizar_folga",
      policial_id: "policial-2",
      data_referencia: "2026-12-23",
      descricao: "dispensa",
    },
  });
  assert.equal(resultado.status, 201);
  const rpc = resultado.chamadas.find(({ path }) => path === "/rest/v1/rpc/utilizar_folga_banco_horas_audit_v1");
  assert.equal(rpc.body.p_turno, null);
  assert.equal(rpc.body.p_horas_servico, 12);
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

test("concessões estornadas saem do extrato operacional e dos totais de folga", async () => {
  const leitura = await executar({
    role: "master",
    modo: "administrativo",
    method: "GET",
    movimentacoesTeste: [
      { id: "credito-1", tipo: "credito", horas: 8 },
      { id: "concessao-ativa", tipo: "concessao_folga", quantidade_folgas: 2 },
      { id: "concessao-estornada", tipo: "concessao_folga", quantidade_folgas: 3 },
      { id: "utilizacao-1", tipo: "utilizacao_folga", quantidade_folgas: 1 },
    ],
    estornosConcessaoTeste: [{ movimentacao_id: "concessao-estornada" }],
  });

  assert.equal(leitura.status, 200);
  assert.equal(leitura.body.saldo, 8);
  assert.equal(leitura.body.folgas_disponiveis, 1);
  assert.deepEqual(leitura.body.movimentacoes.map((item) => item.id), [
    "credito-1", "concessao-ativa", "utilizacao-1",
  ]);
  assert.equal(leitura.body.movimentacoes.some((item) => Object.hasOwn(item, "estorno_concessao")), false);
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
