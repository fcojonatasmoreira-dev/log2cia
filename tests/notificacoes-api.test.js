import test from "node:test";
import assert from "node:assert/strict";
import handler from "../server/api/notificacoes/index.js";
import { criarSessao, lerSessao, trocarModoSessao } from "../server/api/auth/_session.js";

const USUARIO_ID = "10000000-0000-4000-8000-000000000001";
const NOTIFICACAO_ID = "20000000-0000-4000-8000-000000000001";
const PERMUTA_ID = "30000000-0000-4000-8000-000000000001";

function resposta() {
  return { statusCode: 200, status(valor) { this.statusCode = valor; return this; }, setHeader() {}, json(body) { this.body = body; return this; } };
}

async function executar({ metodo = "GET", perfil = "p1", modo = null, body, sessaoValida = true, notificacao = null, notificacoes = null, erroReconciliacao = null, registrosLicencaProprios = [], registrosLicencaExcluidos = [] } = {}) {
  const anterior = {
    fetch: globalThis.fetch,
    segredo: process.env.SESSION_SECRET,
    url: process.env.SUPABASE_URL,
    chave: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  const chamadas = [];
  const notificacoesMock = notificacoes || [notificacao || {
    id: NOTIFICACAO_ID, destinatario_id: USUARIO_ID, permuta_id: PERMUTA_ID,
    tipo: "PERMUTA_DEFERIDA", mensagem_disponivel: true,
    criado_em: "2026-11-24T12:00:00Z", lida_em: null,
  }];
  process.env.SESSION_SECRET = "segredo-de-teste-com-comprimento-superior-a-32-caracteres";
  process.env.SUPABASE_URL = "https://supabase.mock.invalid";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test-only";
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    const method = (init.method || "GET").toUpperCase();
    chamadas.push({ url, method, body: init.body ? JSON.parse(init.body) : null });
    if (url.pathname === "/rest/v1/policiais") {
      return Response.json({ id: USUARIO_ID, role: perfil, auth_version: 0, credencial_provisionada: true, primeiro_acesso: false });
    }
    if (url.pathname === "/rest/v1/permutas_servico" && url.searchParams.get("select") !== "*") {
      return Response.json([{ id: PERMUTA_ID, solicitante_id: USUARIO_ID, destinatario_id: "40000000-0000-4000-8000-000000000001" }]);
    }
    if (url.pathname === "/rest/v1/licencas_registros") {
      const idsIn = url.searchParams.get("id")?.match(/^in\.\((.*)\)$/)?.[1]?.split(",") || [];
      if (idsIn.length) return Response.json(idsIn.filter((registroId) => !registrosLicencaExcluidos.includes(registroId)).map((registroId) => ({ id: registroId })));
      const id = url.searchParams.get("id")?.replace(/^eq\./, "");
      if (id) return Response.json(registrosLicencaProprios.some((registro) => registro.id === id) && !registrosLicencaExcluidos.includes(id) ? { id, policial_id: USUARIO_ID } : null);
      return Response.json(registrosLicencaProprios.filter(({ id: registroId }) => !registrosLicencaExcluidos.includes(registroId)).map(({ id: registroId }) => ({ id: registroId })));
    }
    if (url.pathname === "/rest/v1/rpc/permutas_notificacoes_reconciliar_v1") {
      if (erroReconciliacao) return Response.json(erroReconciliacao, { status: 400 });
      return Response.json(1);
    }
    if (url.pathname === "/rest/v1/notificacoes_internas" && method === "HEAD") {
      const filtroTipo = url.searchParams.get("tipo") || "";
      const tiposPermitidos = filtroTipo.match(/in\.\((.*)\)/)?.[1]?.split(",") || null;
      const filtroPermuta = url.searchParams.get("permuta_id") || "";
      const idsPermutas = filtroPermuta.match(/in\.\((.*)\)/)?.[1]?.split(",") || null;
      const filtroLicenca = url.searchParams.get("licenca_registro_id") || "";
      const idsLicenca = filtroLicenca.match(/in\.\((.*)\)/)?.[1]?.split(",") || null;
      const quantidade = notificacoesMock.filter((item) => (!tiposPermitidos || tiposPermitidos.includes(item.tipo))
        && (!idsPermutas || idsPermutas.includes(item.permuta_id))
        && (!idsLicenca || idsLicenca.includes(item.licenca_registro_id))
        && (!url.searchParams.has("destinatario_id") || !item.destinatario_id || item.destinatario_id === USUARIO_ID)
        && (!url.searchParams.has("id") || item.id === url.searchParams.get("id")?.replace(/^eq\./, ""))
        && (!url.searchParams.has("lida_em") || item.lida_em == null)).length;
      return new Response(null, { status: 200, headers: { "content-range": `*/${quantidade}` } });
    }
    if (url.pathname === "/rest/v1/notificacoes_internas" && method === "GET") {
      const filtroTipo = url.searchParams.get("tipo") || "";
      const permitidos = filtroTipo.match(/in\.\((.*)\)/)?.[1]?.split(",") || [];
      if (filtroTipo && !permitidos.length && !filtroTipo.includes("PERMUTA_DEFERIDA")) return Response.json([]);
      const filtroPermuta = url.searchParams.get("permuta_id") || "";
      const idsPermutas = filtroPermuta.match(/in\.\((.*)\)/)?.[1]?.split(",") || [];
      const filtroLicenca = url.searchParams.get("licenca_registro_id") || "";
      const idsLicenca = filtroLicenca.match(/in\.\((.*)\)/)?.[1]?.split(",") || [];
      const id = url.searchParams.get("id")?.replace(/^eq\./, "");
      return Response.json(notificacoesMock.filter((item) => (!permitidos.length || permitidos.includes(item.tipo))
        && (!idsPermutas.length || idsPermutas.includes(item.permuta_id))
        && (!idsLicenca.length || idsLicenca.includes(item.licenca_registro_id))
        && (!url.searchParams.has("destinatario_id") || !item.destinatario_id || item.destinatario_id === USUARIO_ID)
        && (!id || item.id === id)
        && (!url.searchParams.has("lida_em") || item.lida_em == null))
        .map((item) => url.searchParams.get("select") === "id" ? { id: item.id } : item));
    }
    if (url.pathname === "/rest/v1/notificacoes_internas" && method === "PATCH") {
      return Response.json([{ id: NOTIFICACAO_ID }]);
    }
    if (url.pathname === "/rest/v1/rpc/notificacoes_marcar_lidas_v1") {
      const dados = JSON.parse(init.body || "{}");
      let atualizadas = 0;
      for (const item of notificacoesMock) {
        if (dados.p_notificacao_ids?.includes(item.id)
          && (!item.destinatario_id || item.destinatario_id === dados.p_destinatario_id)
          && item.lida_em == null) {
          item.lida_em = "2026-12-02T12:00:00.000Z";
          atualizadas += 1;
        }
      }
      return Response.json(atualizadas);
    }
    if (url.pathname === "/rest/v1/permutas_servico_manifestacoes") {
      return Response.json([{ permuta_id: PERMUTA_ID, data_servico: "2026-12-01", turno: "A" }]);
    }
    if (url.pathname === "/rest/v1/permutas_servico_historico") return Response.json([]);
    if (url.pathname === "/rest/v1/permutas_servico_escala") return Response.json([]);
    return Response.json({ message: `Chamada inesperada ${method} ${url.pathname}` }, { status: 404 });
  };
  const req = {
    method: metodo,
    query: {},
    body,
    headers: { cookie: sessaoValida ? `log2cia_session=${modo
      ? trocarModoSessao(lerSessao({ headers: { cookie: `log2cia_session=${criarSessao({ id: USUARIO_ID, role: perfil, auth_version: 0 })}` } }), modo)
      : criarSessao({ id: USUARIO_ID, role: perfil, auth_version: 0 })}` : "log2cia_session=invalida" },
  };
  const res = resposta();
  try {
    await handler(req, res);
    return { status: res.statusCode, body: res.body, chamadas };
  } finally {
    globalThis.fetch = anterior.fetch;
    for (const [nome, valor] of [["SESSION_SECRET", anterior.segredo], ["SUPABASE_URL", anterior.url], ["SUPABASE_SERVICE_ROLE_KEY", anterior.chave]]) {
      if (valor === undefined) delete process.env[nome]; else process.env[nome] = valor;
    }
  }
}

