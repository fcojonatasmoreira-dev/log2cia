import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const [api, dashboard, policial, attachment, migration, preflight, postcheck, cutover] = await Promise.all([
  read("../server/api/banco-horas/index.js"),
  read("../server/api/dashboard.js"),
  read("../src/pages/BancoHorasPolicial.jsx"),
  read("../src/components/banco-horas/AnexoSolicitacao.jsx"),
  read("../supabase/manual/20261230_banco_horas_submissao_comprovante_sync.sql"),
  read("../supabase/manual/20261230_banco_horas_submissao_comprovante_sync_preflight.sql"),
  read("../supabase/manual/20261230_banco_horas_submissao_comprovante_sync_postcheck.sql"),
  read("../supabase/manual/20261230_banco_horas_submissao_comprovante_sync_cutover_check.sql"),
]);

test("a intenção do comprovante é registrada atomicamente na criação idempotente", () => {
  assert.match(api, /body\.protocolo_submissao !== 2/);
  assert.match(api, /respostaErro\(res, 426,[\s\S]*?Atualize a página/);
  assert.match(api, /anexo_submissao_pendente:\s*Boolean\(metadadosAnexo\)/);
  assert.match(api, /anexo_submissao_sha256:\s*metadadosAnexo\?\.sha256/);
  assert.match(api, /solicitacao\.anexo_submissao_sha256 !== hashArquivo/);
  assert.match(policial, /anexo_comprobatorio:\s*anexoComprobatorio/);
});

test("lista, contador, notificações e decisão bloqueiam submissões incompletas", () => {
  assert.match(api, /if \(gestorAdministrativo\) solQuery = solQuery\.eq\("anexo_submissao_pendente", false\)/);
  assert.match(dashboard, /eq\("status", "pendente"\)\.eq\("anexo_submissao_pendente", false\)/);
  assert.match(migration, /SUBMISSAO_ANEXO_INCOMPLETA/);
  assert.match(migration, /OLD\.anexo_submissao_pendente IS DISTINCT FROM false AND NEW\.anexo_submissao_pendente=false/);
  assert.match(migration, /concluir_solicitacao_sem_anexo_banco_horas_v1/);
  assert.match(migration, /a\.estado IS DISTINCT FROM 'DISPONIVEL'/);
  assert.match(migration, /anexo_submissao_sha256 IS NULL/);
  assert.match(api, /select\("id,anexo_submissao_pendente"\)[\s\S]*?submissao\.anexo_submissao_pendente !== false/);
  assert.match(api, /sincronização segura das submissões ainda não está instalada/);
});

test("liberação verifica o hash e confirma anexo e solicitação na mesma transação", () => {
  assert.match(api, /confirmar_anexo_solicitacao_banco_horas_v1/);
  assert.match(migration, /SELECT \* INTO v_solicitacao[\s\S]*?FOR UPDATE/);
  assert.match(migration, /v_solicitacao\.anexo_submissao_sha256 IS DISTINCT FROM v_anexo\.sha256/);
  assert.match(migration, /SET estado='DISPONIVEL'[\s\S]*?SET anexo_submissao_pendente=false/);
  assert.match(attachment, /Concluir sem comprovante/);
});

test("preflight e pós-check são somente leitura e verificam ACL/trigger e PostgreSQL 17.6", () => {
  assert.match(preflight, /BEGIN READ ONLY/);
  assert.match(postcheck, /BEGIN READ ONLY/);
  assert.match(cutover, /BEGIN READ ONLY/);
  assert.match(cutover, /active_requests_must_be_drained/);
  assert.match(preflight, /server_version_num.*170006/);
  assert.match(postcheck, /has_function_privilege\('anon'/);
  assert.match(postcheck, /has_function_privilege\('authenticated'/);
});
