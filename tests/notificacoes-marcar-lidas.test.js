import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(new URL("../supabase/manual/20261202_notificacoes_marcar_lidas.sql", import.meta.url), "utf8");
const api = readFileSync(new URL("../server/api/notificacoes/index.js", import.meta.url), "utf8");

test("RPC de leitura só atualiza lida_em do destinatário e é idempotente", () => {
  assert.match(migration, /security definer\s+set search_path = pg_catalog, pg_temp/i);
  assert.match(migration, /set lida_em = pg_catalog\.clock_timestamp\(\)[\s\S]*where n\.destinatario_id = p_destinatario_id[\s\S]*and n\.lida_em is null/i);
  assert.match(migration, /cardinality\(p_notificacao_ids\) > 500/i);
  assert.match(migration, /get diagnostics v_atualizadas = row_count/i);
  assert.match(migration, /revoke all on function public\.notificacoes_marcar_lidas_v1\(uuid,uuid\[\]\)[\s\S]*grant execute[\s\S]*to service_role/i);
  assert.doesNotMatch(migration, /grant\s+(insert|update|delete).*notificacoes_internas/i);
  assert.match(migration, /has_column_privilege\(v_role_service, v_tabela, 'lida_em', 'UPDATE'\)/i);
  assert.match(migration, /a\.attname <> 'lida_em'[\s\S]*has_column_privilege\(v_role_service, v_tabela, a\.attname, 'UPDATE'\)/i);
});

test("API usa sessão assinada como destinatário e não faz UPDATE direto", () => {
  assert.match(api, /p_destinatario_id:\s*destinatarioId/);
  assert.match(api, /marcarIDsComoLidas\(db, usuario\.id/);
  assert.match(api, /db\.rpc\(RPC_MARCAR_LIDAS/);
  assert.doesNotMatch(api, /\.update\(\{\s*lida_em/);
});