test("listagem usa identidade da sessão, contagem exata e descrição sem corpo de mensagem", async () => {
  const resultado = await executar();
  assert.equal(resultado.status, 200);
  assert.equal(resultado.body.nao_lidas, 1);
  assert.deepEqual(resultado.body.notificacoes[0], {
    id: NOTIFICACAO_ID,
    permuta_id: PERMUTA_ID,
    tipo: "Permuta deferida",
    descricao: "Uma permuta foi deferida. Serviços: 01/12/2026 · turno A. Atualize a escala no Controle de Escala. O Oficial deixou uma mensagem reservada para você.",
    criado_em: "2026-11-24T12:00:00Z",
    lida_em: null,
    abrir_controle_escala: true,
  });
  const consultas = resultado.chamadas.filter((item) => item.url.pathname === "/rest/v1/notificacoes_internas");
  assert.equal(consultas.length, 3);
  assert.ok(consultas.every((item) => item.url.searchParams.get("destinatario_id") === `eq.${USUARIO_ID}`));
  assert.ok(consultas.some((item) => item.method === "HEAD" && item.url.searchParams.get("lida_em") === "is.null"));
  assert.ok(!JSON.stringify(resultado.body).includes("nao-deve-ser-retornado"));
});

test("marcar lida usa RPC e deriva destinatário exclusivamente da sessão", async () => {
  const resultado = await executar({ metodo: "PATCH", body: {
    acao: "marcar_lida", id: NOTIFICACAO_ID, destinatario_id: "40000000-0000-4000-8000-000000000099",
  } });
  assert.equal(resultado.status, 200);
  const chamada = resultado.chamadas.find((item) => item.url.pathname === "/rest/v1/rpc/notificacoes_marcar_lidas_v1");
  assert.deepEqual(chamada.body, { p_destinatario_id: USUARIO_ID, p_notificacao_ids: [NOTIFICACAO_ID] });
  assert.equal(resultado.chamadas.some((item) => item.method === "PATCH"), false);
  assert.equal(resultado.body.atualizadas, 1);
});

