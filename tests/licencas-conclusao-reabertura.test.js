import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { permissaoLicenca } from "../src/utils/licencasAtestados.js";
import { montarTimelineLicencas } from "../src/utils/licencasTimeline.js";

const migration = readFileSync(new URL("../supabase/manual/20261208_licencas_conclusao_reabertura.sql", import.meta.url), "utf8");

test("somente P1 e Master administrativos podem concluir e reabrir", () => {
  const p1 = { id: "p1", role: "p1", modo_acesso: "administrativo" };
  const master = { id: "master", role: "master", modo_acesso: "administrativo" };
  const oficial = { id: "oficial", role: "oficial", modo_acesso: "administrativo" };
  const p1Policial = { id: "p1", role: "policial", perfil_base: "p1", modo_acesso: "policial" };
  const escalante = { id: "esc", role: "p1_escalante_servico_ordinario", modo_acesso: "administrativo" };
  for (const acao of ["concluir_acompanhamento", "reabrir_acompanhamento"]) {
    assert.equal(permissaoLicenca(p1, acao), true);
    assert.equal(permissaoLicenca(master, acao), true);
    assert.equal(permissaoLicenca(oficial, acao), false);
    assert.equal(permissaoLicenca(p1Policial, acao), false);
    assert.equal(permissaoLicenca(escalante, acao), false);
  }
});

test("timeline preserva conclusão e reabertura com estados, ator e justificativa administrativa", () => {
  const registro = { id: "r1", tipo_documental: "LICENCA_ATESTADO", categoria: "ATESTADO", estado: "EM_ACOMPANHAMENTO" };
  const eventos = [
    { id: 1, tipo: "ESTADO_ALTERADO", ator_id: "p1", criado_em: "2026-12-07T12:00:00Z", dados: { acao: "CONCLUSAO_ACOMPANHAMENTO", estado_anterior: "EM_ACOMPANHAMENTO", estado_posterior: "CONCLUIDO", observacao_administrativa: "Conferência concluída." } },
    { id: 2, tipo: "ESTADO_ALTERADO", ator_id: "master", criado_em: "2026-12-08T12:00:00Z", dados: { acao: "REABERTURA_ACOMPANHAMENTO", estado_anterior: "CONCLUIDO", estado_posterior: "EM_ACOMPANHAMENTO", justificativa: "Revisão administrativa solicitada." } },
  ];
  const timeline = montarTimelineLicencas(registro, eventos, []);
  assert.deepEqual(timeline.map(({ titulo }) => titulo), ["Acompanhamento concluído", "Acompanhamento reaberto"]);
  assert.match(timeline[0].descricao, /Em acompanhamento para Concluído.*Conferência concluída/);
  assert.match(timeline[1].descricao, /Concluído para Em acompanhamento.*Revisão administrativa solicitada/);
  assert.deepEqual(timeline.map(({ ator_id }) => ator_id), ["p1", "master"]);
});

test("RPC serializa transições, valida estado e registra a auditoria atomicamente", () => {
  assert.match(migration, /create function public\.licencas_operar_v3[\s\S]*security definer[\s\S]*set search_path = pg_catalog, pg_temp/i);
  assert.match(migration, /select \* into v_registro[\s\S]*where id = v_id and excluido_em is null[\s\S]*for update/i);
  assert.match(migration, /v_registro\.estado <> 'EM_ACOMPANHAMENTO'[\s\S]*v_registro\.estado <> 'CONCLUIDO'/i);
  assert.match(migration, /update public\.licencas_registros[\s\S]*insert into public\.licencas_eventos[\s\S]*'ESTADO_ALTERADO'/i);
  assert.match(migration, /revoke all on function public\.licencas_operar_v3[\s\S]*grant execute on function public\.licencas_operar_v3[\s\S]*to service_role/i);
  assert.match(migration, /create trigger licencas_eventos_append_only[\s\S]*before update or delete/i);
  assert.match(migration, /create trigger licencas_eventos_sem_truncate[\s\S]*before truncate/i);
  assert.match(migration, /order by p\.criado_em desc, p\.id desc[\s\S]*limit 1[\s\S]*v_data_fim_efetiva/i);
  const sqlExecutavel = migration.replace(/^\s*--.*$/gm, "");
  assert.doesNotMatch(sqlExecutavel, /(?:from|update|insert into|delete from)\s+public\.(?:banco_horas|permutas_servico|[^\s]*escala)/i);
});

test("gate de perícia da LTS usa o estado das folhas da cadeia", () => {
  const pendencia = (pericias) => {
    if (!pericias.length) return true;
    const idsComSucessor = new Set(pericias.map((item) => item.substitui_pericia_id).filter(Boolean));
    return pericias.some((item) => !idsComSucessor.has(item.id) && item.estado !== "REALIZADA");
  };
  assert.equal(pendencia([]), true, "sem perícia permanece pendente");
  assert.equal(pendencia([{ id: "r", estado: "REALIZADA" }]), false, "perícia realizada pode liberar");
  assert.equal(pendencia([{ id: "a", estado: "AGENDADA" }]), true, "agendamento ativo bloqueia");
  assert.equal(pendencia([
    { id: "r", estado: "REALIZADA" },
    { id: "c", estado: "CANCELADA", substitui_pericia_id: "r" },
  ]), true, "cancelamento terminal sem nova perícia bloqueia");
  assert.equal(pendencia([
    { id: "f", estado: "FALTA" },
    { id: "r", estado: "REALIZADA", substitui_pericia_id: "f" },
  ]), false, "falta seguida de perícia realizada fica resolvida");
  assert.match(migration, /or exists \([\s\S]*p\.estado <> 'REALIZADA'[\s\S]*not exists \([\s\S]*posterior\.substitui_pericia_id = p\.id/i);
});

test("RPC bloqueia mutações comuns após conclusão e não reabre registros excluídos", () => {
  assert.match(migration, /if p_acao in \('receber', 'periodo',[\s\S]*'anexo_validar', 'anexo_rejeitar'\)[\s\S]*where r\.id = v_id and r\.excluido_em is null for update[\s\S]*if v_estado = 'CONCLUIDO'[\s\S]*return public\.licencas_operar_v2/i);
  assert.match(migration, /where id = v_id and excluido_em is null[\s\S]*for update[\s\S]*if p_acao = 'concluir_acompanhamento'[\s\S]*else[\s\S]*if v_registro\.estado <> 'CONCLUIDO'/i);
  assert.match(migration, /v_role = 'p1_escalante_servico_ordinario'[\s\S]*coalesce\(p_dados->>'modo_acesso', ''\) <> 'administrativo'[\s\S]*not \(v_role = 'p1' or v_role = 'master' or v_is_master\)/i);
});
