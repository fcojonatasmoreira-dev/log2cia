import test from "node:test";
import assert from "node:assert/strict";
import { criarSessao, lerSessao, trocarModoSessao } from "../server/api/auth/_session.js";
import handler from "../server/api/licencas/index.js";
import { despacharApi } from "../server/api/gateway.js";

function resposta() {
  return { headers: {}, setHeader(name, value) { this.headers[name] = value; }, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}

function dataRelativa(dias) {
  const atual = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Fortaleza" }).format(new Date());
  const data = new Date(`${atual}T12:00:00-03:00`);
  data.setDate(data.getDate() + dias);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Fortaleza" }).format(data);
}

async function comRelogioFixo(operacao) {
  test.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-16T12:00:00.000Z") });
  try {
    return await operacao();
  } finally {
    test.mock.timers.reset();
  }
}

async function chamada(role, query, modo = "administrativo", titularId = "ator-1", eventosTeste = [], { registrosTeste = [], periciasTeste = [], periodosTeste = [], mimeAnexo = "application/pdf" } = {}) {
  const anteriores = {
    fetch: globalThis.fetch,
    sessionSecret: process.env.SESSION_SECRET,
    supabaseUrl: process.env.SUPABASE_URL,
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  process.env.SESSION_SECRET = "segredo-de-teste-com-comprimento-superior-a-32-caracteres";
  process.env.SUPABASE_URL = "https://supabase.mock.invalid";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test-only";
  const consultas = [];
  const rpcCalls = [];
  const storageRequests = [];
  globalThis.fetch = async (destino, opcoes = {}) => {
    const url = new URL(destino);
    consultas.push(url);
    if (url.pathname === "/rest/v1/policiais" && url.searchParams.get("select") === "*") {
      return Response.json({ id: "ator-1", auth_version: 0, role, is_master: role === "master", credencial_provisionada: true, primeiro_acesso: false });
    }
    if (url.pathname === "/rest/v1/policiais" && url.searchParams.get("select") === "id,nome_guerra,nome_completo,posto_graduacao,numeral,matricula,unidade") {
      const filtroId = url.searchParams.get("id") || "";
      const ids = filtroId.startsWith("eq.") ? [filtroId.slice(3)] : filtroId.match(/^in\.\((.*)\)$/)?.[1]?.split(",") || [];
      const policiais = ids.map((id) => id === "00000000-0000-4000-8000-000000000020"
        ? { id, posto_graduacao: "CB", numeral: "30729", nome_guerra: "C NETO", nome_completo: "Cabo Exemplo Neto", matricula: "30729", unidade: "2CIA" }
        : { id, posto_graduacao: "SD", numeral: "36854", nome_guerra: "SILVA NETO", nome_completo: "Soldado Exemplo Silva Neto", matricula: "36854", unidade: "2CIA" });
      return filtroId.startsWith("eq.") ? Response.json(policiais[0] || null) : Response.json(policiais);
    }
    if (url.pathname === "/rest/v1/policiais") return Response.json({ role, is_master: role === "master" });
    if (url.pathname === "/rest/v1/licencas_registros") {
      if (url.searchParams.has("id")) return Response.json({ id: "00000000-0000-4000-8000-000000000001", policial_id: titularId, categoria: "ATESTADO", data_emissao: "2026-11-30", data_inicio: "2026-12-01", dias_prescritos: 1, data_fim: "2026-12-01", retorno_previsto: "2026-12-02", origem: "DIGITAL_POLICIAL", entrega_fisica_status: "PENDENTE", estado: "EM_ACOMPANHAMENTO" });
      let registros = registrosTeste;
      const filtroPolicial = url.searchParams.get("policial_id");
      if (filtroPolicial?.startsWith("eq.")) registros = registros.filter((item) => item.policial_id === filtroPolicial.slice(3));
      const categoria = url.searchParams.get("categoria");
      if (categoria?.startsWith("eq.")) registros = registros.filter((item) => item.categoria === categoria.slice(3));
      const estado = url.searchParams.get("estado");
      if (estado?.startsWith("eq.")) registros = registros.filter((item) => item.estado === estado.slice(3));
      return Response.json(registros);
    }
    if (url.pathname === "/rest/v1/licencas_anexos" && url.searchParams.has("id")) return Response.json({ id: "00000000-0000-4000-8000-000000000002", registro_id: "00000000-0000-4000-8000-000000000001", objeto_path: "ator-1/registro/arquivo.pdf", nome_original: "arquivo.pdf", mime_type: mimeAnexo, tamanho_bytes: 12, estado: "VALIDADO" });
    if (url.pathname === "/rest/v1/licencas_eventos") return Response.json(eventosTeste);
    if (url.pathname === "/rest/v1/licencas_pericias") {
      const ids = url.searchParams.get("registro_id")?.match(/^in\.\((.*)\)$/)?.[1]?.split(",") || [];
      return Response.json(periciasTeste.filter((item) => ids.includes(item.registro_id)));
    }
    if (url.pathname === "/rest/v1/licencas_periodos") {
      const filtroRegistro = url.searchParams.get("registro_id") || "";
      const ids = filtroRegistro.startsWith("eq.") ? [filtroRegistro.slice(3)] : filtroRegistro.match(/^in\.\((.*)\)$/)?.[1]?.split(",") || [];
      const resultados = periodosTeste.filter((item) => ids.includes(item.registro_id))
        .sort((a, b) => String(b.criado_em || "").localeCompare(String(a.criado_em || "")) || String(b.id).localeCompare(String(a.id)));
      const range = new Headers(opcoes.headers || {}).get("range")?.match(/^(\d+)-(\d+)$/);
      const inicio = range ? Number(range[1]) : Number(url.searchParams.get("offset") || 0);
      const fim = range ? Number(range[2]) + 1 : inicio + Number(url.searchParams.get("limit") || resultados.length);
      const pagina = resultados.slice(inicio, Math.min(fim, inicio + 100));
      const contentRange = pagina.length ? `${inicio}-${inicio + pagina.length - 1}/${resultados.length}` : `*/${resultados.length}`;
      return Response.json(pagina, { headers: { "content-range": contentRange } });
    }
    if (url.pathname === "/rest/v1/licencas_anexos") return Response.json([]);
    if (url.pathname === "/rest/v1/licencas_dados_restritos") return Response.json({ registro_id: "00000000-0000-4000-8000-000000000001", cid: "Z00.0", medico_nome: "Dra. Exemplo", crm_uf: "12345/CE" });
    if (url.pathname === "/rest/v1/rpc/licencas_operar_v2") {
      rpcCalls.push(JSON.parse(opcoes.body));
      return Response.json({ auditado: true });
    }
    if (url.pathname.includes("/storage/v1/object/sign/")) {
      storageRequests.push(JSON.parse(opcoes.body || "{}"));
      return Response.json({ signedURL: "/object/sign/licencas-medicas/arquivo.pdf?token=temporary" });
    }
    return Response.json({ message: `Consulta inesperada: ${url.pathname}` }, { status: 500 });
  };
  try {
    const res = resposta();
    let token = criarSessao({ id: "ator-1", auth_version: 0, role, is_master: role === "master" });
    const sessao = lerSessao({ headers: { cookie: `log2cia_session=${token}` } });
    if (sessao?.modo !== modo) token = trocarModoSessao(sessao, modo);
    const cookie = `log2cia_session=${token}`;
    await handler({ method: "GET", query, headers: { cookie } }, res);
    return { res, consultas, rpcCalls, storageRequests };
  } finally {
    globalThis.fetch = anteriores.fetch;
    for (const [nome, valor] of [["SESSION_SECRET", anteriores.sessionSecret], ["SUPABASE_URL", anteriores.supabaseUrl], ["SUPABASE_SERVICE_ROLE_KEY", anteriores.serviceRoleKey]]) {
      if (valor === undefined) delete process.env[nome];
      else process.env[nome] = valor;
    }
  }
}

async function mutacao(role, modo, body, { rpcError, localDiagnostic = false, vercelLocalDiagnostic = false, viaGateway = false, vercelEnv, host = "localhost:3000", production = false, titularId, arquivoValido = true, categoria = "LTS", registroEstado = "EM_ACOMPANHAMENTO", tipoDocumental = "LICENCA_ATESTADO" } = {}) {
  const actorId = "00000000-0000-4000-8000-000000000010";
  const anteriores = {
    fetch: globalThis.fetch,
    sessionSecret: process.env.SESSION_SECRET,
    supabaseUrl: process.env.SUPABASE_URL,
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
    nodeEnv: process.env.NODE_ENV,
    vercel: process.env.VERCEL,
    vercelEnv: process.env.VERCEL_ENV,
    localDiagnosticFlag: process.env.LOG2CIA_DIAGNOSTICO_LICENCAS_LOCAL,
  };
  process.env.SESSION_SECRET = "segredo-de-teste-com-comprimento-superior-a-32-caracteres";
  process.env.SUPABASE_URL = "https://supabase.mock.invalid";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test-only";
  if (localDiagnostic) {
    process.env.NODE_ENV = "development";
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
  }
  if (vercelLocalDiagnostic) {
    process.env.VERCEL_ENV = vercelEnv || "development";
    process.env.LOG2CIA_DIAGNOSTICO_LICENCAS_LOCAL = "1";
  }
  if (production) process.env.NODE_ENV = "production";
  const rpcCalls = [];
  const databaseCalls = [];
  const anexoId = "00000000-0000-4000-8000-000000000099";
  const assinaturaPdf = arquivoValido
    ? new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55, 10, 37, 226, 227])
    : new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  globalThis.fetch = async (destino, opcoes = {}) => {
    const url = new URL(destino);
    databaseCalls.push({ path: url.pathname, method: opcoes.method || "GET" });
    if (url.pathname === "/rest/v1/policiais") {
      if (url.searchParams.get("select") === "id,unidade") {
        const outraUnidade = url.searchParams.get("id") === "eq.00000000-0000-4000-8000-000000000030";
        return Response.json({ id: body.policial_id, unidade: outraUnidade ? "15BPM" : "2CIA" });
      }
      return Response.json({ id: actorId, auth_version: 0, role, unidade: "2CIA", is_master: role === "master", credencial_provisionada: true, primeiro_acesso: false });
    }
    if (url.pathname === "/rest/v1/licencas_registros") {
      return Response.json({ id: body.registro_id, policial_id: titularId || actorId, categoria, tipo_documental: tipoDocumental, estado: registroEstado, excluido_em: null });
    }
    if (url.pathname === "/rest/v1/licencas_anexos") {
      return Response.json({ id: body.anexo_id || anexoId, registro_id: body.registro_id, objeto_path: `${actorId}/${body.registro_id}/teste.pdf`, nome_original: "teste.pdf", mime_type: "application/pdf", tamanho_bytes: assinaturaPdf.length, estado: "PENDENTE_VALIDACAO" });
    }
    if (["/rest/v1/rpc/licencas_operar_v2", "/rest/v1/rpc/licencas_operar_v3", "/rest/v1/rpc/licencas_operar_v4", "/rest/v1/rpc/licencas_operar_v5"].includes(url.pathname)) {
      const chamadaRpc = JSON.parse(opcoes.body);
      chamadaRpc.__rpc_name = url.pathname.split("/").at(-1);
      rpcCalls.push(chamadaRpc);
      if (rpcError) return Response.json(rpcError, { status: 403 });
      if (chamadaRpc.p_acao === "anexo_reservar") return Response.json({ anexo_id: anexoId });
      if (chamadaRpc.p_acao === "laudo_reservar") return Response.json({ anexo_id: anexoId, tipo_anexo: "LAUDO_PERICIA" });
      if (["anexo_validar", "anexo_rejeitar"].includes(chamadaRpc.p_acao)) return Response.json({ anexo_id: anexoId, estado: chamadaRpc.p_acao === "anexo_validar" ? "VALIDADO" : "REJEITADO" });
      return Response.json({ id: "00000000-0000-4000-8000-000000000001", data_fim: "2026-12-01", retorno_previsto: "2026-12-02", categoria: "ATESTADO" });
    }
    if (url.pathname.includes("/storage/v1/object/upload/sign/")) return Response.json({ url: "/object/upload/sign/licencas-medicas/teste.pdf?token=upload-token" });
    if (url.pathname.includes("/storage/v1/object/")) return new Response(assinaturaPdf, { headers: { "content-type": "application/pdf" } });
    return Response.json({ message: `Consulta inesperada: ${url.pathname}` }, { status: 500 });
  };
  try {
    const res = resposta();
    let token = criarSessao({ id: actorId, auth_version: 0, role, is_master: role === "master" });
    const sessao = lerSessao({ headers: { cookie: `log2cia_session=${token}` } });
    if (sessao?.modo !== modo) token = trocarModoSessao(sessao, modo);
    const cookie = `log2cia_session=${token}`;
    const req = { method: "POST", body, headers: { cookie, host } };
    if (localDiagnostic) req.__log2ciaLocalApi = true;
    if (viaGateway) {
      req.query = { __dispatch: "licencas" };
      await despacharApi(req, res);
    } else {
      await handler(req, res);
    }
    return { res, rpcCalls, databaseCalls };
  } finally {
    globalThis.fetch = anteriores.fetch;
    for (const [nome, valor] of [["SESSION_SECRET", anteriores.sessionSecret], ["SUPABASE_URL", anteriores.supabaseUrl], ["SUPABASE_SERVICE_ROLE_KEY", anteriores.serviceRoleKey], ["NODE_ENV", anteriores.nodeEnv], ["VERCEL", anteriores.vercel], ["VERCEL_ENV", anteriores.vercelEnv], ["LOG2CIA_DIAGNOSTICO_LICENCAS_LOCAL", anteriores.localDiagnosticFlag]]) {
      if (valor === undefined) delete process.env[nome];
      else process.env[nome] = valor;
    }
  }
}

