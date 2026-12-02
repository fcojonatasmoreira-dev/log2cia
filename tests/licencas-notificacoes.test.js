import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(new URL("../supabase/manual/20261204_licencas_notificacoes.sql", import.meta.url), "utf8");
const api = readFileSync(new URL("../server/api/notificacoes/index.js", import.meta.url), "utf8");

test("notificações de Licenças dependem explicitamente das ações v2 da RPC instalada", () => {
  assert.match(migration, /pg_get_functiondef[\s\S]*pericia_agendar_v2[\s\S]*pericia_evento_v2/i);
  assert.match(migration, /RPC instalada sem ações versionadas de perícia/i);
});

test("notificações são anexadas ao evento na mesma transação e deduplicadas por destinatário/evento", () => {
  assert.match(migration, /after insert on public\.licencas_eventos/i);
  assert.match(migration, /LICENCA:' \|\| new\.id::text \|\| ':' \|\| v_tipo/i);
  assert.match(migration, /on conflict \(destinatario_id, evento_chave\) where evento_chave is not null do nothing/i);
  assert.match(migration, /notificacoes_internas_evento_uidx/i);
  assert.match(migration, /notificacoes_internas_referencia_tipo_check[\s\S]*left\(tipo, 8\) = 'LICENCA_'/i);
  assert.match(migration, /notificação falhar, a operação de origem também não será confirmada/i);
});

test("eventos e descrições não copiam campos clínicos ou texto livre para a central", () => {
  assert.doesNotMatch(migration, /insert into public\.notificacoes_internas\s*\([^)]*(cid|medico|crm|observacoes|motivo|anexo|documento)/i);
  assert.doesNotMatch(api, /LICENCA_[A-Z_]+\s*:\s*\{[^}]*\$\{|notificacao\.dados|licencas_dados_restritos/i);
  assert.match(api, /licenca_registro_id/);
  assert.match(api, /permissaoLicenca\(usuario, "listar_proprios"/);
  assert.match(api, /TIPOS_LICENCAS_ADMINISTRATIVOS/);
});

test("trigger deriva titulares e perfis da base, valida estado do evento e não recebe destinatário do cliente", () => {
  assert.match(migration, /security definer\s+set search_path = pg_catalog, pg_temp/i);
  assert.match(migration, /revoke all on function public\.licencas_notificacoes_evento_v1\(\) from public, anon, authenticated, service_role/i);
  assert.match(migration, /select r\.policial_id, p\.unidade::text[\s\S]*where r\.id = new\.registro_id/i);
  assert.match(migration, /v_unidade is not null and p\.unidade::text = v_unidade/i);
  assert.match(migration, /role, ''\)\)\) <> 'p1_escalante_servico_ordinario'[\s\S]*to_jsonb\(p\)->>'is_master' = 'true'/i);
  assert.match(migration, /new\.tipo in \('PERICIA_AGENDADA','PERICIA_REAGENDADA','PERICIA_FALTA','PERICIA_CANCELADA'\)[\s\S]*p\.id = new\.pericia_id and p\.registro_id = new\.registro_id/i);
  assert.doesNotMatch(migration, /p_destinatario_id|destinatario_id\s*:=\s*new\.dados/i);
  assert.equal((migration.match(/create trigger/gi) || []).length, 1);
  assert.match(migration, /after insert on public\.licencas_eventos/i);
  assert.doesNotMatch(migration, /after insert on public\.notificacoes_internas/i);
});

test("correção solicitada e resultado não são anunciados sem operações de domínio existentes", () => {
  assert.doesNotMatch(migration, /LICENCA_CORRECAO_SOLICITADA|LICENCA_RESULTADO_REGISTRADO/);
  assert.doesNotMatch(api, /LICENCA_CORRECAO_SOLICITADA|LICENCA_RESULTADO_REGISTRADO/);
});
