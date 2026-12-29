import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { normalizarCrmUf } from "../src/utils/licencasAtestados.js";

const migration = readFileSync(new URL("../supabase/manual/20261229_licencas_crm_atestado_conclusao.sql", import.meta.url), "utf8");
const api = readFileSync(new URL("../server/api/licencas/index.js", import.meta.url), "utf8");
const tela = readFileSync(new URL("../src/pages/LicencasAtestados.jsx", import.meta.url), "utf8");

test("CRM aceita letras e números, preserva a barra e padroniza em maiúsculas", () => {
  assert.equal(normalizarCrmUf("12345/ce"), "12345/CE");
  assert.equal(normalizarCrmUf("abC123 / ce"), "ABC123/CE");
  assert.equal(normalizarCrmUf("123Ab/CE"), "123AB/CE");
  assert.throws(() => normalizarCrmUf("AB#123/CE"), /CRM\/UF/);
  assert.throws(() => normalizarCrmUf("ABC123/CE/BR"), /CRM\/UF/);
});

test("migration amplia apenas o CRM e conclui atestado atomicamente após receber", () => {
  assert.match(migration, /licencas_dados_restritos_profissional_check[\s\S]*crm_uf ~ '\^\[A-Z0-9\]/i);
  assert.match(migration, /pg_get_functiondef\('public\.licencas_operar_v2[\s\S]*replace\(v_definicao, v_antigo, v_novo\)/i);
  assert.match(migration, /create function public\.licencas_operar_v5[\s\S]*security definer[\s\S]*set search_path = pg_catalog, pg_temp/i);
  assert.match(migration, /if p_acao = 'receber'[\s\S]*public\.licencas_operar_v3[\s\S]*v_registro\.categoria = 'ATESTADO'[\s\S]*set estado = 'CONCLUIDO'[\s\S]*insert into public\.licencas_eventos/i);
  assert.match(migration, /v_registro\.entrega_fisica_status = 'RECEBIDA'[\s\S]*v_registro\.estado = 'CONCLUIDO'[\s\S]*ja_confirmada/i);
  assert.match(migration, /if p_acao = 'editar_registro'[\s\S]*update public\.licencas_dados_restritos[\s\S]*insert into public\.licencas_eventos/i);
  assert.match(migration, /revoke all on function public\.licencas_operar_v5[\s\S]*grant execute on function public\.licencas_operar_v5[\s\S]*to service_role/i);
  assert.doesNotMatch(migration, /update public\.licencas_registros[\s\S]*set data_inicio|set dias_prescritos/i);
});

test("API encaminha recebimento e edição alfanumérica à RPC v5; a tela recarrega listas e indicadores", () => {
  assert.match(api, /const usaV5 = acao === "receber" \|\| \(acao === "editar_registro" && Object\.hasOwn\(dados, "crm_uf"\)\)/);
  assert.match(api, /usaV5 \? "licencas_operar_v5"/);
  assert.match(tela, /crm_uf: detalhe\.dados_restritos\?\.crm_uf/);
  assert.match(tela, /normalizarCrmUf\(campos\.crm_uf\)/);
  assert.match(tela, /obterRegistroLicenca\(detalhe\.registro\.id\),\s*carregarPainel\(\)/);
});