test("backend autoriza listagem administrativa de P1, Oficial e Master", async () => {
  for (const role of ["p1", "oficial", "master"]) {
    const { res, consultas } = await chamada(role, {});
    assert.equal(res.statusCode, 200, role);
    assert.deepEqual(res.body.registros, []);
    assert.ok(consultas.some((url) => url.pathname === "/rest/v1/licencas_registros"), role);
  }
});

test("conclusão e reabertura administrativas enviam ator da sessão somente para a RPC v3", async () => {
  const id = "00000000-0000-4000-8000-000000000001";
  for (const role of ["p1", "master"]) {
    const concluir = await mutacao(role, "administrativo", {
      acao: "concluir_acompanhamento", registro_id: id, observacao_administrativa: "Conferência administrativa concluída.",
    });
    assert.equal(concluir.res.statusCode, 200, `${role} conclui`);
    assert.equal(concluir.rpcCalls.length, 1);
    assert.equal(concluir.rpcCalls[0].p_acao, "concluir_acompanhamento");
    assert.equal(concluir.rpcCalls[0].p_ator_id, "00000000-0000-4000-8000-000000000010");
    assert.equal(concluir.rpcCalls[0].p_dados.modo_acesso, "administrativo");

    const reabrir = await mutacao(role, "administrativo", {
      acao: "reabrir_acompanhamento", registro_id: id, justificativa: "Revisão documental solicitada pela unidade.",
    });
    assert.equal(reabrir.res.statusCode, 200, `${role} reabre`);
    assert.equal(reabrir.rpcCalls[0].p_acao, "reabrir_acompanhamento");
    assert.equal(reabrir.rpcCalls[0].p_ator_id, "00000000-0000-4000-8000-000000000010");
  }
});

test("conclusão e reabertura negam perfis sem autorização antes da RPC", async () => {
  const id = "00000000-0000-4000-8000-000000000001";
  for (const [role, modo] of [["oficial", "administrativo"], ["p1", "policial"], ["policial", "policial"]]) {
    for (const acao of ["concluir_acompanhamento", "reabrir_acompanhamento"]) {
      const resultado = await mutacao(role, modo, {
        acao, registro_id: id, justificativa: "Revisão documental solicitada pela unidade.",
      });
      assert.equal(resultado.res.statusCode, 403, `${role}/${modo}/${acao}`);
      assert.equal(resultado.rpcCalls.length, 0, `${role}/${modo}/${acao}`);
    }
  }
});

test("reabertura exige justificativa administrativa e recusa texto clínico antes da RPC", async () => {
  const id = "00000000-0000-4000-8000-000000000001";
  for (const justificativa of ["", "curta", "Revisão CID-10 solicitada pela unidade."]) {
    const resultado = await mutacao("p1", "administrativo", { acao: "reabrir_acompanhamento", registro_id: id, justificativa });
    assert.equal(resultado.res.statusCode, 400);
    assert.equal(resultado.rpcCalls.length, 0);
  }
});

test("API apresenta bloqueios de pré-condição e conflito de estado como conflito recuperável", async () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const pendencia = await mutacao("p1", "administrativo", {
    acao: "concluir_acompanhamento", registro_id: id,
  }, { rpcError: { code: "55000", message: "O período de afastamento ainda não terminou." } });
  assert.equal(pendencia.res.statusCode, 409);
  assert.match(pendencia.res.body.error, /período.*não terminou/i);
  const corrida = await mutacao("master", "administrativo", {
    acao: "reabrir_acompanhamento", registro_id: id, justificativa: "Revisão administrativa solicitada.",
  }, { rpcError: { code: "40001", message: "estado mudou" } });
  assert.equal(corrida.res.statusCode, 409);
  assert.match(corrida.res.body.error, /estado do registro mudou/i);
});

test("listagem filtra intervalos após obter o fim efetivo e preserva categoria", async () => {
  const { res, consultas } = await chamada("p1", {
    categoria: "LTS", periodo_inicio: "2026-11-01", periodo_fim: "2026-11-30",
  });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.registros, []);
  const consulta = consultas.find((url) => url.pathname === "/rest/v1/licencas_registros");
  assert.equal(consulta.searchParams.get("categoria"), "eq.LTS");
  assert.equal(consulta.searchParams.has("or"), false);
  assert.equal(consulta.searchParams.get("limit"), "1000", "os candidatos são paginados antes do limite de 100 registros retornados");
});

test("filtro de comparecimento preserva o recorte sem exigir dados de afastamento", async () => {
  const { res, consultas } = await chamada("p1", {
    tipo_documental: "DECLARACAO_COMPARECIMENTO", periodo_inicio: "2026-11-01", periodo_fim: "2026-11-30",
  });
  assert.equal(res.statusCode, 200);
  const consulta = consultas.find((url) => url.pathname === "/rest/v1/licencas_registros");
  assert.equal(consulta.searchParams.has("data_comparecimento"), false);
  assert.equal(res.body.total, 0);
});

test("situação temporal e filtro usam o último período registrado", async () => {
  const registroId = "00000000-0000-4000-8000-000000000041";
  const registrosTeste = [{
    id: registroId, policial_id: "ator-1", tipo_documental: "LICENCA_ATESTADO", categoria: "ATESTADO",
    data_inicio: dataRelativa(-4), data_fim: dataRelativa(-1), estado: "EM_ACOMPANHAMENTO",
    entrega_fisica_status: "RECEBIDA", excluido_em: null,
  }];
  const periodosTeste = [{
    id: "00000000-0000-4000-8000-000000000042", registro_id: registroId,
    data_fim: dataRelativa(1), criado_em: "2026-12-08T12:00:00.000Z",
  }];
  const { res } = await chamada("p1", { situacao_temporal: "EM_ANDAMENTO" }, "administrativo", "ator-1", [], { registrosTeste, periodosTeste });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.total, 1);
  assert.equal(res.body.registros[0].data_fim_efetiva, dataRelativa(1));
});

