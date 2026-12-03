import test from "node:test";
import assert from "node:assert/strict";
import { criarRegistroLicenca, listarRegistrosLicencas, obterUrlAnexoLicenca } from "../src/services/licencasService.js";

test("serviço preserva o recorte do indicador na URL da listagem", async () => {
  const anterior = globalThis.fetch;
  let urlChamada;
  globalThis.fetch = async (url) => {
    urlChamada = new URL(url, "http://localhost");
    return Response.json({ registros: [], total: 0 });
  };
  try {
    await listarRegistrosLicencas({ indicador: "faltas_sem_agendamento", categoria: "LTS", estado: "EM_ACOMPANHAMENTO" });
  } finally { globalThis.fetch = anterior; }
  assert.equal(urlChamada.searchParams.get("indicador"), "faltas_sem_agendamento");
  assert.equal(urlChamada.searchParams.get("categoria"), "LTS");
  assert.equal(urlChamada.searchParams.get("estado"), "EM_ACOMPANHAMENTO");
});

test("serviço envia criação pelo gateway com credenciais e propaga a negação da API", async () => {
  const anterior = globalThis.fetch;
  let requisicao;
  globalThis.fetch = async (url, options) => {
    requisicao = { url, options };
    return Response.json({ error: "Sem permissão para esta operação." }, { status: 403 });
  };
  try {
    await assert.rejects(
      criarRegistroLicenca({ policial_id: "id-ficticio", origem: "DIGITAL_POLICIAL" }),
      { message: "Sem permissão para esta operação." },
    );
    assert.equal(requisicao.url, "/api/licencas");
    assert.equal(requisicao.options.credentials, "include");
    assert.equal(requisicao.options.method, "POST");
    assert.deepEqual(JSON.parse(requisicao.options.body), {
      acao: "criar", policial_id: "id-ficticio", origem: "DIGITAL_POLICIAL",
    });
  } finally { globalThis.fetch = anterior; }
});

test("serviço preserva a resposta distinta quando a RPC nega a operação", async () => {
  const anterior = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ error: "Operação não autorizada." }, { status: 403 });
  try {
    await assert.rejects(criarRegistroLicenca({}), { message: "Operação não autorizada." });
  } finally { globalThis.fetch = anterior; }
});

test("serviço solicita pré-visualização pela mesma operação autorizada de URL temporária", async () => {
  const anterior = globalThis.fetch;
  let urlChamada;
  globalThis.fetch = async (url) => {
    urlChamada = new URL(url, "http://localhost");
    return Response.json({ url: "https://storage.invalid/signed", expira_em_segundos: 60 });
  };
  try {
    await obterUrlAnexoLicenca("anexo-id", { visualizar: true });
  } finally { globalThis.fetch = anterior; }
  assert.equal(urlChamada.pathname, "/api/licencas");
  assert.equal(urlChamada.searchParams.get("acao"), "anexo_download");
  assert.equal(urlChamada.searchParams.get("visualizar"), "1");
});

test("serviço propaga erro de autorização ao solicitar pré-visualização", async () => {
  const anterior = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ error: "Sem permissão para acessar este anexo." }, { status: 403 });
  try {
    await assert.rejects(obterUrlAnexoLicenca("anexo-ficticio", { visualizar: true }), { message: "Sem permissão para acessar este anexo." });
  } finally { globalThis.fetch = anterior; }
});
