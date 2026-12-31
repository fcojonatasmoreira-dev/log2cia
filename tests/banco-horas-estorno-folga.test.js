import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const base = new URL("..", import.meta.url);
const migrationUrl = new URL("supabase/manual/20261223_banco_horas_estorno_utilizacao_folga.sql", base);
const apiUrl = new URL("server/api/banco-horas/index.js", base);
const uiUrl = new URL("src/pages/BancoHoras.jsx", base);

test("migration grava estorno único, exige uso manual e restaura a mesma unidade transacionalmente", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.match(sql, /UNIQUE \(movimentacao_original_id\)/);
  assert.doesNotMatch(sql, /UNIQUE \(folga_unidade_id\)/);
  assert.match(sql, /pg_advisory_xact_lock/);
  assert.match(sql, /WHERE m\.id=p_movimentacao_id\s+FOR UPDATE/);
  assert.match(sql, /v_original\.solicitacao_id IS NOT NULL[\s\S]*?BH_FOLGA_ESTORNO_UTILIZACAO_VINCULADA/);
  assert.match(sql, /r\.situacao IN \('reservada','consumida'\)/);
  assert.match(sql, /SET situacao='disponivel'[\s\S]*?situacao_por=p_actor_id[\s\S]*?motivo_situacao=v_reason/);
  assert.match(sql, /INSERT INTO public\.banco_horas_folgas_estornos[\s\S]*?v_original\.id,v_unidade\.id,v_original\.policial_id,p_actor_id/);
  assert.match(sql, /p_actor_role NOT IN \('master','oficial'\)/);
  assert.match(sql, /current_user <> 'postgres' AND NOT EXISTS/);
  assert.match(sql, /FROM pg_catalog\.pg_roles\s+WHERE rolname=current_user AND rolsuper/);
  assert.match(sql, /BH_FOLGA_ESTORNO_REQUIRES_POSTGRES_OR_SUPERUSER/);
  assert.match(sql, /justificativa text NOT NULL/);
  assert.match(sql, /BEFORE UPDATE OR DELETE OR TRUNCATE/);
  assert.doesNotMatch(sql, /INSERT INTO public\.banco_horas_movimentacoes\s*\(/);
  assert.match(sql, /CREATE TABLE public\.banco_horas_folgas_utilizacoes_ativas/);
  assert.match(sql, /r\.situacao='reservada'[\s\S]*?r\.situacao='consumida' AND r\.solicitacao_id IS DISTINCT FROM v_mov\.solicitacao_id/);
  assert.match(sql, /SELECT m\.\* INTO v_mov[\s\S]*?WHERE m\.id=NEW\.id/);
  assert.match(sql, /SET folga_unidade_id=v_mov\.folga_unidade_id,policial_id=v_mov\.policial_id\s+WHERE movimentacao_id=v_mov\.id/);
  assert.match(sql, /folga_unidade_id uuid PRIMARY KEY/);
  assert.match(sql, /ON CONFLICT DO NOTHING/);
  assert.match(sql, /WHERE m\.tipo='utilizacao_folga' AND m\.folga_unidade_id IS NOT NULL/);
  assert.match(sql, /BH_FOLGA_UNIDADE_JA_UTILIZADA/);
  assert.match(sql, /DROP INDEX public\.banco_horas_movimentacoes_folga_unidade_uidx/);
  assert.match(sql, /DELETE FROM public\.banco_horas_folgas_utilizacoes_ativas[\s\S]*?UPDATE public\.banco_horas_folgas_unidades/);
});