test("consulta paginada encontra o período recente após histórico acima do limite do PostgREST", async () => {
  const primeiroId = "00000000-0000-4000-8000-000000000051";
  const segundoId = "00000000-0000-4000-8000-000000000052";
  const registrosTeste = [primeiroId, segundoId].map((id) => ({
    id, policial_id: "ator-1", tipo_documental: "LICENCA_ATESTADO", categoria: "ATESTADO",
    data_inicio: dataRelativa(-4), data_fim: dataRelativa(-1), estado: "EM_ACOMPANHAMENTO",
    entrega_fisica_status: "RECEBIDA", excluido_em: null,
  }));
  const periodosTeste = Array.from({ length: 1001 }, (_, indice) => ({
    id: `60000000-0000-4000-8000-${String(indice + 1).padStart(12, "0")}`,
    registro_id: primeiroId,
    data_fim: indice === 1000 ? dataRelativa(2) : "2026-12-07",
    criado_em: new Date(Date.UTC(2025, 0, 1, 0, 0, indice)).toISOString(),
  }));
  periodosTeste.push({
    id: "60000000-0000-4000-8000-000000009999", registro_id: segundoId,
    data_fim: dataRelativa(2), criado_em: "2024-12-31T23:59:59.000Z",
  });
  const { res } = await chamada("p1", { situacao_temporal: "EM_ANDAMENTO" }, "administrativo", "ator-1", [], { registrosTeste, periodosTeste });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.total, 2);
  assert.deepEqual(res.body.registros.map(({ data_fim_efetiva }) => data_fim_efetiva), [dataRelativa(2), dataRelativa(2)]);
});

test("listagem enriquece cada registro somente com a identidade ligada ao policial_id", async () => {
  const titularId = "00000000-0000-4000-8000-000000000030";
  const registro = { id: "registro-identidade", policial_id: titularId, categoria: "ATESTADO", estado: "EM_ACOMPANHAMENTO" };
  const { res, consultas } = await chamada("p1", { acao: "lista" }, "administrativo", "ator-1", [], { registrosTeste: [registro] });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.registros[0].policial.id, titularId);
  assert.equal(res.body.registros[0].policial.nome_guerra, "SILVA NETO");
  assert.ok(consultas.some((url) => url.pathname === "/rest/v1/policiais" && url.searchParams.get("id") === `in.(${titularId})`));
});

test("indicadores e listagens administrativas usam o mesmo recorte sem campos clínicos", async () => comRelogioFixo(async () => {
  const titular = "ator-1";
  const outro = "policial-2";
  const registrosTeste = [
    { id: "espera", policial_id: titular, categoria: "LTS", estado: "EM_ACOMPANHAMENTO", data_inicio: dataRelativa(-14), data_fim: dataRelativa(13), retorno_previsto: dataRelativa(14), entrega_fisica_status: "RECEBIDA" },
    { id: "agenda", policial_id: titular, categoria: "LTS", estado: "EM_ACOMPANHAMENTO", data_inicio: dataRelativa(-14), data_fim: dataRelativa(13), retorno_previsto: dataRelativa(14), entrega_fisica_status: "RECEBIDA" },
    { id: "falta", policial_id: titular, categoria: "LTS", estado: "EM_ACOMPANHAMENTO", data_inicio: dataRelativa(-14), data_fim: dataRelativa(13), retorno_previsto: dataRelativa(14), entrega_fisica_status: "RECEBIDA" },
    { id: "reagendada", policial_id: titular, categoria: "LTS", estado: "EM_ACOMPANHAMENTO", data_inicio: dataRelativa(-14), data_fim: dataRelativa(13), retorno_previsto: dataRelativa(14), entrega_fisica_status: "RECEBIDA" },
    { id: "retorno", policial_id: titular, categoria: "ATESTADO", estado: "EM_ACOMPANHAMENTO", data_inicio: dataRelativa(-1), data_fim: dataRelativa(2), retorno_previsto: dataRelativa(3), entrega_fisica_status: "RECEBIDA" },
    { id: "terceiro", policial_id: outro, categoria: "LTS", estado: "EM_ACOMPANHAMENTO", data_inicio: dataRelativa(-14), data_fim: dataRelativa(13), retorno_previsto: dataRelativa(14), entrega_fisica_status: "RECEBIDA" },
  ];
  const periciasTeste = [
    { id: "agenda-evento", registro_id: "agenda", estado: "AGENDADA", data_hora: "2026-12-03T10:00:00Z" },
    { id: "falta-evento", registro_id: "falta", estado: "FALTA" },
    { id: "falta-reagendada", registro_id: "reagendada", estado: "FALTA" },
    { id: "nova-agenda", registro_id: "reagendada", estado: "AGENDADA", substitui_pericia_id: "falta-reagendada", data_hora: "2026-12-04T10:00:00Z" },
    { id: "falta-terceiro", registro_id: "terceiro", estado: "FALTA" },
  ];
  const casos = [
    ["lts_aguardando_pericia", ["espera", "falta", "terceiro"]],
    ["pericias_agendadas", ["agenda", "reagendada"]],
    ["faltas_sem_agendamento", ["falta", "terceiro"]],
    ["retornos_proximos_7_dias", ["retorno"]],
  ];
  for (const role of ["p1", "oficial", "master"]) {
    for (const [indicador, idsEsperados] of casos) {
      const queryBase = indicador === "faltas_sem_agendamento" ? { categoria: "LTS" } : {};
      const { res, consultas } = await chamada(role, { acao: "lista", indicador, ...queryBase }, "administrativo", titular, [], { registrosTeste, periciasTeste });
      assert.equal(res.statusCode, 200, `${role}:${indicador}`);
      assert.deepEqual(res.body.registros.map((item) => item.id), idsEsperados, `${role}:${indicador}`);
      assert.equal(res.body.total, idsEsperados.length, `${role}:${indicador}`);
      assert.equal(res.body.dados_clinicos_incluidos, false);
      assert.doesNotMatch(JSON.stringify(res.body), /cid|medico|crm|anexo/i);
      if (queryBase.categoria) {
        const consulta = consultas.find((url) => url.pathname === "/rest/v1/licencas_registros" && url.searchParams.get("select")?.startsWith("id,"));
        assert.equal(consulta.searchParams.get("categoria"), "eq.LTS");
      }
    }
  }
}));

test("retornos próximos incluem hoje + 7 dias e excluem hoje + 8 dias", async () => comRelogioFixo(async () => {
  const hojeMais = (dias) => ({
    id: `retorno-${dias}-dias`, policial_id: "ator-1", categoria: "LTS", estado: "EM_ACOMPANHAMENTO",
    data_inicio: dataRelativa(-1), data_fim: dataRelativa(dias - 1), retorno_previsto: dataRelativa(dias),
  });
  const { res } = await chamada("master", { acao: "lista", indicador: "retornos_proximos_7_dias" }, "administrativo", "ator-1", [], {
    registrosTeste: [hojeMais(7), hojeMais(8)],
  });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.registros.map((item) => item.id), ["retorno-7-dias"]);
}));

test("recorte de indicador no modo Policial usa somente os registros e perícias próprios", async () => {
  const registrosTeste = [
    { id: "proprio", policial_id: "ator-1", categoria: "LTS", estado: "EM_ACOMPANHAMENTO", data_inicio: "2026-12-01", data_fim: "2026-12-19", retorno_previsto: "2026-12-20", entrega_fisica_status: "RECEBIDA" },
    { id: "alheio", policial_id: "policial-2", categoria: "LTS", estado: "EM_ACOMPANHAMENTO", data_inicio: "2026-12-01", data_fim: "2026-12-19", retorno_previsto: "2026-12-20", entrega_fisica_status: "RECEBIDA" },
  ];
  const periciasTeste = [
    { id: "falta-propria", registro_id: "proprio", estado: "FALTA" },
    { id: "falta-alheia", registro_id: "alheio", estado: "FALTA" },
  ];
  const { res, consultas } = await chamada("policial", { acao: "lista", indicador: "faltas_sem_agendamento" }, "policial", "ator-1", [], { registrosTeste, periciasTeste });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.registros.map((item) => item.id), ["proprio"]);
  const consultaRegistros = consultas.find((url) => url.pathname === "/rest/v1/licencas_registros" && url.searchParams.get("select")?.startsWith("id,"));
  assert.equal(consultaRegistros.searchParams.get("policial_id"), "eq.ator-1");
  const consultaPericias = consultas.find((url) => url.pathname === "/rest/v1/licencas_pericias");
  assert.equal(consultaPericias.searchParams.get("registro_id"), "in.(proprio)");
});

test("indicadores administrativos preservam acesso de P1, Oficial e Master e negam demais perfis", async () => {
  for (const role of ["p1", "oficial", "master"]) {
    const { res } = await chamada(role, { acao: "indicadores" });
    assert.equal(res.statusCode, 200, role);
    assert.deepEqual(Object.keys(res.body.indicadores).sort(), ["atestados", "aguardando_entrega", "aguardando_pericia", "declaracoes_comparecimento", "lts", "pericias_agendadas", "total"].sort());
  }
  for (const role of ["p1_escalante_servico_ordinario", "p4"]) {
    const respostaBloqueada = await chamada(role, { acao: "indicadores" });
    assert.equal(respostaBloqueada.res.statusCode, 403, role);
    assert.equal(respostaBloqueada.consultas.filter((url) => url.pathname.startsWith("/rest/v1/licencas_")).length, 0, role);
  }
});

test("policial, P1 e Master em modo Policial consultam indicadores somente dos próprios registros", async () => {
  const idsTerceiro = "00000000-0000-4000-8000-000000000099";
  for (const role of ["policial", "p1", "master"]) {
    const { res, consultas } = await chamada(role, { acao: "indicadores", policial_id: idsTerceiro }, "policial");
    assert.equal(res.statusCode, 200, role);
    assert.deepEqual(res.body.indicadores, {
      total: 0, atestados: 0, lts: 0, declaracoes_comparecimento: 0, aguardando_entrega: 0, aguardando_pericia: 0, pericias_agendadas: 0,
    }, role);
    const consultasRegistros = consultas.filter((url) => url.pathname === "/rest/v1/licencas_registros");
    assert.ok(consultasRegistros.length > 0, role);
    assert.ok(consultasRegistros.every((url) => url.searchParams.get("policial_id") === "eq.ator-1"), role);
    assert.ok(consultasRegistros.every((url) => url.searchParams.get("policial_id") !== `eq.${idsTerceiro}`), role);
  }
});