test("marcação única mantém perfis e modos e sempre envia o ator autenticado", async () => {
  for (const [perfil, modo] of [
    ["policial", "policial"], ["p1", "policial"], ["p1", "administrativo"],
    ["oficial", "administrativo"], ["master", "administrativo"], ["master", "policial"],
  ]) {
    const resultado = await executar({ perfil, modo, metodo: "PATCH", body: { acao: "marcar_lida", id: NOTIFICACAO_ID } });
    assert.equal(resultado.status, 200, `${perfil}/${modo}`);
    const chamada = resultado.chamadas.find((item) => item.url.pathname === "/rest/v1/rpc/notificacoes_marcar_lidas_v1");
    assert.equal(chamada?.body.p_destinatario_id, USUARIO_ID, `${perfil}/${modo}`);
  }
});

test("marcar todas altera somente avisos não lidos do destinatário autenticado", async () => {
  const resultado = await executar({ metodo: "PATCH", body: { acao: "marcar_todas_lidas" } });
  assert.equal(resultado.status, 200);
  const chamada = resultado.chamadas.find((item) => item.url.pathname === "/rest/v1/rpc/notificacoes_marcar_lidas_v1");
  assert.deepEqual(chamada.body, { p_destinatario_id: USUARIO_ID, p_notificacao_ids: [NOTIFICACAO_ID] });
  assert.ok(resultado.chamadas.some((item) => item.method === "GET" && item.url.searchParams.get("destinatario_id") === `eq.${USUARIO_ID}`
    && item.url.searchParams.get("lida_em") === "is.null"));
  assert.equal(resultado.chamadas.some((item) => item.method === "PATCH"), false);
  assert.equal(resultado.body.atualizadas, 1);
});

