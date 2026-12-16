import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const base = new URL("..", import.meta.url);
const migrationUrl = new URL("supabase/manual/20261211_banco_horas_movimentacoes_auditoria.sql", base);
const apiUrl = new URL("server/api/banco-horas/index.js", base);
const uiUrl = new URL("src/components/banco-horas/HistoricoAuditoria.jsx", base);

test("migration audita INSERT/UPDATE/DELETE atomicamente e mantém snapshots sem FK destrutiva", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.match(sql, /AFTER INSERT OR UPDATE OR DELETE ON public\.banco_horas_movimentacoes/);
  assert.match(sql, /registrar_utilizacao_folga_banco_horas_v2/);
  assert.doesNotMatch(sql, /CREATE(?: OR REPLACE)? FUNCTION public\.analisar_solicitacao_banco_horas_v4|banco_horas_solicitacoes_categoria_historico/i);
  assert.match(sql, /valores_anteriores jsonb/);
  assert.match(sql, /valores_posteriores jsonb/);
  assert.match(sql, /INSERT INTO public\.banco_horas_movimentacoes_auditoria/);
  assert.doesNotMatch(sql, /REFERENCES public\.banco_horas_movimentacoes[\s\S]{0,80}ON DELETE CASCADE/i);
  assert.match(sql, /BEFORE UPDATE OR DELETE OR TRUNCATE[\s\S]{0,140}impedir_alteracao_auditoria_banco_horas/i);
  assert.match(sql, /RAISE EXCEPTION 'BH_AUDIT_APPEND_ONLY'/i);
  assert.match(sql, /database_writer_unclassified/);
  assert.match(sql, /ALTER TABLE public\.banco_horas_movimentacoes_auditoria OWNER TO postgres/);
  assert.match(sql, /current_user <> 'postgres'/);
  assert.match(sql, /ator_tipo IN \('humano_autenticado','tecnico'\)/);
  assert.match(sql, /GRANT SELECT ON public\.banco_horas_movimentacoes_auditoria TO service_role/);
  assert.match(sql, /REVOKE ALL ON public\.banco_horas_movimentacoes_auditoria FROM PUBLIC, anon, authenticated, service_role/);
  assert.doesNotMatch(sql, /GRANT (?:INSERT|UPDATE|DELETE|ALL)[\s\S]{0,100}banco_horas_movimentacoes_auditoria[\s\S]{0,100}service_role/i);
});

test("API encaminha ator da sessão para RPCs auditadas e restringe leitura do histórico ao Master", async () => {
  const api = await readFile(apiUrl, "utf8");
  assert.match(api, /async function listarAuditoriaMovimentacoes[\s\S]{0,180}normalizarRole\(usuario\) !== "master"/);
  assert.match(api, /p_actor_id: usuario\.id/);
  assert.match(api, /p_actor_role: normalizarRole\(usuario\)/);
  for (const rpc of [
    "registrar_movimentacao_banco_horas_audit_v1",
    "conceder_folga_banco_horas_audit_v1",
    "utilizar_folga_banco_horas_audit_v1",
    "editar_movimentacao_banco_horas_audit_v1",
    "excluir_movimentacao_banco_horas_audit_v1",
  ]) assert.ok(api.includes(rpc), `RPC ausente na API: ${rpc}`);
  assert.match(api, /\.range\(offset, offset \+ limite - 1\)/);
});

test("tela do histórico oferece filtros e paginação", async () => {
  const ui = await readFile(uiUrl, "utf8");
  assert.match(ui, /policial_id/);
  assert.match(ui, /INSERT/);
  assert.match(ui, /UPDATE/);
  assert.match(ui, /DELETE/);
  assert.match(ui, /type="date"/);
  assert.match(ui, /Anterior/);
  assert.match(ui, /Próxima/);
});