test("listagem em modo Policial ignora policial_id arbitrário e restringe pelo usuário autenticado", async () => {
  const { res, consultas } = await chamada("policial", { policial_id: "00000000-0000-4000-8000-000000000099" }, "policial");
  assert.equal(res.statusCode, 200);
  const consulta = consultas.find((url) => url.pathname === "/rest/v1/licencas_registros");
  assert.equal(consulta.searchParams.get("policial_id"), "eq.ator-1");
});

test("backend retorna campos médicos no detalhe para P1, Oficial e Master em modo Administrativo", async () => {
  for (const role of ["p1", "oficial", "master"]) {
    const { res } = await chamada(role, { acao: "detalhe", id: "00000000-0000-4000-8000-000000000001" });
    assert.equal(res.statusCode, 200, role);
    assert.equal(res.body.dados_restritos.cid, "Z00.0", role);
    assert.equal(res.body.dados_restritos.medico_nome, "Dra. Exemplo", role);
    assert.deepEqual(res.body.anexos, [], role);
  }
});

test("Policial titular lê os próprios dados em modo Policial e não lê registro alheio", async () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const proprio = await chamada("policial", { acao: "detalhe", id }, "policial", "ator-1");
  assert.equal(proprio.res.statusCode, 200);
  assert.equal(proprio.res.body.dados_restritos.cid, "Z00.0");
  const alheio = await chamada("policial", { acao: "detalhe", id }, "policial", "policial-2");
  assert.equal(alheio.res.statusCode, 403);
});

test("P1 e Master em modo Policial listam e abrem somente os próprios registros", async () => {
  const id = "00000000-0000-4000-8000-000000000001";
  for (const role of ["p1", "master"]) {
    const lista = await chamada(role, {}, "policial");
    assert.equal(lista.res.statusCode, 200, `${role} lista próprios`);
    const consulta = lista.consultas.find((url) => url.pathname === "/rest/v1/licencas_registros");
    assert.equal(consulta.searchParams.get("policial_id"), "eq.ator-1", role);

    const proprio = await chamada(role, { acao: "detalhe", id }, "policial", "ator-1");
    assert.equal(proprio.res.statusCode, 200, `${role} detalhe próprio`);
    const alheio = await chamada(role, { acao: "detalhe", id }, "policial", "policial-2");
    assert.equal(alheio.res.statusCode, 403, `${role} detalhe alheio`);
  }
});

test("detalhe inclui identificação pública do responsável por evento autorizado", async () => {
  const atorId = "00000000-0000-4000-8000-000000000020";
  const eventos = [{ id: 1, registro_id: "00000000-0000-4000-8000-000000000001", ator_id: atorId, tipo: "PERICIA_AGENDADA", pericia_id: "00000000-0000-4000-8000-000000000003", dados: {}, criado_em: "2026-12-01T12:00:00.000Z" }];
  const { res, consultas } = await chamada("policial", { acao: "detalhe", id: eventos[0].registro_id }, "policial", "ator-1", eventos);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.eventos[0].ator, { id: atorId, posto_graduacao: "CB", numeral: "30729", nome_guerra: "C NETO", nome_completo: "Cabo Exemplo Neto", matricula: "30729", unidade: "2CIA" });
  assert.ok(consultas.some((url) => url.pathname === "/rest/v1/policiais" && url.searchParams.has("id")));
});

test("observação de conclusão no histórico fica restrita ao modo Administrativo P1/Master", async () => {
  const evento = {
    id: 2, registro_id: "00000000-0000-4000-8000-000000000001", ator_id: "00000000-0000-0000-0000-000000000000",
    tipo: "ESTADO_ALTERADO", dados: {
      acao: "CONCLUSAO_ACOMPANHAMENTO", estado_anterior: "EM_ACOMPANHAMENTO", estado_posterior: "CONCLUIDO",
      observacao_administrativa: "Revisão administrativa.",
    }, criado_em: "2026-12-08T12:00:00.000Z",
  };
  for (const role of ["p1", "master"]) {
    const { res } = await chamada(role, { acao: "detalhe", id: evento.registro_id }, "administrativo", "ator-1", [evento]);
    assert.equal(res.statusCode, 200, role);
    assert.equal(res.body.eventos[0].dados.observacao_administrativa, evento.dados.observacao_administrativa, role);
  }
  for (const role of ["policial", "oficial"]) {
    const { res } = await chamada(role, { acao: "detalhe", id: evento.registro_id }, role === "policial" ? "policial" : "administrativo", "ator-1", [evento]);
    assert.equal(res.statusCode, 200, role);
    assert.equal(res.body.eventos[0].dados.acao, evento.dados.acao, role);
    assert.equal(Object.hasOwn(res.body.eventos[0].dados, "observacao_administrativa"), false, role);
  }
});

test("detalhe carrega identidade e matrícula do titular pelo ID exato do registro", async () => {
  const titularId = "00000000-0000-4000-8000-000000000030";
  const { res, consultas } = await chamada("p1", { acao: "detalhe", id: "00000000-0000-4000-8000-000000000001" }, "administrativo", titularId);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.registro.policial.id, titularId);
  assert.equal(res.body.registro.policial.matricula, "36854");
  assert.equal(res.body.registro.policial.nome_guerra, "SILVA NETO");
  assert.ok(consultas.some((url) => url.pathname === "/rest/v1/policiais" && url.searchParams.get("id") === `eq.${titularId}`));
});

test("documentos recebem URL temporária e evento de auditoria para os perfis autorizados", async () => {
  const idAnexo = "00000000-0000-4000-8000-000000000002";
  for (const role of ["p1", "oficial", "master"]) {
    const { res, rpcCalls } = await chamada(role, { acao: "anexo_download", id: idAnexo });
    assert.equal(res.statusCode, 200, role);
    assert.equal(res.body.expira_em_segundos, 60, role);
    assert.equal(rpcCalls.length, 1, role);
    assert.equal(rpcCalls[0].p_acao, "anexo_url_emitida", role);
    assert.equal(rpcCalls[0].p_ator_id, "ator-1", role);
    assert.equal(rpcCalls[0].p_dados.anexo_id, idAnexo, role);
    assert.equal(rpcCalls[0].p_dados.modo_acesso, "administrativo", role);
  }
  const titular = await chamada("policial", { acao: "anexo_download", id: idAnexo }, "policial");
  assert.equal(titular.res.statusCode, 200);
  assert.equal(titular.rpcCalls[0].p_acao, "anexo_url_emitida");
  assert.equal(titular.rpcCalls[0].p_ator_id, "ator-1");
  assert.equal(titular.rpcCalls[0].p_dados.modo_acesso, "policial");

  const masterProprio = await chamada("master", { acao: "anexo_download", id: idAnexo }, "policial");
  assert.equal(masterProprio.res.statusCode, 200);
  assert.equal(masterProprio.rpcCalls[0].p_ator_id, "ator-1");
  assert.equal(masterProprio.rpcCalls[0].p_dados.modo_acesso, "policial");
  const masterAlheio = await chamada("master", { acao: "anexo_download", id: idAnexo }, "policial", "policial-2");
  assert.equal(masterAlheio.res.statusCode, 403);
  assert.equal(masterAlheio.rpcCalls.length, 0);
});

test("pré-visualização emite URL temporária inline após a mesma autorização e auditoria", async () => {
  const idAnexo = "00000000-0000-4000-8000-000000000002";
  const { res, rpcCalls, storageRequests } = await chamada("p1", { acao: "anexo_download", id: idAnexo, visualizar: "1" });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.expira_em_segundos, 60);
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0].p_acao, "anexo_url_emitida");
  assert.equal(storageRequests[0].expiresIn, 60);
  assert.notEqual(storageRequests[0].download, true);
  const formatoInvalido = await chamada("p1", { acao: "anexo_download", id: idAnexo, visualizar: "1" }, "administrativo", "ator-1", [], { mimeAnexo: "text/plain" });
  assert.equal(formatoInvalido.res.statusCode, 415);
  assert.equal(formatoInvalido.storageRequests.length, 0);
  assert.equal(formatoInvalido.rpcCalls.length, 0);
});

