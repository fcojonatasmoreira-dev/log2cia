import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migrationBase = readFileSync(new URL("../supabase/manual/20261130_licencas_atestados_medicos.sql", import.meta.url), "utf8");
const migrationPericias = readFileSync(new URL("../supabase/manual/20261203_licencas_pericias_controle.sql", import.meta.url), "utf8");
const migrationMasterAdmin = readFileSync(new URL("../supabase/manual/20261203_licencas_master_admin_acoes.sql", import.meta.url), "utf8");
const pagina = readFileSync(new URL("../src/pages/LicencasAtestados.jsx", import.meta.url), "utf8");

test("controle de perícias usa estados existentes e mantém dados no histórico", () => {
  for (const estado of ["AGENDADA", "REALIZADA", "FALTA", "CANCELADA", "REAGENDADA"]) {
    assert.match(migrationBase, new RegExp(`'${estado}'`));
  }
  assert.match(migrationPericias, /PERICIA_FALTA/);
  assert.match(migrationPericias, /PERICIA_REALIZADA/);
  assert.match(migrationPericias, /PERICIA_CANCELADA/);
  assert.match(migrationPericias, /motivo_informado/);
  assert.match(migrationPericias, /observacoes_administrativas/);
  assert.match(migrationPericias, /v_estado = 'AGENDADA'[\s\S]*set estado = 'REAGENDADA'/);
  assert.match(migrationPericias, /v_estado not in \('AGENDADA', 'FALTA', 'REALIZADA', 'CANCELADA', 'REAGENDADA'\)/);
  assert.match(migrationPericias, /exists \(select 1 from public\.licencas_pericias where substitui_pericia_id = v_pericia_id\)/);
  assert.match(migrationPericias, /elsif exists \(select 1 from public\.licencas_pericias where registro_id = v_id\)/);
  assert.match(migrationPericias, /for update[\s\S]*-- O lock da linha-pai \(licencas_registros\) serializa todas as marcações/);
  assert.match(migrationPericias, /v_estado = 'REALIZADA'[\s\S]*'PERICIA_AGENDADA'[\s\S]*jsonb_build_object\('relacao', 'COMPLEMENTAR'\)/);
  assert.match(migrationPericias, /v_dados_evento := case[\s\S]*else '\{\}'::jsonb end/);
  assert.doesNotMatch(migrationPericias, /PERICIA_COMPLEMENTAR/);
  assert.match(migrationPericias, /char_length\(coalesce\(p_dados->>'observacoes', ''\)\) > 2000/);
  assert.match(migrationPericias, /diagn\[oó\]stic/);
  assert.match(migrationPericias, /p_acao in \('pericia_agendar', 'pericia_agendar_v2'\)/);
  assert.match(migrationPericias, /p_acao in \('pericia_evento', 'pericia_evento_v2'\)/);
  assert.match(migrationPericias, /set estado = v_estado[\s\S]*where id = v_pericia_id and registro_id = v_id and estado = 'AGENDADA'/);
});

