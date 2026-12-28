import test from "node:test";
import assert from "node:assert/strict";
import handler from "../server/api/dashboard.js";
import { criarSessao, lerSessao, trocarModoSessao } from "../server/api/auth/_session.js";

const USER_ID = "10000000-0000-4000-8000-000000000001";

function dataRelativa(dias) {
  const atual = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Fortaleza" }).format(new Date());
  const data = new Date(`${atual}T12:00:00-03:00`);
  data.setDate(data.getDate() + dias);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Fortaleza" }).format(data);
}

function resposta() {
  return { statusCode: 200, status(code) { this.statusCode = code; return this; }, setHeader() {}, json(body) { this.body = body; return this; } };
}

async function executar({ role = "master", modo = "administrativo", actorId = USER_ID, registrosLicencas = [], periciasLicencas = [], periodosLicencas = [], policiais = [] } = {}) {
  const anterior = { fetch: globalThis.fetch, secret: process.env.SESSION_SECRET, url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE_KEY };
  const chamadas = [];
  process.env.SESSION_SECRET = "segredo-de-teste-com-comprimento-superior-a-32-caracteres";
  process.env.SUPABASE_URL = "https://supabase.mock.invalid";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test-only";
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    const method = (init.method || "GET").toUpperCase();
    chamadas.push({ url, method });
    if (url.pathname === "/rest/v1/policiais" && url.searchParams.has("id")) {
      if (url.searchParams.get("select") === "id,posto_graduacao,nome_guerra") {
        const ids = url.searchParams.get("id")?.match(/in\.\((.*)\)/)?.[1]?.split(",") || [];
        return Response.json(policiais.filter((item) => ids.includes(item.id)));
      }
      return Response.json({ id: actorId, role, is_master: role === "master", auth_version: 0, credencial_provisionada: true, primeiro_acesso: false, conta_suspensa: false });
    }
    if (["/rest/v1/policiais", "/rest/v1/banco_horas_solicitacoes", "/rest/v1/permutas_servico", "/rest/v1/permutas_servico_escala", "/rest/v1/viaturas"].includes(url.pathname) && method === "HEAD") {
      let count = 0;
      if (url.pathname.endsWith("/policiais")) count = 27;
      if (url.pathname.endsWith("/banco_horas_solicitacoes")) count = url.searchParams.get("policial_id") ? 2 : 5;
      if (url.pathname.endsWith("/permutas_servico")) count = url.searchParams.get("status")?.includes("AGUARDANDO_ANALISE") ? 3 : 1;
      if (url.pathname.endsWith("/permutas_servico_escala")) count = 4;
      if (url.pathname.endsWith("/viaturas")) count = url.searchParams.get("situacao")?.includes("baixada") ? 1 : url.searchParams.get("situacao")?.includes("operando") ? 1 : url.searchParams.get("situacao")?.includes("manutencao") ? 1 : 4;
      return new Response(null, { status: 200, headers: { "content-range": `*/${count}` } });
    }
    if (url.pathname === "/rest/v1/licencas_registros") {
      const proprios = url.searchParams.get("policial_id") === `eq.${actorId}`;
      return Response.json((proprios ? registrosLicencas.filter((item) => item.policial_id === actorId) : registrosLicencas).slice(0, 1000));
    }
    if (url.pathname === "/rest/v1/licencas_pericias") {
      const ids = url.searchParams.get("registro_id")?.match(/in\.\((.*)\)/)?.[1]?.split(",") || [];
      return Response.json(periciasLicencas.filter((item) => ids.includes(item.registro_id)));
    }
    if (url.pathname === "/rest/v1/licencas_periodos") {
      const ids = url.searchParams.get("registro_id")?.match(/in\.\((.*)\)/)?.[1]?.split(",") || [];
      const resultados = periodosLicencas.filter((item) => ids.includes(item.registro_id))
        .sort((a, b) => String(b.criado_em || "").localeCompare(String(a.criado_em || "")) || String(b.id).localeCompare(String(a.id)));
      const range = new Headers(init.headers || {}).get("range")?.match(/^(\d+)-(\d+)$/);
      const inicio = range ? Number(range[1]) : Number(url.searchParams.get("offset") || 0);
      const fim = range ? Number(range[2]) + 1 : inicio + Number(url.searchParams.get("limit") || resultados.length);
      const pagina = resultados.slice(inicio, Math.min(fim, inicio + 100));
      const contentRange = pagina.length ? `${inicio}-${inicio + pagina.length - 1}/${resultados.length}` : `*/${resultados.length}`;
      return Response.json(pagina, { headers: { "content-range": contentRange } });
    }
    if (["/rest/v1/cautelas", "/rest/v1/equipamentos"].includes(url.pathname)) return Response.json([]);
    return Response.json({ message: `Requisição inesperada: ${method} ${url.pathname}` }, { status: 404 });
  };

  const sessaoInicial = criarSessao({ id: actorId, role, is_master: role === "master", auth_version: 0 });
  const sessaoLida = lerSessao({ headers: { cookie: `log2cia_session=${sessaoInicial}` } });
  const token = modo === "administrativo" && role === "policial" ? trocarModoSessao(sessaoLida, modo)
    : modo === "policial" ? trocarModoSessao(sessaoLida, modo) : sessaoInicial;
  const req = { method: "GET", query: {}, headers: { cookie: `log2cia_session=${token}` } };
  const res = resposta();
  try {
    await handler(req, res);
    return { status: res.statusCode, body: res.body, chamadas };
  } finally {
    globalThis.fetch = anterior.fetch;
    for (const [name, value] of [["SESSION_SECRET", anterior.secret], ["SUPABASE_URL", anterior.url], ["SUPABASE_SERVICE_ROLE_KEY", anterior.key]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
}

test("Master em modo Administrativo recebe somente os indicadores com fonte autorizada", async () => {
  const resultado = await executar();
  assert.equal(resultado.status, 200);
  assert.deepEqual(resultado.body.metrics.situacaoViaturas, { baixadas: 1, operacionais: 1, manutencao: 1, total: 4 });
  assert.equal(resultado.body.metrics.efetivoAtivoCadastrado, 27);
  assert.equal(resultado.body.metrics.solicitacoesBancoHorasPendentes, 5);
  assert.equal(resultado.body.metrics.permutasAguardandoAnalise, 3);
  assert.equal(resultado.body.metrics.permutasAguardandoAplicacao, 4);
  assert.equal("efetivoPresente" in resultado.body.metrics, false);
});

test("modo Policial retorna apenas contagens pessoais e filtra com a identidade da sessão", async () => {
  const resultado = await executar({ role: "master", modo: "policial" });
  assert.equal(resultado.status, 200);
  assert.deepEqual(resultado.body.metrics, {
    modo: "policial", solicitacoesBancoHorasPessoais: 2, permutasPessoaisPendentes: 3,
    licencas: {
      total: 0, declaracoesComparecimento: 0, atestadosAtivos: 0, ltsAtivas: 0, aguardandoEntrega: 0, afastamentosAtivos: 0,
      aguardandoPericia: 0, periciasAgendadas: 0, faltasPendentesReagendamento: 0, retornosProximos: 0,
      proximosRetornos: [], proximaPericia: null,
    },
  });
  const banco = resultado.chamadas.find(({ url }) => url.pathname.endsWith("/banco_horas_solicitacoes"));
  const permutas = resultado.chamadas.find(({ url }) => url.pathname.endsWith("/permutas_servico"));
  assert.equal(banco.url.searchParams.get("policial_id"), `eq.${USER_ID}`);
  assert.equal(banco.url.searchParams.get("anexo_submissao_pendente"), "eq.false");
  assert.ok(permutas.url.searchParams.get("or").includes(`solicitante_id.eq.${USER_ID}`));
  assert.equal(resultado.chamadas.some(({ url }) => ["/rest/v1/viaturas", "/rest/v1/equipamentos", "/rest/v1/cautelas"].includes(url.pathname)), false);
  assert.equal(resultado.chamadas.filter(({ url }) => url.pathname.endsWith("/policiais")).length, 1, "apenas a validação da sessão consulta policiais");
});

test("P1 recebe Banco de Horas e Controle de Escala, sem dados de frota ou inventário", async () => {
  const resultado = await executar({ role: "p1" });
  assert.equal(resultado.status, 200);
  assert.equal(resultado.body.metrics.solicitacoesBancoHorasPendentes, 5);
  assert.equal(resultado.body.metrics.permutasAguardandoAplicacao, 4);
  assert.equal("situacaoViaturas" in resultado.body.metrics, false);
  assert.equal("inventario" in resultado.body.metrics, false);
  assert.equal("permutasAguardandoAnalise" in resultado.body.metrics, false);
});

test("Oficial comum não pode abrir Dashboard no modo Policial", async () => {
  const resultado = await executar({ role: "oficial", modo: "policial" });
  assert.equal(resultado.status, 403);
  assert.equal(resultado.chamadas.some(({ url }) => url.pathname !== "/rest/v1/policiais"), false);
});

test("modo Policial de P1 e Master consulta apenas dados próprios de Licenças", async () => {
  for (const role of ["policial", "p1", "master"]) {
    const resultado = await executar({ role, modo: "policial" });
    assert.equal(resultado.status, 200);
    const consulta = resultado.chamadas.find(({ url }) => url.pathname.endsWith("/licencas_registros"));
    assert.equal(consulta.url.searchParams.get("policial_id"), `eq.${USER_ID}`);
  }
});

test("P1 e Oficial administrativos recebem indicadores médicos administrativos sem campos restritos", async () => {
  for (const role of ["p1", "oficial"]) {
    const resultado = await executar({ role });
    assert.equal(resultado.status, 200);
    assert.equal(resultado.body.metrics.licencas.total, 0);
    const consulta = resultado.chamadas.find(({ url }) => url.pathname.endsWith("/licencas_registros"));
    assert.ok(consulta);
    assert.equal(consulta.url.searchParams.get("select"), "id,policial_id,categoria,estado,entrega_fisica_status,data_inicio,data_fim,retorno_previsto,tipo_documental,excluido_em");
    assert.doesNotMatch(consulta.url.searchParams.get("select"), /cid|medico|crm|anexo|dados_restritos/i);
  }
});

test("retornos previstos administrativos mostram posto e nome de guerra sem dados médicos adicionais", async () => {
  const registroId = "50000000-0000-4000-8000-000000000031";
  const policialId = "10000000-0000-4000-8000-000000000031";
  const resultado = await executar({ role: "oficial", registrosLicencas: [{
    id: registroId, policial_id: policialId, tipo_documental: "LICENCA_ATESTADO", categoria: "LTS",
    estado: "EM_ACOMPANHAMENTO", entrega_fisica_status: "RECEBIDA", data_inicio: dataRelativa(-2),
    data_fim: dataRelativa(1), retorno_previsto: dataRelativa(2), excluido_em: null,
  }], policiais: [{ id: policialId, posto_graduacao: "Soldado", nome_guerra: "Ávila" }] });
  assert.equal(resultado.status, 200);
  assert.deepEqual(resultado.body.metrics.licencas.proximosRetornos[0].policial, { posto_graduacao: "Soldado", nome_guerra: "Ávila" });
  assert.equal(resultado.body.metrics.licencas.proximosRetornos[0].categoria, "LTS");
  assert.doesNotMatch(JSON.stringify(resultado.body.metrics.licencas.proximosRetornos[0]), /cid|diagn[oó]stico|laudo|anexo|medico|crm/i);
  const consulta = resultado.chamadas.find(({ url }) => url.pathname.endsWith("/policiais") && url.searchParams.get("select") === "id,posto_graduacao,nome_guerra");
  assert.ok(consulta);
});

test("P1 escalante não recebe indicadores clínicos nem consulta os registros do módulo", async () => {
  const resultado = await executar({ role: "p1_escalante_servico_ordinario" });
  assert.equal(resultado.status, 200);
  assert.equal("licencas" in resultado.body.metrics, false);
  assert.equal(resultado.chamadas.some(({ url }) => url.pathname.endsWith("/licencas_registros") || url.pathname.endsWith("/licencas_pericias")), false);
});

test("indicadores próprios contam somente os registros da identidade autenticada", async () => {
  const ownId = "70000000-0000-4000-8000-000000000001";
  const otherId = "70000000-0000-4000-8000-000000000002";
  const resultado = await executar({ role: "policial", modo: "policial", registrosLicencas: [
    { id: ownId, policial_id: USER_ID, tipo_documental: "LICENCA_ATESTADO", categoria: "LTS", estado: "EM_ACOMPANHAMENTO", entrega_fisica_status: "PENDENTE", data_inicio: dataRelativa(-1), data_fim: dataRelativa(2), retorno_previsto: dataRelativa(3) },
    { id: otherId, policial_id: "10000000-0000-4000-8000-000000000009", tipo_documental: "LICENCA_ATESTADO", categoria: "ATESTADO", estado: "EM_ACOMPANHAMENTO", entrega_fisica_status: "RECEBIDA", data_inicio: dataRelativa(-1), data_fim: dataRelativa(1), retorno_previsto: dataRelativa(2) },
  ] });
  assert.equal(resultado.status, 200);
  assert.equal(resultado.body.metrics.licencas.total, 1);
  assert.equal(resultado.body.metrics.licencas.ltsAtivas, 1);
  assert.equal(resultado.body.metrics.licencas.aguardandoEntrega, 1);
  const chamada = resultado.chamadas.find(({ url }) => url.pathname.endsWith("/licencas_registros"));
  assert.equal(chamada.url.searchParams.get("policial_id"), `eq.${USER_ID}`);
  assert.equal(JSON.stringify(resultado.body).includes(otherId), false);
});

test("indicadores do Dashboard usam a prorrogação mais recente no período ativo e no retorno", async () => {
  const registroId = "50000000-0000-4000-8000-000000000001";
  const fimEfetivo = dataRelativa(2);
  const resultado = await executar({
    role: "p1",
    registrosLicencas: [{
      id: registroId, policial_id: USER_ID, tipo_documental: "LICENCA_ATESTADO", categoria: "ATESTADO",
      estado: "EM_ACOMPANHAMENTO", entrega_fisica_status: "RECEBIDA", data_inicio: dataRelativa(-2),
      data_fim: dataRelativa(-1), retorno_previsto: dataRelativa(0), excluido_em: null,
    }],
    periodosLicencas: [{ id: "60000000-0000-4000-8000-000000000001", registro_id: registroId, data_fim: fimEfetivo, retorno_previsto: dataRelativa(3), criado_em: "2026-12-08T10:00:00Z" }],
  });
  assert.equal(resultado.status, 200);
  assert.equal(resultado.body.metrics.licencas.afastamentosAtivos, 1);
  assert.equal(resultado.body.metrics.licencas.retornosProximos, 1);
  assert.equal(resultado.body.metrics.licencas.proximosRetornos[0].retorno_previsto, dataRelativa(3));
});

test("Dashboard pagina histórico de períodos acima do limite do PostgREST", async () => {
  const primeiroId = "50000000-0000-4000-8000-000000000011";
  const segundoId = "50000000-0000-4000-8000-000000000012";
  const registrosLicencas = [primeiroId, segundoId].map((id) => ({
    id, policial_id: USER_ID, tipo_documental: "LICENCA_ATESTADO", categoria: "ATESTADO",
    estado: "EM_ACOMPANHAMENTO", entrega_fisica_status: "RECEBIDA", data_inicio: dataRelativa(-2),
    data_fim: dataRelativa(-1), retorno_previsto: dataRelativa(0), excluido_em: null,
  }));
  const periodosLicencas = Array.from({ length: 1001 }, (_, indice) => ({
    id: `70000000-0000-4000-8000-${String(indice + 1).padStart(12, "0")}`, registro_id: primeiroId,
    data_fim: dataRelativa(2), retorno_previsto: dataRelativa(3),
    criado_em: new Date(Date.UTC(2025, 0, 1, 0, 0, indice)).toISOString(),
  }));
  periodosLicencas.push({
    id: "70000000-0000-4000-8000-000000009999", registro_id: segundoId,
    data_fim: dataRelativa(2), retorno_previsto: dataRelativa(3), criado_em: "2024-12-31T23:59:59.000Z",
  });
  const resultado = await executar({ role: "p1", registrosLicencas, periodosLicencas });
  assert.equal(resultado.status, 200);
  assert.equal(resultado.body.metrics.licencas.afastamentosAtivos, 2);
  assert.equal(resultado.body.metrics.licencas.retornosProximos, 2);
});

test("contagens administrativas dos quatro recortes usam critérios compartilhados com a listagem", async () => {
  const registros = [
    { id: "espera", policial_id: USER_ID, categoria: "LTS", estado: "EM_ACOMPANHAMENTO", entrega_fisica_status: "RECEBIDA", data_inicio: dataRelativa(-1), retorno_previsto: dataRelativa(20) },
    { id: "agenda", policial_id: USER_ID, categoria: "LTS", estado: "EM_ACOMPANHAMENTO", entrega_fisica_status: "RECEBIDA", data_inicio: dataRelativa(-1), retorno_previsto: dataRelativa(20) },
    { id: "falta", policial_id: USER_ID, categoria: "LTS", estado: "EM_ACOMPANHAMENTO", entrega_fisica_status: "RECEBIDA", data_inicio: dataRelativa(-1), retorno_previsto: dataRelativa(20) },
    { id: "reagendada", policial_id: USER_ID, categoria: "LTS", estado: "EM_ACOMPANHAMENTO", entrega_fisica_status: "RECEBIDA", data_inicio: dataRelativa(-1), retorno_previsto: dataRelativa(20) },
    { id: "retorno", policial_id: USER_ID, categoria: "ATESTADO", estado: "EM_ACOMPANHAMENTO", entrega_fisica_status: "RECEBIDA", data_inicio: dataRelativa(-1), data_fim: dataRelativa(6), retorno_previsto: dataRelativa(7) },
  ];
  const pericias = [
    { id: "agenda-1", registro_id: "agenda", estado: "AGENDADA", data_hora: new Date(Date.now() + 3_600_000).toISOString() },
    { id: "agenda-2", registro_id: "agenda", estado: "AGENDADA", data_hora: new Date(Date.now() + 7_200_000).toISOString() },
    { id: "falta-1", registro_id: "falta", estado: "FALTA" },
    { id: "falta-2", registro_id: "reagendada", estado: "FALTA" },
    { id: "reagenda-1", registro_id: "reagendada", estado: "AGENDADA", substitui_pericia_id: "falta-2", data_hora: new Date(Date.now() + 10_800_000).toISOString() },
  ];
  for (const role of ["p1", "oficial", "master"]) {
    const resultado = await executar({ role, registrosLicencas: registros, periciasLicencas: pericias });
    assert.equal(resultado.status, 200, role);
    assert.deepEqual({
      aguardandoPericia: resultado.body.metrics.licencas.aguardandoPericia,
      periciasAgendadas: resultado.body.metrics.licencas.periciasAgendadas,
      faltasPendentes: resultado.body.metrics.licencas.faltasPendentesReagendamento,
      retornosProximos: resultado.body.metrics.licencas.retornosProximos,
    }, { aguardandoPericia: 2, periciasAgendadas: 2, faltasPendentes: 1, retornosProximos: 1 }, role);
    assert.doesNotMatch(JSON.stringify(resultado.body.metrics.licencas), /cid|medico|crm|anexo/i);
  }
});
