import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import handler from "../server/api/banco-horas/index.js";
import { criarSessao, lerSessao, trocarModoSessao } from "../server/api/auth/_session.js";
import {
  LIMITE_ANEXO_BANCO_HORAS,
  assinaturaAnexoBancoHorasValida,
  podeAcessarAnexoBancoHoras,
  permiteAnexoComprobatorioBancoHoras,
  validarMetadadosAnexoBancoHoras,
} from "../src/utils/bancoHorasAnexos.js";

const ATOR = "11111111-1111-4111-8111-111111111111";
const TERCEIRO = "22222222-2222-4222-8222-222222222222";
const SOLICITACAO = "33333333-3333-4333-8333-333333333333";
const ANEXO = "44444444-4444-4444-8444-444444444444";

function response(status = 200, body = null, headers = {}) {
  return new Response(body === null ? null : JSON.stringify(body), {
    status, headers: { "content-type": "application/json", ...headers },
  });
}

function resMock() {
  return {
    statusCode: 200,
    headers: {},
    status(code) { this.statusCode = code; return this; },
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    json(body) { this.body = body; return this; },
    end(body) { this.body = body; return this; },
  };
}

async function executarRota({ role = "policial", modo = "policial", method = "GET", query = {}, body = {}, solicitacao = {}, anexo = null, anexoReserva = null, bytes = null }) {
  const anterior = {
    fetch: globalThis.fetch,
    sessionSecret: process.env.SESSION_SECRET,
    supabaseUrl: process.env.SUPABASE_URL,
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  const chamadas = [];
  const pedido = {
    id: SOLICITACAO, policial_id: ATOR, tipo: "inclusao_horas", status: "pendente", anexo_submissao_pendente: false, ...solicitacao,
  };
  process.env.SESSION_SECRET = "segredo-sintetico-com-comprimento-superior-a-32-caracteres";
  process.env.SUPABASE_URL = "https://supabase.mock.invalid";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-synthetic-only";
  const sessaoBase = criarSessao({ id: ATOR, role, auth_version: 0 });
  const token = trocarModoSessao(lerSessao({ headers: { cookie: `log2cia_session=${sessaoBase}` } }), modo);
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    const methodAtual = String(init.method || "GET").toUpperCase();
    chamadas.push({ path: url.pathname, method: methodAtual, query: url.searchParams, body: init.body });
    if (url.pathname === "/rest/v1/policiais") {
      return response(200, { id: ATOR, role, auth_version: 0, credencial_provisionada: true, primeiro_acesso: false });
    }
    if (url.pathname === "/rest/v1/banco_horas_solicitacoes") {
      if (methodAtual === "GET" && url.searchParams.has("chave_idempotencia")) return response(200, []);
      if (methodAtual === "POST") {
        const inserted = typeof init.body === "string" ? JSON.parse(init.body) : {};
        return response(201, [{ ...pedido, ...inserted }]);
      }
      return response(200, [pedido]);
    }
    if (url.pathname === "/rest/v1/banco_horas_solicitacao_anexos") {
      if (methodAtual === "POST" && anexoReserva) return response(201, anexoReserva);
      if (methodAtual === "PATCH" && anexoReserva) return response(200, [{ id: anexoReserva.id }]);
      return response(200, anexo ? [anexo] : []);
    }
    if (url.pathname === "/rest/v1/banco_horas_movimentacoes") return response(200, []);
    if ([
      "/rest/v1/banco_horas_folgas_reservas",
      "/rest/v1/banco_horas_folgas_unidades",
      "/rest/v1/banco_horas_folgas_unidades_historico",
    ].includes(url.pathname)) return response(200, []);
    if (url.pathname.startsWith("/storage/v1/object/upload/sign/")) {
      const token = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url");
      return response(200, { url: `/object/upload/sign/banco-horas-comprovantes/${anexoReserva?.objeto_path || anexo?.objeto_path}?token=x.${token}.x` });
    }
    if (url.pathname.startsWith("/storage/v1/object/")) {
      if (!bytes) return response(404, { message: "not found" });
      chamadas[chamadas.length - 1].objectPath = url.pathname;
      return new Response(bytes, { status: 200, headers: { "content-type": "application/pdf" } });
    }
    return response(404, { message: "unexpected synthetic request" });
  };
  const req = { method, query, body, headers: { cookie: `log2cia_session=${token}` } };
  const res = resMock();
  try {
    await handler(req, res);
    return { status: res.statusCode, body: res.body, headers: res.headers, chamadas };
  } finally {
    globalThis.fetch = anterior.fetch;
    for (const [name, value] of [
      ["SESSION_SECRET", anterior.sessionSecret],
      ["SUPABASE_URL", anterior.supabaseUrl],
      ["SUPABASE_SERVICE_ROLE_KEY", anterior.serviceRoleKey],
    ]) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

test("anexo é permitido para inclusão de horas e pedido de folga e respeita 5 MiB", () => {
  assert.equal(permiteAnexoComprobatorioBancoHoras("inclusao_horas"), true);
  assert.equal(permiteAnexoComprobatorioBancoHoras("folga"), true);
  for (const tipo of ["dispensa", "outro"]) assert.equal(permiteAnexoComprobatorioBancoHoras(tipo), false);
  for (const [nome, mime] of [["comprovante.pdf", "application/pdf"], ["comprovante.jpg", "image/jpeg"], ["comprovante.png", "image/png"]]) {
    assert.equal(validarMetadadosAnexoBancoHoras({ nome, mime, tamanho: LIMITE_ANEXO_BANCO_HORAS }), null, `${mime} no limite`);
  }
  assert.match(validarMetadadosAnexoBancoHoras({ nome: "grande.pdf", mime: "application/pdf", tamanho: LIMITE_ANEXO_BANCO_HORAS + 1 }), /5 MiB/);
  assert.ok(validarMetadadosAnexoBancoHoras({ nome: "x.exe", mime: "application/pdf", tamanho: 10 }));
  assert.ok(validarMetadadosAnexoBancoHoras({ nome: "x.png", mime: "image/jpeg", tamanho: 10 }));
});

test("assinaturas PDF, JPEG e PNG são aceitas; bytes incompatíveis são rejeitados", () => {
  assert.equal(assinaturaAnexoBancoHorasValida("application/pdf", Buffer.from("%PDF-1.7")), true);
  assert.equal(assinaturaAnexoBancoHorasValida("image/jpeg", [0xff, 0xd8, 0xff, 0x00]), true);
  assert.equal(assinaturaAnexoBancoHorasValida("image/png", [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), true);
  assert.equal(assinaturaAnexoBancoHorasValida("application/pdf", Buffer.from("not-pdf")), false);
  assert.equal(assinaturaAnexoBancoHorasValida("image/jpeg", [0x89, 0x50, 0x4e]), false);
});

test("autorização de download limita solicitante ao próprio anexo e gestão ao modo administrativo", () => {
  const solicitacao = { policial_id: ATOR };
  assert.equal(podeAcessarAnexoBancoHoras({ id: ATOR, role: "policial", modo_acesso: "policial" }, solicitacao), true);
  assert.equal(podeAcessarAnexoBancoHoras({ id: TERCEIRO, role: "master", modo_acesso: "policial" }, solicitacao), false);
  for (const role of ["master", "p1", "oficial"]) {
    assert.equal(podeAcessarAnexoBancoHoras({ id: TERCEIRO, role, modo_acesso: "administrativo" }, solicitacao), true, role);
  }
  assert.equal(podeAcessarAnexoBancoHoras({ id: TERCEIRO, role: "p4", modo_acesso: "administrativo" }, solicitacao), false);
});

test("download de terceiro é negado antes de acessar Storage; Master administrativo recebe bytes privados", async () => {
  const bytes = Buffer.from("%PDF-1.7 synthetic only");
  const anexo = {
    id: ANEXO, solicitacao_id: SOLICITACAO, objeto_path: "synthetic/private.pdf", nome_arquivo: "comprovante.pdf",
    mime_type: "application/pdf", tamanho_bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"), estado: "DISPONIVEL", criado_em: "2026-12-15T12:00:00Z",
  };
  const terceiro = await executarRota({
    method: "GET", query: { acao: "anexo_arquivo", id: ANEXO },
    solicitacao: { policial_id: TERCEIRO }, anexo, bytes,
  });
  assert.equal(terceiro.status, 404);
  assert.equal(terceiro.chamadas.some(({ path }) => path.startsWith("/storage/v1/object/")), false);

  const master = await executarRota({
    role: "master", modo: "administrativo", method: "GET", query: { acao: "anexo_arquivo", id: ANEXO },
    solicitacao: { policial_id: TERCEIRO }, anexo, bytes,
  });
  assert.equal(master.status, 200);
  assert.deepEqual(master.body, bytes);
  assert.match(master.headers["cache-control"], /private.*no-store/);
  assert.equal(master.headers["x-content-type-options"], "nosniff");
  assert.equal(master.headers["content-disposition"].startsWith("attachment;"), true);
  assert.equal(master.body.signed_url, undefined);
  assert.equal(master.chamadas.some(({ path }) => path.includes("synthetic%2Fprivate") || path.includes("synthetic/private.pdf")), true);
});

test("download rejeita arquivo cujo conteúdo não corresponde ao SHA-256 armazenado", async () => {
  const bytes = Buffer.from("%PDF-1.7 synthetic bytes");
  const anexo = {
    id: ANEXO, solicitacao_id: SOLICITACAO, objeto_path: "synthetic/private.pdf", nome_arquivo: "comprovante.pdf",
    mime_type: "application/pdf", tamanho_bytes: bytes.length, sha256: "0".repeat(64), estado: "DISPONIVEL",
  };
  const resultado = await executarRota({
    role: "master", modo: "administrativo", method: "GET", query: { acao: "anexo_arquivo", id: ANEXO }, anexo, bytes,
  });
  assert.equal(resultado.status, 422);
  assert.match(resultado.body.error, /não corresponde/);
  assert.equal(Buffer.isBuffer(resultado.body), false);
});

test("download rejeita assinatura incompatível mesmo quando o hash informado confere", async () => {
  const bytes = Buffer.from("conteudo sintetico sem assinatura PDF");
  const anexo = {
    id: ANEXO, solicitacao_id: SOLICITACAO, objeto_path: "synthetic/private.pdf", nome_arquivo: "comprovante.pdf",
    mime_type: "application/pdf", tamanho_bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"), estado: "DISPONIVEL",
  };
  const resultado = await executarRota({
    role: "master", modo: "administrativo", method: "GET", query: { acao: "anexo_arquivo", id: ANEXO }, anexo, bytes,
  });
  assert.equal(resultado.status, 422);
  assert.match(resultado.body.error, /não corresponde/);
});

test("resposta GET expõe somente metadados do anexo, sem caminho, hash ou token", async () => {
  const bytes = Buffer.from("%PDF-1.7 synthetic");
  const anexo = {
    id: ANEXO, solicitacao_id: SOLICITACAO, objeto_path: "private/path-must-not-leak.pdf", nome_arquivo: "comprovante.pdf",
    mime_type: "application/pdf", tamanho_bytes: bytes.length, sha256: "a".repeat(64),
    upload_token_expira_em: "2027-01-01T00:00:00Z", estado: "DISPONIVEL", criado_em: "2026-12-15T12:00:00Z",
  };
  const resultado = await executarRota({
    role: "master", modo: "administrativo", method: "GET", solicitacao: { tipo: "inclusao_horas" }, anexo, bytes,
  });
  assert.equal(resultado.status, 200);
  const publico = resultado.body.solicitacoes[0].anexo_comprobatorio;
  assert.deepEqual(Object.keys(publico).sort(), ["criado_em", "estado", "id", "mime_type", "nome_arquivo", "solicitacao_id", "tamanho_bytes"].sort());
  const serializado = JSON.stringify(resultado.body);
  assert.doesNotMatch(serializado, /private\/path-must-not-leak|upload_token|sha256|signed_url/);
});

test("a criação registra atomicamente intenção/hash do comprovante e deixa sem-anexo pronta", async () => {
  const base = {
    tipo: "inclusao_horas", horas_solicitadas: 4, data_servico: "2026-12-01",
    turno: "A", numero_ocorrencia: "BO-123", justificativa: "Justificativa sintética",
    protocolo_submissao: 2,
    chave_idempotencia: "50000000-0000-4000-8000-000000000001",
  };
  const comAnexo = await executarRota({
    method: "POST",
    body: { ...base, anexo_comprobatorio: { nome_arquivo: "prova.pdf", mime_type: "application/pdf", tamanho_bytes: 40, sha256: "a".repeat(64) } },
  });
  assert.equal(comAnexo.status, 201);
  const insertComAnexo = comAnexo.chamadas.find(({ path, method }) => path === "/rest/v1/banco_horas_solicitacoes" && method === "POST");
  const bodyComAnexo = JSON.parse(insertComAnexo.body);
  assert.equal(bodyComAnexo.anexo_submissao_pendente, true);
  assert.equal(bodyComAnexo.anexo_submissao_sha256, "a".repeat(64));

  const semAnexo = await executarRota({ method: "POST", body: { ...base, chave_idempotencia: "50000000-0000-4000-8000-000000000002" } });
  assert.equal(semAnexo.status, 201);
  const insertSemAnexo = semAnexo.chamadas.find(({ path, method }) => path === "/rest/v1/banco_horas_solicitacoes" && method === "POST");
  const bodySemAnexo = JSON.parse(insertSemAnexo.body);
  assert.equal(bodySemAnexo.anexo_submissao_pendente, false);
  assert.equal(bodySemAnexo.anexo_submissao_sha256, null);
});

test("rejeita clientes sem o protocolo explícito de submissão", async () => {
  const resultado = await executarRota({ method: "POST", body: {
    tipo: "inclusao_horas", horas_solicitadas: 4, data_servico: "2026-12-01",
    turno: "A", numero_ocorrencia: "BO-123", justificativa: "Justificativa sintética",
  } });
  assert.equal(resultado.status, 426);
  assert.match(resultado.body.error, /Atualize a página/);
  assert.equal(resultado.chamadas.some(({ path, method }) => path === "/rest/v1/banco_horas_solicitacoes" && method === "POST"), false);
});

test("a listagem administrativa filtra no servidor as submissões ainda bloqueadas", async () => {
  const resultado = await executarRota({ role: "master", modo: "administrativo" });
  assert.equal(resultado.status, 200);
  const solicitacoes = resultado.chamadas.find(({ path }) => path === "/rest/v1/banco_horas_solicitacoes");
  assert.equal(solicitacoes.query.get("anexo_submissao_pendente"), "eq.false");
});

test("reserva de anexo não aceita dispensa nem solicitações de outro tipo", async () => {
  const resultado = await executarRota({
    method: "POST", body: {
      acao: "anexo_reservar", solicitacao_id: SOLICITACAO,
      nome_arquivo: "comprovante.pdf", mime_type: "application/pdf", tamanho_bytes: 10, sha256: "a".repeat(64),
    },
    solicitacao: { tipo: "dispensa", status: "pendente" },
  });
  assert.equal(resultado.status, 409);
  assert.equal(resultado.chamadas.some(({ path }) => path === "/rest/v1/banco_horas_solicitacao_anexos"), false);
});

test("solicitação pendente de folga reserva comprovante uma vez e emite URL do bucket privado", async () => {
  const anexoReserva = {
    id: ANEXO, solicitacao_id: SOLICITACAO, objeto_path: `${ATOR}/${SOLICITACAO}/synthetic.pdf`,
    nome_arquivo: "comprovante.pdf", mime_type: "application/pdf", tamanho_bytes: 10,
    sha256: "a".repeat(64), estado: "PENDENTE_UPLOAD", criado_em: "2026-12-28T12:00:00Z",
  };
  const resultado = await executarRota({
    method: "POST", body: {
      acao: "anexo_reservar", solicitacao_id: SOLICITACAO,
      nome_arquivo: "comprovante.pdf", mime_type: "application/pdf", tamanho_bytes: 10, sha256: "a".repeat(64),
    },
    solicitacao: { tipo: "folga", status: "pendente" }, anexoReserva,
  });
  assert.equal(resultado.status, 201);
  assert.equal(resultado.body.anexo.solicitacao_id, SOLICITACAO);
  assert.equal(resultado.body.anexo.estado, "PENDENTE_UPLOAD");
  assert.match(resultado.body.signed_url, /banco-horas-comprovantes/);
  assert.equal(resultado.chamadas.filter(({ path, method: m }) => path === "/rest/v1/banco_horas_solicitacao_anexos" && m === "POST").length, 1);
});

test("reenvio da solicitação de folga reutiliza a reserva pendente sem inserir outro vínculo", async () => {
  const anexo = {
    id: ANEXO, solicitacao_id: SOLICITACAO, objeto_path: `${ATOR}/${SOLICITACAO}/synthetic.pdf`,
    nome_arquivo: "comprovante.pdf", mime_type: "application/pdf", tamanho_bytes: 10,
    sha256: "a".repeat(64), estado: "PENDENTE_UPLOAD", criado_em: "2026-12-28T12:00:00Z",
  };
  const resultado = await executarRota({
    method: "POST", body: {
      acao: "anexo_reservar", solicitacao_id: SOLICITACAO,
      nome_arquivo: anexo.nome_arquivo, mime_type: anexo.mime_type,
      tamanho_bytes: anexo.tamanho_bytes, sha256: anexo.sha256,
    },
    solicitacao: { tipo: "folga", status: "pendente" }, anexo,
  });
  assert.equal(resultado.status, 201);
  assert.equal(resultado.body.anexo.id, ANEXO);
  assert.equal(resultado.chamadas.filter(({ path, method: m }) => path === "/rest/v1/banco_horas_solicitacao_anexos" && m === "POST").length, 0);
  assert.equal(resultado.chamadas.filter(({ path, method: m }) => path === "/rest/v1/banco_horas_solicitacao_anexos" && m === "PATCH").length, 1);
});