test("perícias exigem P1 administrativo e LTS, mantêm trilha, e não alteram períodos", () => {
  assert.match(migrationPericias, /v_role <> 'p1' or p_dados->>'modo_acesso' is distinct from 'administrativo' or v_registro\.categoria <> 'LTS'/);
  assert.match(migrationPericias, /v_role <> 'p1' or p_dados->>'modo_acesso' is distinct from 'administrativo' then raise exception using errcode = '42501', message = 'Somente P1 administrativo pode atualizar perícias.'/);
  assert.match(migrationPericias, /insert into public\.licencas_pericias[\s\S]*substitui_pericia_id/);
  assert.match(migrationPericias, /insert into public\.licencas_eventos[\s\S]*PERICIA_REAGENDADA/);
  assert.match(migrationPericias, /PERICIA_FALTA[\s\S]*jsonb_strip_nulls\(jsonb_build_object/);
  const blocoPericia = migrationPericias.match(/elsif p_acao in \('pericia_agendar', 'pericia_agendar_v2'\) then([\s\S]*?)elsif p_acao = 'anexo_reservar' then/)?.[1] || "";
  assert.ok(blocoPericia);
  assert.doesNotMatch(blocoPericia, /update public\.licencas_periodos/i);
  const blocoEvento = migrationPericias.match(/elsif p_acao in \('pericia_evento', 'pericia_evento_v2'\) then([\s\S]*?)elsif p_acao = 'anexo_reservar' then/)?.[1] || "";
  assert.ok(blocoEvento);
  assert.doesNotMatch(blocoEvento, /update public\.licencas_periodos/i);
  assert.match(migrationPericias, /revoke all on function public\.licencas_operar_v1[\s\S]*from public, anon, authenticated, service_role[\s\S]*grant execute on function public\.licencas_operar_v1[\s\S]*to service_role/i);
});

test("migration manual libera ações administrativas ao Master sem alterar modo Policial ou ACL", () => {
  assert.match(migrationMasterAdmin, /create or replace function public\.licencas_operar_v1/);
  assert.match(migrationMasterAdmin, /security definer/i);
  assert.match(migrationMasterAdmin, /set search_path = pg_catalog, pg_temp/i);
  assert.match(migrationMasterAdmin, /v_master_admin_operation := \(v_role = 'master' or v_is_master\)[\s\S]*p_dados->>'modo_acesso' = 'administrativo'/);
  assert.match(migrationMasterAdmin, /p_acao = 'criar' and p_dados->>'origem' = 'PRESENCIAL_P1'/);
  for (const acao of ["receber", "periodo", "pericia_agendar", "pericia_agendar_v2", "pericia_evento", "pericia_evento_v2", "anexo_reservar", "anexo_validar", "anexo_rejeitar"]) {
    assert.ok(migrationMasterAdmin.includes(`'${acao}'`), `ação administrativa ${acao}`);
  }
  assert.match(migrationMasterAdmin, /v_role = 'p1_escalante_servico_ordinario'/);
  assert.match(migrationMasterAdmin, /p_ator_id <> v_registro\.policial_id/);
  assert.match(migrationMasterAdmin, /p_dados->>'policial_id' = p_ator_id::text/);
  assert.match(migrationMasterAdmin, /if \(v_role <> 'p1' and not v_master_admin_operation\) or p_dados->>'modo_acesso' is distinct from 'administrativo' or v_registro\.categoria <> 'LTS'/);
  assert.match(migrationMasterAdmin, /if \(v_role <> 'p1' and not v_master_admin_operation\) or p_dados->>'modo_acesso' is distinct from 'administrativo' then/);
  assert.match(migrationMasterAdmin, /has_function_privilege\('service_role', v_funcao, 'EXECUTE'\)/);
  assert.match(migrationMasterAdmin, /has_function_privilege\('anon', v_funcao, 'EXECUTE'\)/);
  assert.match(migrationMasterAdmin, /has_function_privilege\('authenticated', v_funcao, 'EXECUTE'\)/);
  assert.match(migrationMasterAdmin, /acl\.grantee = 0 and acl\.privilege_type = 'EXECUTE'/);
  assert.doesNotMatch(migrationMasterAdmin, /\b(?:grant|revoke)\s+(?:all|execute)/i);
  assert.match(migrationMasterAdmin, /begin;[\s\S]*commit;/i);
});

test("tela apresenta histórico, responsável e estados sem indicar homologação", () => {
  for (const trecho of [
    "Agendar primeira perícia", "Registrar comparecimento", "Registrar falta", "Cancelar", "Agendar perícia complementar", "licenca-timeline-track",
    "Agendar perícia relacionada", "responsável", "Quarta-feira é o dia preferencial",
    "não homologa nem altera o período do afastamento", "Informe apenas dados administrativos. Não registre CID ou diagnóstico.",
  ]) assert.ok(pagina.includes(trecho), trecho);
  assert.match(pagina, /podeGerirPericias && registro\.categoria === "LTS"/);
  assert.match(pagina, /podeGerirPericias && ultimaLinhaDaPericia && <div/);
  assert.match(pagina, /Informe apenas dados administrativos\. Não registre CID ou diagnóstico\./);
});