test("pós-check verifica ACL de PUBLIC pelo grantee especial, sem inventar papel", async () => {
  const sql = await readFile(new URL("supabase/manual/20261223_banco_horas_estorno_poscheck.sql", base), "utf8");
  assert.doesNotMatch(sql, /has_function_privilege\s*\(\s*'PUBLIC'/i);
  assert.match(sql, /aclexplode\([\s\S]*?acl\.grantee=0 AND acl\.privilege_type='EXECUTE'/);
});

test("preflight e pós-check protegem unicidade ativa e compatibilidade histórica", async () => {
  const [preflight, poscheck, functional, concurrency, homologation] = await Promise.all([
    readFile(new URL("supabase/manual/20261223_banco_horas_estorno_preflight.sql", base), "utf8"),
    readFile(new URL("supabase/manual/20261223_banco_horas_estorno_poscheck.sql", base), "utf8"),
    readFile(new URL("tests/postgres/assert-banco-horas-estorno-folga-restaurado.sql", base), "utf8"),
    readFile(new URL("tests/postgres/run-banco-horas-estorno-concorrencia-restaurado.sh", base), "utf8"),
    readFile(new URL("tests/postgres/run-banco-horas-estorno-homologacao.sh", base), "utf8"),
  ]);
  assert.match(preflight, /source_unique_index_missing_or_changed/);
  assert.match(preflight, /m\.tipo='utilizacao_folga'\s+AND m\.folga_unidade_id IS NOT NULL/);
  assert.match(preflight, /v_apply oid := pg_catalog\.to_regprocedure\('public\.aplicar_dispensa_folga_escala_banco_horas_v1/);
  assert.match(preflight, /consumed_reservation_movement_mismatch/);
  assert.match(poscheck, /active_unique_guard_mismatch/);
  assert.match(poscheck, /active_use_registry_mismatch/);
  assert.match(poscheck, /m\.tipo='utilizacao_folga' AND m\.folga_unidade_id IS NULL/);
  assert.match(poscheck, /r\.situacao='reservada'[\s\S]*?r\.situacao='consumida' AND r\.solicitacao_id IS DISTINCT FROM m\.solicitacao_id/);
  assert.match(poscheck, /banco_horas_movimentacoes_folga_unidade_uidx/);
  assert.match(functional, /duplicate_consumption_accepted/);
  assert.match(functional, /m3_reassignment_not_registered/);
  assert.match(functional, /aplicar_dispensa_folga_escala_banco_horas_v1/);
  assert.match(functional, /deferred_consumption=ok\|m3_reassignment=ok\|m3_ledger_units=consistent\|deferred_estorno=blocked/);
  assert.match(functional, /active_use_not_released_after_estorno/);
  assert.match(functional, /same_unit_not_reused/);
  assert.match(concurrency, /concurrent_duplicate_consumption/);
  assert.match(concurrency, /banco_horas_folgas_utilizacoes_ativas/);
  assert.match(concurrency, /if wait "\$pid_a"; then status_a=0; else status_a=\$\?; fi/);
  assert.match(concurrency, /"\$err_main" "\$err_a" "\$err_b"/);
  assert.match(concurrency, /BH_FOLGA_ESTORNO_CONCURRENCY_HELD\|diagnostics=tmpfs/);
  assert.match(homologation, /ESTORNO_HOMOLOGATION_HELD\|container=%s\|database=%s\|work=%s/);
  assert.match(homologation, /\$STAGE\" != estorno_poscheck/);
  assert.doesNotMatch(homologation, /estorno_postcheck/);
  assert.match(homologation, /grep -E '\^ESTORNO_HOMOLOGATION_HELD/);
  assert.match(homologation, /WORK\/restore\.stdout/);
});

test("API e interface reservam o estorno a Master/Oficial e não expõem excluir na utilização de folga", async () => {
  const [api, ui] = await Promise.all([readFile(apiUrl, "utf8"), readFile(uiUrl, "utf8")]);
  assert.match(api, /estornar_utilizacao_folga: \["master", "oficial"\]/);
  assert.match(api, /estornar_utilizacao_folga_banco_horas_v1/);
  assert.match(api, /BH_FOLGA_ESTORNO_UTILIZACAO_VINCULADA/);
  assert.match(ui, /item\.tipo === "utilizacao_folga" \?\s*\(/);
  assert.match(ui, /!item\.solicitacao_id/);
  assert.match(ui, /"Estornar"/);
  assert.match(ui, /!item\.solicitacao_id && item\.folga_unidade_id && \(item\.estorno/);
});

test("concessão estornada sai da operação e sua rastreabilidade continua só na auditoria interna", async () => {
  const [api, ui] = await Promise.all([readFile(apiUrl, "utf8"), readFile(uiUrl, "utf8")]);
  assert.match(api, /\.select\("movimentacao_id"\)[\s\S]*?idsMovimentacoesEstornadas/);
  assert.match(api, /movimentacoesComFolga\.filter\(\(item\) => !idsMovimentacoesEstornadas\.has\(item\.id\)\)/);
  assert.match(api, /db\.from\("banco_horas_movimentacoes_auditoria"\)/);
  assert.doesNotMatch(api, /estorno_concessao:/);
  assert.doesNotMatch(ui, /estorno_concessao|Concessão estornada|>Estornada</);
  assert.match(ui, /Movimentação removida do extrato com sucesso/);
});