test("não permite marcar anexo validado sem a inspeção da assinatura pelo servidor", async () => {
  const anteriores = {
    fetch: globalThis.fetch,
    sessionSecret: process.env.SESSION_SECRET,
    supabaseUrl: process.env.SUPABASE_URL,
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  process.env.SESSION_SECRET = "segredo-de-teste-com-comprimento-superior-a-32-caracteres";
  process.env.SUPABASE_URL = "https://supabase.mock.invalid";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test-only";
  const chamadasRpc = [];
  globalThis.fetch = async (destino, opcoes = {}) => {
    const url = new URL(destino);
    if (url.pathname === "/rest/v1/policiais") return Response.json({ id: "ator-1", auth_version: 0, role: "p1", credencial_provisionada: true, primeiro_acesso: false });
    if (url.pathname === "/rest/v1/rpc/licencas_operar_v2") chamadasRpc.push(opcoes.body);
    return Response.json({});
  };
  try {
    const res = resposta();
    const cookie = `log2cia_session=${criarSessao({ id: "ator-1", auth_version: 0, modo: "administrativo" })}`;
    await handler({ method: "POST", headers: { cookie }, body: { acao: "anexo_validar", registro_id: "00000000-0000-4000-8000-000000000001", anexo_id: "00000000-0000-4000-8000-000000000002" } }, res);
    assert.equal(res.statusCode, 400);
    assert.equal(chamadasRpc.length, 0);
  } finally {
    globalThis.fetch = anteriores.fetch;
    for (const [nome, valor] of [["SESSION_SECRET", anteriores.sessionSecret], ["SUPABASE_URL", anteriores.supabaseUrl], ["SUPABASE_SERVICE_ROLE_KEY", anteriores.serviceRoleKey]]) {
      if (valor === undefined) delete process.env[nome];
      else process.env[nome] = valor;
    }
  }
});

test("backend nega detalhe ao P1 escalante e listagem a perfis não autorizados", async () => {
  for (const [role, query, modo] of [
    ["p1_escalante_servico_ordinario", { acao: "detalhe", id: "00000000-0000-4000-8000-000000000001" }, "administrativo"],
    ["p4", {}, "administrativo"],
    ["p4", {}, "policial"],
  ]) {
    const { res, consultas } = await chamada(role, query, modo);
    assert.equal(res.statusCode, 403, role);
    assert.equal(res.headers["Cache-Control"], "private, no-store, max-age=0");
    assert.equal(consultas.filter((url) => url.pathname.startsWith("/rest/v1/licencas_")).length, 0);
  }
});

test("cadastro digital próprio passa pelo backend e cadastro em nome de terceiro é negado", async () => {
  const actorId = "00000000-0000-4000-8000-000000000010";
  const dados = { acao: "criar", origem: "DIGITAL_POLICIAL", policial_id: actorId, data_emissao: "2026-11-30", data_inicio: "2026-12-01", dias_prescritos: 1, medico_nome: "Dra. Teste", crm_uf: "12345/CE" };
  const proprio = await mutacao("policial", "policial", dados);
  assert.equal(proprio.res.statusCode, 200);
  assert.equal(proprio.rpcCalls.length, 1);
  assert.equal(proprio.rpcCalls[0].p_dados.policial_id, actorId);
  assert.equal(proprio.rpcCalls[0].p_dados.origem, "DIGITAL_POLICIAL");
  assert.equal(proprio.rpcCalls[0].p_dados.modo_acesso, "policial");
  assert.equal(Object.hasOwn(proprio.rpcCalls[0].p_dados, "entrega_fisica_status"), false);
  const crmMisto = await mutacao("policial", "policial", { ...dados, crm_uf: "abC123 / ce" });
  assert.equal(crmMisto.res.statusCode, 200);
  assert.equal(crmMisto.rpcCalls[0].p_dados.crm_uf, "ABC123/CE");
  const crmNumerico = await mutacao("policial", "policial", { ...dados, crm_uf: "12345/ce" });
  assert.equal(crmNumerico.res.statusCode, 200);
  assert.equal(crmNumerico.rpcCalls[0].p_dados.crm_uf, "12345/CE");
  const terceiro = await mutacao("policial", "policial", { ...dados, policial_id: "00000000-0000-4000-8000-000000000020" });
  assert.equal(terceiro.res.statusCode, 403);
  assert.equal(terceiro.rpcCalls.length, 0);
});

test("cadastro digital deriva titular da sessão e nega perfis ou modos incompatíveis", async () => {
  const actorId = "00000000-0000-4000-8000-000000000010";
  const dados = { acao: "criar", origem: "DIGITAL_POLICIAL", data_emissao: "2026-11-30", data_inicio: "2026-12-01", dias_prescritos: 1, medico_nome: "Dra. Teste", crm_uf: "12345/CE" };

  const policialSemTitularNoPayload = await mutacao("policial", "policial", dados);
  assert.equal(policialSemTitularNoPayload.res.statusCode, 200);
  assert.equal(policialSemTitularNoPayload.rpcCalls[0].p_dados.policial_id, actorId);
  assert.equal(policialSemTitularNoPayload.rpcCalls[0].p_dados.entrega_fisica_status, undefined);

  const alvoForjado = await mutacao("policial", "policial", { ...dados, policial_id: "00000000-0000-4000-8000-000000000020" });
  assert.equal(alvoForjado.res.statusCode, 403);
  assert.equal(alvoForjado.rpcCalls.length, 0);

  for (const role of ["p1", "master"]) {
    const proprio = await mutacao(role, "policial", { ...dados, policial_id: actorId, modo_acesso: "administrativo" });
    assert.equal(proprio.res.statusCode, 200, role);
    assert.equal(proprio.rpcCalls[0].p_dados.policial_id, actorId, role);
    assert.equal(proprio.rpcCalls[0].p_dados.modo_acesso, "policial", role);
  }

  const masterEmModoAdmin = await mutacao("master", "administrativo", {
    ...dados, policial_id: actorId, modo_acesso: "policial",
  });
  assert.equal(masterEmModoAdmin.res.statusCode, 403);
  assert.equal(masterEmModoAdmin.rpcCalls.length, 0);

  const policialModoAdmin = await mutacao("policial", "administrativo", { ...dados, policial_id: actorId });
  assert.equal(policialModoAdmin.res.statusCode, 403);
  assert.equal(policialModoAdmin.rpcCalls.length, 0);
  const perfilNaoAutorizado = await mutacao("p4", "administrativo", { ...dados, policial_id: actorId });
  assert.equal(perfilNaoAutorizado.res.statusCode, 403);
  assert.equal(perfilNaoAutorizado.rpcCalls.length, 0);
});

test("cadastro presencial administrativo é aceito por P1 e Master, e mantém os demais perfis restritos", async () => {
  const dados = { acao: "criar", origem: "PRESENCIAL_P1", policial_id: "00000000-0000-4000-8000-000000000020", data_emissao: "2026-11-30", data_inicio: "2026-12-01", dias_prescritos: 4, medico_nome: "Dra. Teste", crm_uf: "12345/CE" };
  const p1 = await mutacao("p1", "administrativo", dados);
  assert.equal(p1.res.statusCode, 200);
  assert.equal(p1.rpcCalls[0].p_dados.origem, "PRESENCIAL_P1");
  const master = await mutacao("master", "administrativo", { ...dados, policial_id: "00000000-0000-4000-8000-000000000030" });
  assert.equal(master.res.statusCode, 200);
  assert.equal(master.rpcCalls[0].p_dados.modo_acesso, "administrativo");
  assert.equal(master.rpcCalls[0].p_dados.policial_id, "00000000-0000-4000-8000-000000000030");
  const outraUnidade = await mutacao("p1", "administrativo", { ...dados, policial_id: "00000000-0000-4000-8000-000000000030" });
  assert.equal(outraUnidade.res.statusCode, 403);
  assert.equal(outraUnidade.rpcCalls.length, 0);
  const oficial = await mutacao("oficial", "administrativo", dados);
  assert.equal(oficial.res.statusCode, 403);
  assert.equal(oficial.rpcCalls.length, 0);
  for (const [role, modo] of [["master", "policial"], ["p4", "administrativo"], ["p1_escalante_servico_ordinario", "administrativo"]]) {
    const negado = await mutacao(role, modo, dados);
    assert.equal(negado.res.statusCode, 403, `${role}/${modo}`);
    assert.equal(negado.rpcCalls.length, 0, `${role}/${modo}`);
  }
});

test("Master administrativo confirma entrega e administra perícias e anexos via RPC", async () => {
  const registroId = "00000000-0000-4000-8000-000000000001";
  const receber = await mutacao("master", "administrativo", { acao: "receber", registro_id: registroId });
  assert.equal(receber.res.statusCode, 200);
  assert.equal(receber.rpcCalls[0].p_acao, "receber");
  assert.equal(receber.rpcCalls[0].p_ator_id, "00000000-0000-4000-8000-000000000010");
  assert.equal(receber.rpcCalls[0].p_dados.modo_acesso, "administrativo");

  const periodo = await mutacao("master", "administrativo", {
    acao: "periodo", registro_id: registroId, data_inicio: "2026-12-01", data_fim: "2026-12-04", origem: "ADMINISTRATIVA",
  });
  assert.equal(periodo.res.statusCode, 200);
  assert.equal(periodo.rpcCalls[0].p_acao, "periodo");
  assert.equal(periodo.rpcCalls[0].p_dados.modo_acesso, "administrativo");

  const agendar = await mutacao("master", "administrativo", {
    acao: "pericia_agendar", registro_id: registroId,
    data_hora: "2026-12-05T11:00:00.000Z", local: "NUS", observacoes: "Levar documento original.",
  });
  assert.equal(agendar.res.statusCode, 200);
  assert.equal(agendar.rpcCalls[0].p_acao, "pericia_agendar");
  assert.equal(agendar.rpcCalls[0].p_dados.modo_acesso, "administrativo");

  const falta = await mutacao("master", "administrativo", {
    acao: "pericia_evento", registro_id: registroId,
    pericia_id: "00000000-0000-4000-8000-000000000002", estado: "FALTA",
  });
  assert.equal(falta.res.statusCode, 200);
  assert.equal(falta.rpcCalls[0].p_acao, "pericia_evento");
  assert.equal(falta.rpcCalls[0].p_dados.modo_acesso, "administrativo");

  const anexo = await mutacao("master", "administrativo", {
    acao: "anexo_reservar", registro_id: registroId,
    nome_original: "teste.pdf", mime_type: "application/pdf", tamanho_bytes: 12,
  });
  assert.equal(anexo.res.statusCode, 201);
  assert.equal(anexo.rpcCalls[0].p_acao, "anexo_reservar");
  assert.equal(anexo.rpcCalls[0].p_dados.modo_acesso, "administrativo");

  const validarAnexo = await mutacao("master", "administrativo", {
    acao: "anexo_validar_upload", registro_id: registroId,
    anexo_id: "00000000-0000-4000-8000-000000000099",
  });
  assert.equal(validarAnexo.res.statusCode, 200);
  assert.equal(validarAnexo.rpcCalls[0].p_acao, "anexo_validar");
  assert.equal(validarAnexo.rpcCalls[0].p_dados.modo_acesso, "administrativo");
});

test("Master em modo Policial reserva e valida/rejeita anexos somente dos próprios registros", async () => {
  const registroId = "00000000-0000-4000-8000-000000000001";
  const anexoId = "00000000-0000-4000-8000-000000000099";
  const reserva = await mutacao("master", "policial", {
    acao: "anexo_reservar", registro_id: registroId,
    nome_original: "teste.pdf", mime_type: "application/pdf", tamanho_bytes: 12,
    modo_acesso: "administrativo",
  });
  assert.equal(reserva.res.statusCode, 201);
  assert.equal(reserva.rpcCalls.length, 1);
  assert.equal(reserva.rpcCalls[0].p_ator_id, "00000000-0000-4000-8000-000000000010");
  assert.equal(reserva.rpcCalls[0].p_dados.registro_id, registroId);
  assert.equal(reserva.rpcCalls[0].p_dados.modo_acesso, "policial");

  const validacao = await mutacao("master", "policial", {
    acao: "anexo_validar_upload", registro_id: registroId, anexo_id: anexoId, modo_acesso: "administrativo",
  });
  assert.equal(validacao.res.statusCode, 200);
  assert.equal(validacao.rpcCalls.at(-1).p_acao, "anexo_validar");
  assert.equal(validacao.rpcCalls.at(-1).p_ator_id, "00000000-0000-4000-8000-000000000010");
  assert.equal(validacao.rpcCalls.at(-1).p_dados.modo_acesso, "policial");

  const rejeicao = await mutacao("master", "policial", {
    acao: "anexo_validar_upload", registro_id: registroId, anexo_id: anexoId, modo_acesso: "administrativo",
  }, { arquivoValido: false });
  assert.equal(rejeicao.res.statusCode, 422);
  assert.equal(rejeicao.rpcCalls.at(-1).p_acao, "anexo_rejeitar");
  assert.equal(rejeicao.rpcCalls.at(-1).p_dados.modo_acesso, "policial");

  const terceiro = await mutacao("master", "policial", {
    acao: "anexo_reservar", registro_id: registroId,
    nome_original: "teste.pdf", mime_type: "application/pdf", tamanho_bytes: 12,
  }, { titularId: "00000000-0000-4000-8000-000000000020" });
  assert.equal(terceiro.res.statusCode, 403);
  assert.equal(terceiro.rpcCalls.length, 0);

  const anexoTerceiro = await mutacao("master", "policial", {
    acao: "anexo_validar_upload", registro_id: registroId, anexo_id: anexoId,
  }, { titularId: "00000000-0000-4000-8000-000000000020" });
  assert.equal(anexoTerceiro.res.statusCode, 403);
  assert.equal(anexoTerceiro.rpcCalls.length, 0);

  for (const acao of ["receber", "periodo", "pericia_agendar"]) {
    const administrativa = await mutacao("master", "policial", { acao, registro_id: registroId });
    assert.equal(administrativa.res.statusCode, 403, acao);
    assert.equal(administrativa.rpcCalls.length, 0, acao);
  }
});

test("P1 administrativo agenda e atualiza perícias de LTS; modos policiais não podem alterá-las", async () => {
  const registroId = "00000000-0000-4000-8000-000000000001";
  const periciaId = "00000000-0000-4000-8000-000000000002";
  const agendamento = await mutacao("p1", "administrativo", {
    acao: "pericia_agendar", registro_id: registroId,
    data_hora: "2026-12-03T11:00:00.000Z", local: "NUS", observacoes: "Levar documento original.",
  });
  assert.equal(agendamento.res.statusCode, 200);
  assert.equal(agendamento.rpcCalls[0].p_ator_id, "00000000-0000-4000-8000-000000000010");
  assert.equal(agendamento.rpcCalls[0].p_dados.local, "NUS");
  assert.equal(agendamento.rpcCalls[0].p_dados.data_hora, "2026-12-03T11:00:00.000Z");
  assert.equal(agendamento.rpcCalls[0].p_dados.modo_acesso, "administrativo");

  const falta = await mutacao("p1", "administrativo", {
    acao: "pericia_evento", registro_id: registroId, pericia_id: periciaId,
    estado: "FALTA", motivo_informado: "Imprevisto informado.", observacoes_administrativas: "Orientado a reagendar.",
  });
  assert.equal(falta.res.statusCode, 200);
  assert.equal(falta.rpcCalls[0].p_acao, "pericia_evento_v2");
  assert.equal(falta.rpcCalls[0].p_dados.motivo_informado, "Imprevisto informado.");
  assert.equal(falta.rpcCalls[0].p_dados.observacoes_administrativas, "Orientado a reagendar.");

  for (const [role, modo] of [["p1", "policial"], ["master", "policial"], ["policial", "policial"], ["oficial", "administrativo"]]) {
    const negada = await mutacao(role, modo, {
      acao: "pericia_agendar", registro_id: registroId,
      data_hora: "2026-12-03T08:00", local: "NUS",
    });
    assert.equal(negada.res.statusCode, 403, `${role}/${modo}`);
    assert.equal(negada.rpcCalls.length, 0, `${role}/${modo}`);
  }
});

test("API informa dependência da RPC nova sem aceitar perda de histórico", async () => {
  const resposta = await mutacao("p1", "administrativo", {
    acao: "pericia_agendar", registro_id: "00000000-0000-4000-8000-000000000001",
    data_hora: "2026-12-09T12:00:00.000Z", local: "NUS",
    substitui_pericia_id: "00000000-0000-4000-8000-000000000002",
  }, { rpcError: { code: "22023", message: "Operação inválida." } });
  assert.equal(resposta.rpcCalls[0].p_acao, "pericia_agendar_v2");
  assert.equal(resposta.res.statusCode, 503);
  assert.match(resposta.res.body.error, /depende da atualização manual da RPC/);
});

test("API bloqueia perícia em atestado e rejeita entrada administrativa inválida", async () => {
  const registroId = "00000000-0000-4000-8000-000000000001";
  const atestado = await mutacao("p1", "administrativo", {
    acao: "pericia_agendar", registro_id: registroId,
    data_hora: "2026-12-03T08:00", local: "NUS",
  }, { categoria: "ATESTADO" });
  assert.equal(atestado.res.statusCode, 403);
  assert.equal(atestado.rpcCalls.length, 0);

  const invalida = await mutacao("p1", "administrativo", {
    acao: "pericia_evento", registro_id: registroId,
    pericia_id: "00000000-0000-4000-8000-000000000002", estado: "HOMOLOGADA",
  });
  assert.equal(invalida.res.statusCode, 400);
  assert.equal(invalida.rpcCalls.length, 0);
});

test("API rejeita marcadores clínicos explícitos nos textos administrativos sem chamar a RPC", async () => {
  const registroId = "00000000-0000-4000-8000-000000000001";
  const agendamento = await mutacao("p1", "administrativo", {
    acao: "pericia_agendar", registro_id: registroId,
    data_hora: "2026-12-03T08:00", local: "NUS", observacoes: "CID-10 M54.5",
  });
  assert.equal(agendamento.res.statusCode, 400);
  assert.equal(agendamento.rpcCalls.length, 0);

  const evento = await mutacao("p1", "administrativo", {
    acao: "pericia_evento", registro_id: registroId,
    pericia_id: "00000000-0000-4000-8000-000000000002", estado: "FALTA",
    motivo_informado: "Diagnóstico informado pelo usuário.",
  });
  assert.equal(evento.res.statusCode, 400);
  assert.equal(evento.rpcCalls.length, 0);
});

test("erro de validação da RPC versionada é 400; ação desconhecida continua sendo dependência 503", async () => {
  const base = {
    acao: "pericia_agendar", registro_id: "00000000-0000-4000-8000-000000000001",
    data_hora: "2026-12-09T12:00:00.000Z", local: "NUS",
    substitui_pericia_id: "00000000-0000-4000-8000-000000000002",
  };
  const validação = await mutacao("p1", "administrativo", base, { rpcError: { code: "22023", message: "As observações devem conter somente dados administrativos." } });
  assert.equal(validação.res.statusCode, 400);
  const desconhecida = await mutacao("p1", "administrativo", base, { rpcError: { code: "22023", message: "Operação inválida." } });
  assert.equal(desconhecida.res.statusCode, 503);
});

test("negação 42501 da RPC é distinguida da negação prévia da API", async () => {
  const dados = { acao: "criar", origem: "PRESENCIAL_P1", policial_id: "00000000-0000-4000-8000-000000000020", data_emissao: "2026-11-30", data_inicio: "2026-12-01", dias_prescritos: 4, medico_nome: "Dra. Teste", crm_uf: "12345/CE" };
  const rpcNegada = await mutacao("p1", "administrativo", dados, { rpcError: { code: "42501", message: "negado pela RPC" } });
  assert.equal(rpcNegada.res.statusCode, 403);
  assert.equal(rpcNegada.res.body.error, "Operação não autorizada.");
  assert.equal(rpcNegada.rpcCalls.length, 1);

  const masterId = "00000000-0000-4000-8000-000000000010";
  const masterRpcNegada = await mutacao("master", "policial", {
    acao: "criar", origem: "DIGITAL_POLICIAL", policial_id: masterId,
    data_emissao: "2026-11-30", data_inicio: "2026-12-01", dias_prescritos: 1,
    medico_nome: "Dra. Teste", crm_uf: "12345/CE",
  }, { rpcError: { code: "42501", message: "negado pela RPC" } });
  assert.equal(masterRpcNegada.res.statusCode, 403);
  assert.equal(masterRpcNegada.res.body.error, "Operação não autorizada.");
  assert.equal(masterRpcNegada.rpcCalls.length, 1);
});

test("API aceita declaração com ambos ou um horário e encaminha tipo sem campos de afastamento", async () => {
  const base = {
    acao: "criar", origem: "PRESENCIAL_P1", policial_id: "00000000-0000-4000-8000-000000000020",
    tipo_documental: "DECLARACAO_COMPARECIMENTO", data_comparecimento: "2026-12-08",
    estabelecimento: "Unidade de Saúde", profissional: "Profissional", registro_profissional: "12345/CE",
  };
  for (const horarios of [{ horario_chegada: "08:10", horario_saida: "09:20" }, { horario_chegada: "08:10" }, { horario_saida: "09:20" }]) {
    const resposta = await mutacao("p1", "administrativo", { ...base, ...horarios });
    assert.equal(resposta.res.statusCode, 200);
    assert.equal(resposta.rpcCalls[0].p_acao, "criar");
    assert.equal(resposta.rpcCalls[0].p_dados.tipo_documental, "DECLARACAO_COMPARECIMENTO");
    assert.equal(resposta.rpcCalls[0].p_dados.data_comparecimento, "2026-12-08");
    assert.equal("data_inicio" in resposta.rpcCalls[0].p_dados, false);
    assert.equal("dias_prescritos" in resposta.rpcCalls[0].p_dados, false);
  }
});

test("API rejeita declaração sem horário, com cronologia inválida ou dado clínico no campo administrativo", async () => {
  const base = {
    acao: "criar", origem: "PRESENCIAL_P1", policial_id: "00000000-0000-4000-8000-000000000020",
    tipo_documental: "DECLARACAO_COMPARECIMENTO", data_comparecimento: "2026-12-08",
  };
  for (const dados of [{}, { horario_chegada: "10:00", horario_saida: "09:59" }, { horario_chegada: "08:00", observacao_administrativa: "CID-10 Z00" }]) {
    const resposta = await mutacao("p1", "administrativo", { ...base, ...dados });
    assert.equal(resposta.res.statusCode, 400);
    assert.equal(resposta.rpcCalls.length, 0);
  }
});

test("exclusão lógica exige confirmação e justificativa e só Master administrativo chega à RPC", async () => {
  const registro = "00000000-0000-4000-8000-000000000001";
  const payload = { acao: "excluir", registro_id: registro, justificativa: "Registro duplicado confirmado." };
  const semConfirmar = await mutacao("master", "administrativo", payload);
  assert.equal(semConfirmar.res.statusCode, 400);
  assert.equal(semConfirmar.rpcCalls.length, 0);
  const masterModoPolicial = await mutacao("master", "policial", { ...payload, confirmacao_explicita: true });
  assert.equal(masterModoPolicial.res.statusCode, 403);
  assert.equal(masterModoPolicial.rpcCalls.length, 0);
  for (const role of ["p1", "oficial", "policial"]) {
    const negada = await mutacao(role, role === "policial" ? "policial" : "administrativo", { ...payload, confirmacao_explicita: true });
    assert.equal(negada.res.statusCode, 403, role);
    assert.equal(negada.rpcCalls.length, 0, role);
  }
  const permitida = await mutacao("master", "administrativo", { ...payload, confirmacao_explicita: true });
  assert.equal(permitida.res.statusCode, 200);
  assert.equal(permitida.rpcCalls[0].p_acao, "excluir");
  assert.equal(permitida.rpcCalls[0].p_ator_id, "00000000-0000-4000-8000-000000000010");
  assert.equal(permitida.rpcCalls[0].p_dados.modo_acesso, "administrativo");
});

test("diagnóstico local identifica perfil, modo e gates sem chamar RPC nem gravar", async () => {
  const actorId = "00000000-0000-4000-8000-000000000010";
  const proprio = await mutacao("policial", "policial", { acao: "diagnostico_local_criar", policial_id: actorId }, { localDiagnostic: true });
  assert.equal(proprio.res.statusCode, 200);
  assert.equal(proprio.res.body.diagnostico_local, true);
  assert.equal(proprio.res.body.gravacao_realizada, false);
  assert.equal(proprio.res.body.perfil_cadastral, "policial");
  assert.equal(proprio.res.body.perfil_efetivo, "policial");
  assert.equal(proprio.res.body.modo_sessao, "policial");
  assert.equal(proprio.res.body.permissao_inicial, true);
  assert.equal(proprio.res.body.permissao_escopo_proprio, true);
  assert.equal(proprio.res.body.autorizaria_api, true);
  assert.equal(proprio.res.body.rpc_consultada, false);
  assert.equal(proprio.rpcCalls.length, 0);
  assert.ok(proprio.databaseCalls.every(({ path, method }) => path === "/rest/v1/policiais" && ["GET", "HEAD"].includes(method)));
  assert.equal("id" in proprio.res.body, false);
  assert.equal("nome" in proprio.res.body, false);

  const terceiro = await mutacao("policial", "policial", { acao: "diagnostico_local_criar", policial_id: "00000000-0000-4000-8000-000000000020" }, { localDiagnostic: true });
  assert.equal(terceiro.res.body.autorizaria_api, false);
  assert.equal(terceiro.res.body.titular_corresponde_a_sessao, false);
  assert.equal(terceiro.res.body.motivo, "TITULAR_DIVERGE_DA_SESSAO");
  assert.equal(terceiro.rpcCalls.length, 0);

  const p1Administrativo = await mutacao("p1", "administrativo", { acao: "diagnostico_local_criar" }, { localDiagnostic: true });
  assert.equal(p1Administrativo.res.body.modo_sessao, "administrativo");
  assert.equal(p1Administrativo.res.body.autorizaria_api, false);
  assert.equal(p1Administrativo.res.body.motivo, "MODO_INCOMPATIVEL_COM_ENVIO_DIGITAL");
  assert.equal(p1Administrativo.rpcCalls.length, 0);

  const masterPolicial = await mutacao("master", "policial", { acao: "diagnostico_local_criar", policial_id: actorId }, { localDiagnostic: true });
  assert.equal(masterPolicial.res.body.perfil_cadastral, "master");
  assert.equal(masterPolicial.res.body.perfil_efetivo, "policial");
  assert.equal(masterPolicial.res.body.autorizaria_api, true);
  assert.equal(masterPolicial.res.body.rpc_consultada, false);
  assert.equal(masterPolicial.rpcCalls.length, 0);

  const foraDoLocal = await mutacao("policial", "policial", { acao: "diagnostico_local_criar" }, { production: true });
  assert.equal(foraDoLocal.res.statusCode, 404);
  assert.equal(foraDoLocal.rpcCalls.length, 0);
});

test("diagnóstico encaminhado pelo gateway Vercel exige opt-in, ambiente development e host local", async () => {
  const actorId = "00000000-0000-4000-8000-000000000010";
  const autorizado = await mutacao("policial", "policial", {
    acao: "diagnostico_local_criar", policial_id: actorId,
  }, { vercelLocalDiagnostic: true, viaGateway: true });
  assert.equal(autorizado.res.statusCode, 200);
  assert.equal(autorizado.res.body.autorizaria_api, true);
  assert.equal(autorizado.res.body.rpc_consultada, false);
  assert.equal(autorizado.rpcCalls.length, 0);
  assert.ok(autorizado.databaseCalls.every(({ path }) => path === "/rest/v1/policiais"));

  for (const options of [
    { vercelLocalDiagnostic: true, vercelEnv: "production" },
    { vercelLocalDiagnostic: true, vercelEnv: "preview" },
    { vercelLocalDiagnostic: true, host: "app.example.com" },
    {},
  ]) {
    const bloqueado = await mutacao("policial", "policial", { acao: "diagnostico_local_criar" }, options);
    assert.equal(bloqueado.res.statusCode, 404);
    assert.equal(bloqueado.databaseCalls.length, 0);
    assert.equal(bloqueado.rpcCalls.length, 0);
  }
});

test("sessão inválida é rejeitada antes de consultar perfil ou acionar RPC", async () => {
  const anterior = { fetch: globalThis.fetch, secret: process.env.SESSION_SECRET };
  process.env.SESSION_SECRET = "segredo-de-teste-com-comprimento-superior-a-32-caracteres";
  const consultas = [];
  globalThis.fetch = async (destino) => { consultas.push(destino); return Response.json({}); };
  try {
    const res = resposta();
    await handler({ method: "POST", body: { acao: "criar", origem: "DIGITAL_POLICIAL" }, headers: { cookie: "log2cia_session=inválida" } }, res);
    assert.equal(res.statusCode, 401);
    assert.equal(consultas.length, 0);
  } finally {
    globalThis.fetch = anterior.fetch;
    if (anterior.secret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = anterior.secret;
  }
});

test("correção administrativa envia somente campos autorizados, ator da sessão e preserva a RPC v3", async () => {
  const registroId = "00000000-0000-4000-8000-000000000001";
  const payload = {
    acao: "editar_registro", registro_id: registroId,
    data_emissao: "2026-11-30", data_inicio: "2026-12-01", data_fim: "2026-12-02",
    retorno_previsto: "2026-12-03", observacao_administrativa: "Correção administrativa conferida.",
  };
  for (const role of ["p1", "master"]) {
    const resultado = await mutacao(role, "administrativo", structuredClone(payload), { categoria: "ATESTADO" });
    assert.equal(resultado.res.statusCode, 200, `${role}: ${resultado.res.body?.error || ""}`);
    assert.equal(resultado.rpcCalls.length, 1);
    assert.equal(resultado.rpcCalls[0].__rpc_name, "licencas_operar_v4");
    assert.equal(resultado.rpcCalls[0].p_acao, "editar_registro");
    assert.equal(resultado.rpcCalls[0].p_ator_id, "00000000-0000-4000-8000-000000000010");
    assert.equal("ator_id" in resultado.rpcCalls[0].p_dados, false);
    assert.equal(resultado.rpcCalls[0].p_dados.modo_acesso, "administrativo");
  }
  const outraAcao = await mutacao("p1", "administrativo", {
    acao: "pericia_agendar", registro_id: registroId, data_hora: "2026-12-20T12:00:00.000Z", local: "NUS",
  });
  assert.equal(outraAcao.res.statusCode, 200);
  assert.equal(outraAcao.rpcCalls[0].__rpc_name, "licencas_operar_v3");
});

test("edição administrativa aceita CRM alfanumérico e usa a RPC versionada", async () => {
  const resultado = await mutacao("p1", "administrativo", {
    acao: "editar_registro", registro_id: "00000000-0000-4000-8000-000000000001",
    data_emissao: "2026-11-30", data_inicio: "2026-12-01", data_fim: "2026-12-02",
    retorno_previsto: "2026-12-03", observacao_administrativa: "Correção administrativa conferida.", crm_uf: "ab123/ce",
  }, { categoria: "ATESTADO" });
  assert.equal(resultado.res.statusCode, 200, resultado.res.body?.error || "");
  assert.equal(resultado.rpcCalls[0].__rpc_name, "licencas_operar_v5");
  assert.equal(resultado.rpcCalls[0].p_dados.crm_uf, "AB123/CE");
  assert.equal(resultado.rpcCalls[0].p_dados.modo_acesso, "administrativo");
});

test("recebimento físico de atestado usa a RPC atômica de conclusão", async () => {
  const resultado = await mutacao("master", "administrativo", {
    acao: "receber", registro_id: "00000000-0000-4000-8000-000000000001",
  }, { categoria: "ATESTADO" });
  assert.equal(resultado.res.statusCode, 200, resultado.res.body?.error || "");
  assert.equal(resultado.rpcCalls[0].__rpc_name, "licencas_operar_v5");
  assert.equal(resultado.rpcCalls[0].p_acao, "receber");
});

test("edição de Declaração de Comparecimento preserva horários PostgreSQL ao corrigir apenas data ou um horário", async () => {
  const registroId = "00000000-0000-4000-8000-000000000001";
  const payload = {
    acao: "editar_registro", registro_id: registroId,
    data_comparecimento: "2026-12-17", horario_chegada: "08:15:00", horario_saida: "09:20:00",
    estabelecimento: "Unidade sintética", profissional: "Profissional sintético",
    registro_profissional: "12345/CE", observacao_administrativa: "Correção administrativa sintética.",
  };
  const alteracaoData = await mutacao("p1", "administrativo", structuredClone(payload), { tipoDocumental: "DECLARACAO_COMPARECIMENTO" });
  assert.equal(alteracaoData.res.statusCode, 200, alteracaoData.res.body?.error || "");
  assert.equal(alteracaoData.rpcCalls[0].__rpc_name, "licencas_operar_v4");
  assert.equal(alteracaoData.rpcCalls[0].p_ator_id, "00000000-0000-4000-8000-000000000010");
  assert.equal(alteracaoData.rpcCalls[0].p_dados.data_comparecimento, "2026-12-17");
  assert.equal(alteracaoData.rpcCalls[0].p_dados.horario_chegada, "08:15");
  assert.equal(alteracaoData.rpcCalls[0].p_dados.horario_saida, "09:20");
  assert.equal(alteracaoData.rpcCalls[0].p_dados.estabelecimento, "Unidade sintética");

  const alteracaoHorario = await mutacao("master", "administrativo", {
    ...payload, data_comparecimento: "2026-12-16", horario_chegada: "08:30:00",
  }, { tipoDocumental: "DECLARACAO_COMPARECIMENTO" });
  assert.equal(alteracaoHorario.res.statusCode, 200, alteracaoHorario.res.body?.error || "");
  assert.equal(alteracaoHorario.rpcCalls[0].p_dados.data_comparecimento, "2026-12-16");
  assert.equal(alteracaoHorario.rpcCalls[0].p_dados.horario_chegada, "08:30");
  assert.equal(alteracaoHorario.rpcCalls[0].p_dados.horario_saida, "09:20");
  assert.equal(alteracaoHorario.rpcCalls[0].p_dados.profissional, "Profissional sintético");
});

test("edição de comparecimento encaminha payload compatível com a whitelist da RPC v4", async () => {
  const resultado = await mutacao("p1", "administrativo", {
    acao: "editar_registro",
    registro_id: "00000000-0000-4000-8000-000000000001",
    data_comparecimento: "2026-12-02",
    horario_chegada: "12:54",
    horario_saida: "14:32",
    estabelecimento: "",
    profissional: "",
    registro_profissional: "",
    observacao_administrativa: "",
  }, { tipoDocumental: "DECLARACAO_COMPARECIMENTO" });

  assert.equal(resultado.res.statusCode, 200, resultado.res.body?.error || "");
  assert.equal(resultado.rpcCalls[0].__rpc_name, "licencas_operar_v4");
  assert.equal(resultado.rpcCalls[0].p_acao, "editar_registro");
  assert.deepEqual(resultado.rpcCalls[0].p_dados, {
    registro_id: "00000000-0000-4000-8000-000000000001",
    data_comparecimento: "2026-12-02",
    horario_chegada: "12:54",
    horario_saida: "14:32",
    estabelecimento: null,
    profissional: null,
    registro_profissional: null,
    observacao_administrativa: null,
    modo_acesso: "administrativo",
  });
});

test("edição de atestado e LTS preserva validação temporal e encaminha valores completos à RPC v4", async () => {
  const registroId = "00000000-0000-4000-8000-000000000001";
  for (const { categoria, data_fim, retorno_previsto } of [
    { categoria: "ATESTADO", data_fim: "2026-12-02", retorno_previsto: "2026-12-03" },
    { categoria: "LTS", data_fim: "2026-12-05", retorno_previsto: "2026-12-06" },
  ]) {
    const resultado = await mutacao("p1", "administrativo", {
      acao: "editar_registro", registro_id: registroId,
      data_emissao: "2026-11-30", data_inicio: "2026-12-01", data_fim,
      retorno_previsto, observacao_administrativa: "Ajuste sintético de data.",
    }, { categoria });
    assert.equal(resultado.res.statusCode, 200, `${categoria}: ${resultado.res.body?.error || ""}`);
    assert.equal(resultado.rpcCalls[0].__rpc_name, "licencas_operar_v4");
    assert.equal(resultado.rpcCalls[0].p_dados.data_emissao, "2026-11-30");
    assert.equal(resultado.rpcCalls[0].p_dados.data_inicio, "2026-12-01");
    assert.equal(resultado.rpcCalls[0].p_dados.data_fim, data_fim);
    assert.equal(resultado.rpcCalls[0].p_dados.retorno_previsto, retorno_previsto);
  }
});

test("edição nega perfis sem autorização, estados concluídos, campos clínicos e categorias incompatíveis", async () => {
  const payload = {
    acao: "editar_registro", registro_id: "00000000-0000-4000-8000-000000000001",
    data_emissao: "2026-11-30", data_inicio: "2026-12-01", data_fim: "2026-12-02",
    retorno_previsto: "2026-12-03", observacao_administrativa: "Ajuste cadastral conferido.",
  };
  const semPermissao = await mutacao("oficial", "administrativo", payload);
  assert.equal(semPermissao.res.statusCode, 403);
  assert.equal(semPermissao.rpcCalls.length, 0);
  const concluido = await mutacao("p1", "administrativo", payload, { registroEstado: "CONCLUIDO" });
  assert.equal(concluido.res.statusCode, 409);
  assert.equal(concluido.rpcCalls.length, 0);
  const campoClinico = await mutacao("p1", "administrativo", { ...payload, cid: "Z00.0" }, { categoria: "ATESTADO" });
  assert.equal(campoClinico.res.statusCode, 400);
  assert.equal(campoClinico.rpcCalls.length, 0);
  const categoriaAlterada = await mutacao("p1", "administrativo", {
    ...payload, data_fim: "2026-12-10", retorno_previsto: "2026-12-11",
  }, { categoria: "ATESTADO" });
  assert.equal(categoriaAlterada.res.statusCode, 400);
  assert.equal(categoriaAlterada.rpcCalls.length, 0);
});

test("laudo da perícia usa RPC v4, bucket assinado e validação de conteúdo sem abrir escrita para Oficial ou terceiros", async () => {
  const registroId = "00000000-0000-4000-8000-000000000001";
  const periciaId = "00000000-0000-4000-8000-000000000002";
  const payload = {
    acao: "laudo_reservar", registro_id: registroId, pericia_id: periciaId,
    nome_original: "laudo.pdf", mime_type: "application/pdf", tamanho_bytes: 12,
  };
  for (const [role, modo] of [["p1", "administrativo"], ["master", "administrativo"], ["policial", "policial"]]) {
    const resultado = await mutacao(role, modo, payload);
    assert.equal(resultado.res.statusCode, 201, `${role}/${modo}`);
    assert.equal(resultado.rpcCalls[0].__rpc_name, "licencas_operar_v4");
    assert.equal(resultado.rpcCalls[0].p_acao, "laudo_reservar");
    assert.match(resultado.rpcCalls[0].p_dados.objeto_path, /\/pericias\/00000000-0000-4000-8000-000000000002\//);
    assert.equal(resultado.rpcCalls[0].p_ator_id, "00000000-0000-4000-8000-000000000010");
  }
  const oficial = await mutacao("oficial", "administrativo", payload);
  assert.equal(oficial.res.statusCode, 403);
  assert.equal(oficial.rpcCalls.length, 0);
  const terceiro = await mutacao("policial", "policial", payload, { titularId: "00000000-0000-4000-8000-000000000020" });
  assert.equal(terceiro.res.statusCode, 403);
  assert.equal(terceiro.rpcCalls.length, 0);
});

test("detalhe exibe comparação administrativa somente a P1/Master e omite observação na sessão Policial", async () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const eventos = [{
    id: "00000000-0000-4000-8000-000000000101", tipo: "ESTADO_ALTERADO",
    ator_id: "00000000-0000-4000-8000-000000000020", criado_em: "2026-12-15T10:00:00Z",
    dados: { acao: "REGISTRO_EDITADO", campos_alterados: {
      data_inicio: { antes: "2026-12-01", depois: "2026-12-02" },
      observacao_administrativa: { antes: "Nota anterior", depois: "Nota atual" },
    } },
  }];
  const administrativo = await chamada("p1", { acao: "detalhe", id }, "administrativo", "ator-1", eventos);
  assert.equal(administrativo.res.statusCode, 200);
  assert.equal(administrativo.res.body.eventos[0].dados.campos_alterados.observacao_administrativa.depois, "Nota atual");
  const proprio = await chamada("policial", { acao: "detalhe", id }, "policial", "ator-1", eventos);
  assert.equal(proprio.res.statusCode, 200);
  assert.equal(proprio.res.body.eventos[0].dados.campos_alterados.observacao_administrativa, undefined);
  assert.equal(proprio.res.body.eventos[0].dados.campos_alterados.data_inicio.depois, "2026-12-02");
});