test("marcar todas no modo Policial não altera avisos administrativos ocultos", async () => {
  const resultado = await executar({ perfil: "p1", modo: "policial", metodo: "PATCH", body: { acao: "marcar_todas_lidas" } });
  assert.equal(resultado.status, 200);
  const chamadasRPC = resultado.chamadas.filter((item) => item.url.pathname === "/rest/v1/rpc/notificacoes_marcar_lidas_v1");
  assert.equal(chamadasRPC.length, 1);
  const buscas = resultado.chamadas.filter((item) => item.method === "GET" && item.url.pathname === "/rest/v1/notificacoes_internas");
  const filtros = buscas.map((item) => item.url.searchParams.get("tipo") || "");
  assert.ok(filtros.every((filtro) => !filtro.includes("PERMUTA_AGUARDANDO_ANALISE") && !filtro.includes("BANCO_HORAS_NOVA")));
  assert.equal(chamadasRPC[0].body.p_destinatario_id, USUARIO_ID);
  assert.equal(resultado.chamadas.some((item) => item.method === "PATCH"), false);
});

test("não autenticados e perfis fora do módulo não consultam notificações", async () => {
  const semSessao = await executar({ sessaoValida: false });
  assert.equal(semSessao.status, 401);
  assert.equal(semSessao.chamadas.some((item) => item.url.pathname === "/rest/v1/notificacoes_internas"), false);
  const foraDoModulo = await executar({ perfil: "p4" });
  assert.equal(foraDoModulo.status, 403);
  assert.equal(foraDoModulo.chamadas.some((item) => item.url.pathname === "/rest/v1/notificacoes_internas"), false);
});

test("policiais participantes e perfis administrativos autorizados podem consultar sua própria central", async () => {
  for (const perfil of ["policial", "p1", "p1_escalante_servico_ordinario", "oficial", "master"]) {
    const resultado = await executar({ perfil });
    assert.equal(resultado.status, 200, `perfil ${perfil}`);
  }
});

test("Oficial e Master reconciliam pendências antigas com identidade da sessão; P1 não executa a RPC", async () => {
  for (const perfil of ["oficial", "master"]) {
    const resultado = await executar({ perfil });
    const chamada = resultado.chamadas.find((item) => item.url.pathname === "/rest/v1/rpc/permutas_notificacoes_reconciliar_v1");
    assert.ok(chamada, `RPC executada para ${perfil}`);
    assert.deepEqual(chamada.body, { p_destinatario_id: USUARIO_ID });
  }
  const p1 = await executar({ perfil: "p1" });
  assert.equal(p1.chamadas.some((item) => item.url.pathname === "/rest/v1/rpc/permutas_notificacoes_reconciliar_v1"), false);
});

test("marcação em nome de terceiro e ações inválidas são rejeitadas antes da escrita", async () => {
  const resultado = await executar({ metodo: "PATCH", body: { acao: "marcar_lida", id: "nao-e-uuid" } });
  assert.equal(resultado.status, 400);
  assert.equal(resultado.chamadas.some((item) => item.url.pathname === "/rest/v1/rpc/notificacoes_marcar_lidas_v1"), false);
});

test("notificação de Banco de Horas contém somente referência e texto genérico", async () => {
  const resultado = await executar({ notificacao: {
    id: NOTIFICACAO_ID, destinatario_id: USUARIO_ID, permuta_id: null,
    banco_horas_solicitacao_id: "40000000-0000-4000-8000-000000000001",
    tipo: "BANCO_HORAS_INDEFERIDA", mensagem_disponivel: false,
    criado_em: "2026-11-24T12:00:00Z", lida_em: null,
  }, modo: "policial" });
  assert.equal(resultado.status, 200);
  assert.deepEqual(resultado.body.notificacoes[0], {
    id: NOTIFICACAO_ID,
    permuta_id: null,
    banco_horas_solicitacao_id: "40000000-0000-4000-8000-000000000001",
    tipo: "Solicitação indeferida",
    descricao: "Sua solicitação do Banco de Horas foi indeferida.",
    criado_em: "2026-11-24T12:00:00Z",
    lida_em: null,
  });
  assert.equal(JSON.stringify(resultado.body).includes("justificativa"), false);
});

