import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/manual/20261130_licencas_atestados_medicos.sql", import.meta.url), "utf8");
const correcaoMasterPolicial = readFileSync(new URL("../supabase/manual/20261202_licencas_master_policial_rpc.sql", import.meta.url), "utf8");

test("migration prepara as seis tabelas, RLS e RPC exclusiva do backend", () => {
  for (const tabela of ["licencas_registros", "licencas_dados_restritos", "licencas_anexos", "licencas_periodos", "licencas_pericias", "licencas_eventos"]) {
    assert.match(sql, new RegExp(`create table public\\.${tabela}\\b`, "i"));
    assert.match(sql, new RegExp(`alter table public\\.${tabela} enable row level security`, "i"));
  }
  assert.match(sql, /revoke all on public\.licencas_registros[\s\S]*from public, anon, authenticated, service_role/i);
  assert.match(sql, /create function public\.licencas_operar_v1[\s\S]*security definer/i);
  assert.match(sql, /revoke all on function public\.licencas_operar_v1[\s\S]*from public, anon, authenticated, service_role/i);
  assert.match(sql, /grant execute on function public\.licencas_operar_v1[\s\S]*to service_role/i);
  assert.match(sql, /'ANEXO_URL_EMITIDA'/);
  assert.match(sql, /p_acao = 'anexo_url_emitida'[\s\S]*insert into public\.licencas_eventos/i);
  assert.match(sql, /raise exception 'Bucket licencas-medicas já existe/i);
});

test("migration aplica limites de anexos, bucket privado e histórico sem exclusão", () => {
  assert.match(sql, /tamanho_bytes between 1 and 5242880/i);
  assert.match(sql, /count\(\*\)[\s\S]*licencas_anexos[\s\S]*>= 3/i);
  assert.match(sql, /values \('licencas-medicas', 'licencas-medicas', false, 5242880/i);
  assert.match(sql, /on storage\.objects as restrictive for all to anon, authenticated/i);
  assert.match(sql, /case when p_dados->>'origem' = 'PRESENCIAL_P1' then 'RECEBIDA' else 'PENDENTE' end/i);
  assert.match(sql, /nullif\(btrim\(p_dados->>'cid'\), ''\)/);
  assert.doesNotMatch(sql, /O registro de CID requer autorização clínica ainda não configurada/i);
  assert.doesNotMatch(sql, /\bdelete\s+from\s+public\.licencas_/i);
});

test("migration falha com segurança quando os pré-requisitos de schema ou RLS não conferem", () => {
  assert.match(sql, /server_version_num'[)]::integer < 130000/i);
  assert.match(sql, /public\.policiais\.id deve ser UUID[\s\S]*?chave primária ou restrição UNIQUE/i);
  assert.match(sql, /public\.policiais\.role deve ser text ou varchar/i);
  assert.match(sql, /storage\.objects[\s\S]*?relrowsecurity/i);
  assert.match(sql, /rolname = 'service_role' and rolbypassrls/i);
  assert.match(sql, /colunas esperadas do Supabase Storage/i);
});

test("RPC restringe operações por perfil e não grava texto livre na auditoria", () => {
  assert.match(sql, /DIGITAL_POLICIAL'[\s\S]*?v_role not in \('policial', 'p1'\)/i);
  assert.match(sql, /Somente P1 pode confirmar recebimento físico/i);
  assert.match(sql, /v_role <> 'p1' and \(v_role <> 'policial' or p_ator_id <> v_registro\.policial_id\)/i);
  assert.match(sql, /PERICIA_FALTA[\s\S]*?'\{\}'::jsonb/i);
  assert.doesNotMatch(sql, /jsonb_build_object\('observacao',\s*left\(coalesce\(p_dados->>'observacao'/i);
});

test("correção da RPC limita Master às operações próprias permitidas em modo Policial", () => {
  assert.match(correcaoMasterPolicial, /create or replace function public\.licencas_operar_v1[\s\S]*security definer[\s\S]*set search_path = pg_catalog, pg_temp/i);
  assert.match(correcaoMasterPolicial, /v_master_self_operation := \(v_role = 'master' or v_is_master\)[\s\S]*p_dados->>'modo_acesso' = 'policial'[\s\S]*p_acao = 'criar'[\s\S]*p_dados->>'origem' = 'DIGITAL_POLICIAL'[\s\S]*p_dados->>'policial_id' = p_ator_id::text/i);
  assert.match(correcaoMasterPolicial, /p_acao in \('anexo_reservar', 'anexo_validar', 'anexo_rejeitar'\)[\s\S]*exists \([\s\S]*r\.policial_id = p_ator_id/i);
  assert.match(correcaoMasterPolicial, /v_role = 'p1_escalante_servico_ordinario'[\s\S]*\(\(v_role = 'master' or v_is_master\) and not coalesce\(v_master_self_operation, false\)\)/i);
  assert.match(correcaoMasterPolicial, /p_dados->>'modo_acesso' is distinct from 'policial'[\s\S]*p_ator_id <> v_id[\s\S]*v_role not in \('policial', 'p1'\) and not v_master_self_operation/i);
  assert.match(correcaoMasterPolicial, /anexo_reservar' then[\s\S]*and not v_master_self_operation/i);
  assert.match(correcaoMasterPolicial, /anexo_validar', 'anexo_rejeitar'[\s\S]*and not v_master_self_operation/i);
  assert.match(correcaoMasterPolicial, /v_role = 'master' or v_is_master[\s\S]*p_dados->>'modo_acesso' is distinct from 'administrativo'[\s\S]*p_dados->>'modo_acesso' is distinct from 'policial' or p_ator_id <> v_registro\.policial_id/i);
  assert.match(correcaoMasterPolicial, /v_role <> 'p1' then raise exception using errcode = '42501', message = 'Somente P1 pode confirmar recebimento físico.'/i);
  assert.match(correcaoMasterPolicial, /v_role <> 'p1' then raise exception using errcode = '42501', message = 'Somente P1 pode registrar períodos.'/i);
  assert.match(correcaoMasterPolicial, /v_role <> 'p1' or v_registro\.categoria <> 'LTS' then raise exception using errcode = '42501', message = 'Operação de perícia não autorizada.'/i);
  assert.match(correcaoMasterPolicial, /revoke all on function public\.licencas_operar_v1[\s\S]*from public, anon, authenticated, service_role[\s\S]*grant execute on function public\.licencas_operar_v1[\s\S]*to service_role/i);
  assert.match(correcaoMasterPolicial, /prosecdef[\s\S]*search_path=pg_catalog, pg_temp/i);
});
