import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(new URL("../supabase/manual/20261208_licencas_comparecimento_exclusao_entrega.sql", import.meta.url), "utf8");
const notificacoesMigration = readFileSync(new URL("../supabase/manual/20261204_licencas_notificacoes.sql", import.meta.url), "utf8");
const api = readFileSync(new URL("../server/api/licencas/index.js", import.meta.url), "utf8");
const util = readFileSync(new URL("../src/utils/licencasAtestados.js", import.meta.url), "utf8");

test("migration mantém tombstone, trilha separada e RPC Master-only sem apagar anexos/histórico", () => {
  assert.match(migration, /add column tipo_documental text not null default 'LICENCA_ATESTADO'/i);
  assert.match(migration, /add column excluido_em timestamptz/i);
  assert.match(migration, /create table public\.licencas_exclusoes/i);
  assert.match(migration, /ator_id uuid not null references public\.policiais/i);
  assert.match(migration, /justificativa text not null/i);
  assert.match(migration, /p_acao = 'excluir'[\s\S]*v_role = 'master' or v_is_master/i);
  assert.match(migration, /v_role = 'p1_escalante_servico_ordinario' or v_dados->>'modo_acesso' is distinct from 'administrativo'[\s\S]*v_role <> 'p1' and not \(v_role = 'master' or v_is_master\)/i);
  assert.match(migration, /update public\.licencas_registros set excluido_em/i);
  assert.doesNotMatch(migration, /delete\s+from\s+public\.licencas_(?:anexos|registros)/i);
  assert.doesNotMatch(migration, /delete from public\.licencas_eventos/i);
  assert.match(migration, /revoke all on function public\.licencas_operar_v2[\s\S]*grant execute[\s\S]*to service_role/i);
});

test("criação de declaração exige horários coerentes e grava sem campos de afastamento ou períodos", () => {
  const inicioDeclaracao = migration.indexOf("if p_acao = 'criar' and v_dados->>'tipo_documental' = 'DECLARACAO_COMPARECIMENTO' then");
  const fimDeclaracao = migration.indexOf("if p_acao = 'criar' then", inicioDeclaracao + 1);
  const ramoDeclaracao = migration.slice(inicioDeclaracao, fimDeclaracao);
  assert.match(migration, /tipo_documental = 'DECLARACAO_COMPARECIMENTO'[\s\S]*data_inicio is null[\s\S]*dias_prescritos is null/i);
  assert.match(migration, /horario_chegada is not null or horario_saida is not null/i);
  assert.match(migration, /horario_saida > horario_chegada/i);
  assert.match(migration, /v_dados->>'observacao_administrativa'[\s\S]*~\*[\s\S]*diagn/i);
  assert.match(migration, /insert into public\.licencas_registros[\s\S]*'DECLARACAO_COMPARECIMENTO'[\s\S]*'PENDENTE'/i);
  assert.doesNotMatch(ramoDeclaracao, /insert into public\.licencas_periodos/i);
});

test("RPC v2 cria licença já pendente sem delegar à RPC que confirma cadastro presencial", () => {
  const inicioCriacao = migration.indexOf("if p_acao = 'criar' then", migration.indexOf("tipo_documental = 'DECLARACAO_COMPARECIMENTO'"));
  const fimCriacao = migration.indexOf("if p_acao = 'receber' then", inicioCriacao);
  const ramoCriacao = migration.slice(inicioCriacao, fimCriacao);
  assert.match(ramoCriacao, /insert into public\.licencas_registros[\s\S]*'PENDENTE', null, null/i);
  assert.match(ramoCriacao, /insert into public\.licencas_periodos[\s\S]*'INICIAL'/i);
  assert.match(ramoCriacao, /insert into public\.licencas_eventos[\s\S]*'REGISTRO_CRIADO'/i);
  assert.doesNotMatch(ramoCriacao, /licencas_operar_v1|ENTREGA_FISICA_RECEBIDA/i);
  assert.match(ramoCriacao, /v_master_self_operation :=[\s\S]*v_role <> 'p1_escalante_servico_ordinario'/i);
  assert.match(ramoCriacao, /v_master_admin_operation :=[\s\S]*v_role <> 'p1_escalante_servico_ordinario'/i);
  assert.match(notificacoesMigration, /licenca_evento_id bigint references public\.licencas_eventos\(id\) on delete restrict/i);
});

test("confirmação física idempotente grava o evento somente após atualizar o status", () => {
  assert.match(migration, /if p_acao = 'receber' then[\s\S]*for update[\s\S]*entrega_fisica_status = 'RECEBIDA'[\s\S]*ja_confirmada/i);
  assert.match(migration, /else[\s\S]*select \* into v_registro from public\.licencas_registros where id = v_id for update/i);
});

test("API omite tombstones em listas/detalhes/escala e bloqueia exclusão sem confirmação", () => {
  assert.match(api, /function aplicarFiltrosLista[\s\S]*is\("excluido_em", null\)/);
  assert.match(api, /acao === "resumo_escala"[\s\S]*is\("excluido_em", null\)/);
  assert.match(api, /select\(CAMPOS_REGISTRO\)\.eq\("id", id\)\.is\("excluido_em", null\)/);
  assert.match(api, /acao === "excluir" && dados\.confirmacao_explicita !== true/);
  assert.match(api, /db\.rpc\("licencas_operar_v2"/);
  assert.match(api, /function incluirFimEfetivo[\s\S]*from\("licencas_periodos"\)[\s\S]*data_fim_efetiva/);
  assert.match(api, /function filtrarPeriodoEfetivo[\s\S]*data_comparecimento[\s\S]*data_fim_efetiva/);
});

test("permissão de exclusão só é concedida a Master administrativo", () => {
  assert.match(util, /if \(admin\) return \[[^\]]*"excluir"/);
  assert.match(util, /if \(role === "p1"\) return \[[^\]]*\]\s*\.includes\(operacao\)/);
  assert.doesNotMatch(util.slice(util.indexOf('if (role === "p1")'), util.indexOf('if (role === "oficial")')), /"excluir"/);
});