test("somente P1 e Master recebem destino direto do Controle de Escala", async () => {
  const policial = await executar({ perfil: "policial" });
  assert.equal(policial.body.notificacoes[0].abrir_controle_escala, undefined);
  const master = await executar({ perfil: "master" });
  assert.equal(master.body.notificacoes[0].abrir_controle_escala, true);
});

test("P1 no modo Policial recebe notificações de participante, sem fila administrativa ou destino de escala", async () => {
  const resultado = await executar({ perfil: "p1", modo: "policial" });
  assert.equal(resultado.status, 200);
  assert.equal(resultado.body.notificacoes.length, 1);
  assert.equal(resultado.body.notificacoes[0].tipo, "Permuta deferida");
  assert.equal(resultado.body.notificacoes[0].abrir_controle_escala, undefined);
  assert.equal(resultado.body.notificacoes[0].descricao.includes("mensagem reservada"), false);
  assert.equal(resultado.body.notificacoes[0].descricao.includes("Atualize a escala no Controle de Escala"), false);
  assert.equal(resultado.chamadas.some((item) => item.url.pathname === "/rest/v1/rpc/permutas_notificacoes_reconciliar_v1"), false);
  const filtrosTipo = resultado.chamadas
    .filter((item) => item.url.pathname === "/rest/v1/notificacoes_internas")
    .map((item) => item.url.searchParams.get("tipo") || "");
  assert.ok(filtrosTipo.every((filtro) => !filtro.includes("PERMUTA_AGUARDANDO_ANALISE")));
});

test("notificações médicas do modo Policial são limitadas aos registros do titular e usam texto genérico", async () => {
  const registroProprio = "70000000-0000-4000-8000-000000000001";
  const registroAlheio = "70000000-0000-4000-8000-000000000002";
  const resultado = await executar({ perfil: "policial", modo: "policial", registrosLicencaProprios: [{ id: registroProprio }], notificacoes: [
    { id: "20000000-0000-4000-8000-000000000031", licenca_registro_id: registroProprio, tipo: "LICENCA_PERICIA_AGENDADA", criado_em: "2026-12-01T10:00:00Z", lida_em: null },
    { id: "20000000-0000-4000-8000-000000000032", licenca_registro_id: registroAlheio, tipo: "LICENCA_PERICIA_FALTA", criado_em: "2026-12-01T11:00:00Z", lida_em: null },
  ] });
  assert.equal(resultado.status, 200);
  const item = resultado.body.notificacoes.find((notificacaoItem) => notificacaoItem.licenca_registro_id);
  assert.equal(item.licenca_registro_id, registroProprio);
  assert.equal(item.tipo, "Perícia agendada");
  assert.equal(item.descricao, "Uma perícia foi agendada.");
  assert.equal(/CID|diagn[oó]stico|m[eé]dico|CRM|observa/i.test(JSON.stringify(resultado.body)), false);
  const consultasLicencas = resultado.chamadas.filter(({ url }) => url.pathname === "/rest/v1/notificacoes_internas" && url.searchParams.has("licenca_registro_id"));
  assert.ok(consultasLicencas.every(({ url }) => url.searchParams.get("destinatario_id") === `eq.${USUARIO_ID}`));
  assert.ok(consultasLicencas.every(({ url }) => url.searchParams.get("licenca_registro_id")?.includes(registroProprio)));
});

test("notification de Licenças abre o registro detalhado, que volta a validar a autorização", async () => {
  const registro = "70000000-0000-4000-8000-000000000001";
  const resultado = await executar({ perfil: "p1", notificacao: {
    id: NOTIFICACAO_ID, destinatario_id: USUARIO_ID, permuta_id: null,
    licenca_registro_id: registro, tipo: "LICENCA_ENTREGA_FISICA_PENDENTE",
    criado_em: "2026-12-01T10:00:00Z", lida_em: null,
  }, registrosLicencaProprios: [{ id: registro }] });
  assert.equal(resultado.status, 200);
  assert.equal(resultado.body.notificacoes[0].licenca_registro_id, "70000000-0000-4000-8000-000000000001");
});

test("modo Administrativo apresenta apenas tipos administrativos de Licenças com texto seguro", async () => {
  const registro = "70000000-0000-4000-8000-000000000001";
  const resultado = await executar({ perfil: "oficial", notificacao: {
    id: NOTIFICACAO_ID, destinatario_id: USUARIO_ID, permuta_id: null, licenca_registro_id: registro,
    tipo: "LICENCA_ENTREGA_FISICA_PENDENTE", criado_em: "2026-12-01T10:00:00Z", lida_em: null,
  }, registrosLicencaProprios: [{ id: registro }] });
  assert.equal(resultado.status, 200);
  assert.deepEqual(resultado.body.notificacoes[0], {
    id: NOTIFICACAO_ID, permuta_id: null, licenca_registro_id: registro, tipo: "Entrega física pendente",
    descricao: "A apresentação física do documento está pendente.", criado_em: "2026-12-01T10:00:00Z", lida_em: null,
  });
  const consulta = resultado.chamadas.find(({ url, method }) => method === "GET" && url.pathname === "/rest/v1/notificacoes_internas");
  assert.ok(consulta.url.searchParams.get("tipo").includes("LICENCA_ENTREGA_FISICA_PENDENTE"));
  assert.equal(consulta.url.searchParams.get("destinatario_id"), `eq.${USUARIO_ID}`);
  assert.equal(/CID|diagn[oó]stico|m[eé]dico|CRM|observa/i.test(JSON.stringify(resultado.body)), false);
});

test("notificações vinculadas a registro excluído são ocultadas sem apagar o histórico", async () => {
  const registro = "70000000-0000-4000-8000-000000000088";
  const aviso = { id: NOTIFICACAO_ID, destinatario_id: USUARIO_ID, licenca_registro_id: registro,
    tipo: "LICENCA_ENTREGA_FISICA_PENDENTE", criado_em: "2026-12-01T10:00:00Z", lida_em: null };
  const admin = await executar({ perfil: "oficial", notificacao: aviso, registrosLicencaExcluidos: [registro] });
  assert.equal(admin.status, 200);
  assert.deepEqual(admin.body.notificacoes, []);
  assert.equal(admin.body.nao_lidas, 0);
  assert.equal(admin.chamadas.some(({ url, method }) => url.pathname === "/rest/v1/notificacoes_internas" && method === "PATCH"), false);

  const policial = await executar({ perfil: "policial", modo: "policial", registrosLicencaProprios: [{ id: registro }],
    registrosLicencaExcluidos: [registro], notificacoes: [aviso] });
  assert.equal(policial.status, 200);
  assert.deepEqual(policial.body.notificacoes, []);
});

test("marcação de leitura de aviso médico no modo Policial revalida titularidade e nega terceiros", async () => {
  const registroAlheio = "70000000-0000-4000-8000-000000000099";
  const resultado = await executar({ perfil: "policial", modo: "policial", metodo: "PATCH",
    registrosLicencaProprios: [],
    notificacao: { id: NOTIFICACAO_ID, destinatario_id: USUARIO_ID, licenca_registro_id: registroAlheio, tipo: "LICENCA_PERICIA_FALTA", criado_em: "2026-12-01T10:00:00Z", lida_em: null },
    body: { acao: "marcar_lida", id: NOTIFICACAO_ID },
  });
  assert.equal(resultado.status, 200);
  assert.equal(resultado.body.atualizadas, 0);
  assert.equal(resultado.chamadas.some(({ url }) => url.pathname === "/rest/v1/rpc/notificacoes_marcar_lidas_v1"), false);
});

test("modo Policial vê atualizações de escala somente para permutas próprias", async () => {
  const outraPermuta = "30000000-0000-4000-8000-000000000099";
  const resultado = await executar({ perfil: "p1", modo: "policial", notificacoes: [
    { id: "20000000-0000-4000-8000-000000000021", permuta_id: PERMUTA_ID, tipo: "PERMUTA_ESCALA_APLICADA", criado_em: "2026-11-24T12:00:00Z", lida_em: null },
    { id: "20000000-0000-4000-8000-000000000022", permuta_id: outraPermuta, tipo: "PERMUTA_ESCALA_APLICADA", criado_em: "2026-11-24T12:01:00Z", lida_em: null },
  ] });
  assert.equal(resultado.status, 200);
  assert.equal(resultado.body.notificacoes.length, 1);
  assert.equal(resultado.body.notificacoes[0].tipo, "Serviço aplicado à escala");
  const consulta = resultado.chamadas.find((item) => item.url.pathname === "/rest/v1/notificacoes_internas"
    && item.method === "GET" && item.url.searchParams.get("tipo")?.includes("PERMUTA_ESCALA_APLICADA"));
  assert.ok(consulta.url.searchParams.get("tipo").includes("PERMUTA_ESCALA_APLICADA"));
  assert.ok(consulta.url.searchParams.get("permuta_id").includes(PERMUTA_ID));
});

test("modo Administrativo filtra listas, contagem e marcação às categorias administrativas", async () => {
  const listar = await executar({ perfil: "master" });
  const consultas = listar.chamadas.filter((item) => item.url.pathname === "/rest/v1/notificacoes_internas"
    && !(item.url.searchParams.get("tipo") || "").includes("LICENCA_"));
  assert.ok(consultas.every((item) => (item.url.searchParams.get("tipo") || "").includes("PERMUTA_AGUARDANDO_ANALISE")));
  assert.ok(consultas.every((item) => !(item.url.searchParams.get("tipo") || "").includes("PERMUTA_RECEBIDA")));

  const marcar = await executar({ perfil: "master", metodo: "PATCH", body: { acao: "marcar_todas_lidas" } });
  const atualizacao = marcar.chamadas.find((item) => item.method === "GET" && item.url.pathname === "/rest/v1/notificacoes_internas"
    && item.url.searchParams.has("lida_em"));
  assert.ok((atualizacao.url.searchParams.get("tipo") || "").includes("BANCO_HORAS_NOVA"));
  assert.ok(!(atualizacao.url.searchParams.get("tipo") || "").includes("BANCO_HORAS_DEFERIDA"));
  assert.equal(marcar.chamadas.some((item) => item.method === "PATCH"), false);
});

test("permutas, Banco de Horas e Controle de Escala aparecem juntos na mesma resposta", async () => {
  const resultado = await executar({ notificacoes: [
    { id: "20000000-0000-4000-8000-000000000011", permuta_id: PERMUTA_ID, tipo: "PERMUTA_DEFERIDA", mensagem_disponivel: false, criado_em: "2026-11-24T12:00:00Z", lida_em: null },
    { id: "20000000-0000-4000-8000-000000000012", permuta_id: null, banco_horas_solicitacao_id: "40000000-0000-4000-8000-000000000001", tipo: "BANCO_HORAS_NOVA", mensagem_disponivel: false, criado_em: "2026-11-24T12:01:00Z", lida_em: null },
    { id: "20000000-0000-4000-8000-000000000013", permuta_id: PERMUTA_ID, escala_id: "50000000-0000-4000-8000-000000000001", tipo: "PERMUTA_ESCALA_APLICADA", mensagem_disponivel: false, criado_em: "2026-11-24T12:02:00Z", lida_em: null },
  ] });
  assert.equal(resultado.status, 200);
  assert.equal(resultado.body.notificacoes.length, 3);
  assert.deepEqual(resultado.body.notificacoes.map((item) => item.tipo), ["Permuta deferida", "Nova solicitação no Banco de Horas", "Serviço aplicado à escala"]);
  assert.equal(resultado.body.notificacoes[2].abrir_controle_escala, true);
  assert.equal(resultado.body.nao_lidas, 3);
});

test("erro de inferência do índice parcial informa a incompatibilidade da reconciliação", async () => {
  const resultado = await executar({ perfil: "oficial", erroReconciliacao: {
    code: "42P10", message: "there is no unique or exclusion constraint matching the ON CONFLICT specification",
  } });
  assert.equal(resultado.status, 503);
  assert.match(resultado.body.error, /índice parcial do Controle de Escala/);
  assert.equal(resultado.chamadas.some((item) => item.url.pathname === "/rest/v1/notificacoes_internas"), false);
});
