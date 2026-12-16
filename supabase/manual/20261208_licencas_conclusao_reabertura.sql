-- Licenças e Atestados — conclusão e reabertura administrativa.
-- Complementa 20261208_licencas_comparecimento_exclusao_entrega.sql.
-- Preparação local: revisar schema e não executar sem autorização própria.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $$
begin
  if to_regprocedure('public.licencas_operar_v2(text,uuid,jsonb)') is null then
    raise exception 'Pré-condição ausente: public.licencas_operar_v2(text,uuid,jsonb)';
  end if;
  if to_regprocedure('public.licencas_operar_v3(text,uuid,jsonb)') is not null then
    raise exception 'Colisão: public.licencas_operar_v3(text,uuid,jsonb) já existe';
  end if;
  if to_regclass('public.licencas_registros') is null
    or to_regclass('public.licencas_eventos') is null
    or to_regclass('public.licencas_anexos') is null
    or to_regclass('public.licencas_pericias') is null
    or to_regclass('public.licencas_periodos') is null then
    raise exception 'Pré-condição ausente: tabelas de Licenças';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint c
    where c.conrelid = 'public.licencas_eventos'::regclass
      and c.contype = 'c'
      and pg_catalog.pg_get_constraintdef(c.oid) like '%ESTADO_ALTERADO%'
  ) then
    raise exception 'Pré-condição ausente: tipo ESTADO_ALTERADO na auditoria de Licenças';
  end if;
  if not has_function_privilege('service_role', 'public.licencas_operar_v2(text,uuid,jsonb)', 'EXECUTE')
    or has_function_privilege('anon', 'public.licencas_operar_v2(text,uuid,jsonb)', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.licencas_operar_v2(text,uuid,jsonb)', 'EXECUTE')
    or exists (
      select 1 from pg_catalog.pg_proc p
      cross join lateral pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
      where p.oid = 'public.licencas_operar_v2(text,uuid,jsonb)'::regprocedure
        and a.privilege_type = 'EXECUTE'
        and a.grantee not in (p.proowner, (select oid from pg_catalog.pg_roles where rolname = 'service_role'))
    ) then
    raise exception 'Pré-condição incompatível: ACL da RPC v2';
  end if;
end;
$$;

create index licencas_periodos_registro_efetivo_idx
  on public.licencas_periodos (registro_id, criado_em desc, id desc);

-- A trilha de eventos é append-only para os fluxos ordinários, inclusive service_role.
create function public.licencas_eventos_impedir_alteracao()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception using errcode = '42501', message = 'O histórico de Licenças é imutável.';
  return old;
end;
$$;

revoke all on function public.licencas_eventos_impedir_alteracao() from public, anon, authenticated, service_role;
create trigger licencas_eventos_append_only
before update or delete on public.licencas_eventos
for each row execute function public.licencas_eventos_impedir_alteracao();

create trigger licencas_eventos_sem_truncate
before truncate on public.licencas_eventos
for each statement execute function public.licencas_eventos_impedir_alteracao();

create function public.licencas_operar_v3(p_acao text, p_ator_id uuid, p_dados jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_role text;
  v_is_master boolean;
  v_registro public.licencas_registros%rowtype;
  v_id uuid;
  v_estado text;
  v_hoje date := (clock_timestamp() at time zone 'America/Fortaleza')::date;
  v_data_fim_efetiva date;
  v_observacao text;
  v_justificativa text;
  v_estado_posterior text;
  v_acao_evento text;
  v_dados_evento jsonb;
begin
  if p_acao is null or p_acao not in ('concluir_acompanhamento', 'reabrir_acompanhamento') then
    if p_acao in ('receber', 'periodo', 'pericia_agendar', 'pericia_agendar_v2',
      'pericia_evento', 'pericia_evento_v2', 'anexo_reservar', 'anexo_validar', 'anexo_rejeitar') then
      v_id := nullif(p_dados->>'registro_id', '')::uuid;
      select r.estado into v_estado from public.licencas_registros r
      where r.id = v_id and r.excluido_em is null for update;
      if not found then raise exception using errcode = 'P0002', message = 'Registro não encontrado.'; end if;
      if v_estado = 'CONCLUIDO' then
        raise exception using errcode = '55000', message = 'Reabra o acompanhamento antes de alterar períodos, perícias, entrega ou anexos.';
      end if;
    end if;
    return public.licencas_operar_v2(p_acao, p_ator_id, coalesce(p_dados, '{}'::jsonb));
  end if;

  select lower(btrim(coalesce(p.role, ''))), coalesce((to_jsonb(p)->>'is_master')::boolean, false)
    into v_role, v_is_master
  from public.policiais p where p.id = p_ator_id;
  if not found then raise exception using errcode = '42501', message = 'Ator não autorizado.'; end if;
  if v_role = 'p1_escalante_servico_ordinario'
    or coalesce(p_dados->>'modo_acesso', '') <> 'administrativo'
    or not (v_role = 'p1' or v_role = 'master' or v_is_master) then
    raise exception using errcode = '42501', message = 'Somente P1 ou Master em modo Administrativo pode alterar o acompanhamento.';
  end if;

  v_id := nullif(p_dados->>'registro_id', '')::uuid;
  if v_id is null then raise exception using errcode = '22023', message = 'Registro inválido.'; end if;

  -- Serializa conclusão/reabertura no próprio registro para rejeitar duplicatas concorrentes.
  select * into v_registro
  from public.licencas_registros
  where id = v_id and excluido_em is null
  for update;
  if not found then raise exception using errcode = 'P0002', message = 'Registro não encontrado.'; end if;

  if p_acao = 'concluir_acompanhamento' then
    if v_registro.estado <> 'EM_ACOMPANHAMENTO' then
      raise exception using errcode = '40001', message = 'Somente registros em acompanhamento podem ser concluídos.';
    end if;
    if v_registro.entrega_fisica_status <> 'RECEBIDA' then
      raise exception using errcode = '55000', message = 'Confirme a entrega física antes de concluir o acompanhamento.';
    end if;
    select p.data_fim into v_data_fim_efetiva
    from public.licencas_periodos p
    where p.registro_id = v_id
    order by p.criado_em desc, p.id desc
    limit 1;
    v_data_fim_efetiva := coalesce(v_data_fim_efetiva, v_registro.data_fim);
    if v_registro.tipo_documental = 'LICENCA_ATESTADO' and v_data_fim_efetiva >= v_hoje then
      raise exception using errcode = '55000', message = 'O período de afastamento ainda não terminou.';
    end if;
    if v_registro.tipo_documental = 'DECLARACAO_COMPARECIMENTO'
      and v_registro.data_comparecimento > v_hoje then
      raise exception using errcode = '55000', message = 'A data do comparecimento ainda não ocorreu.';
    end if;
    if exists (
      select 1 from public.licencas_anexos a
      where a.registro_id = v_id and a.estado = 'PENDENTE_VALIDACAO'
    ) then
      raise exception using errcode = '55000', message = 'Há documento anexado aguardando validação.';
    end if;
    -- Uma LTS só pode ser encerrada quando existir histórico de perícia e
    -- todas as folhas da cadeia estiverem realizadas. Falta/cancelamento
    -- seguidos de novo agendamento deixam de ser folhas e preservam o histórico.
    if v_registro.tipo_documental = 'LICENCA_ATESTADO' and v_registro.categoria = 'LTS'
      and (not exists (
        select 1 from public.licencas_pericias p
        where p.registro_id = v_id
      ) or exists (
        select 1 from public.licencas_pericias p
        where p.registro_id = v_id
          and p.estado <> 'REALIZADA'
          and not exists (
            select 1 from public.licencas_pericias posterior
            where posterior.registro_id = v_id and posterior.substitui_pericia_id = p.id
          )
      )) then
      raise exception using errcode = '55000', message = 'Há pendência administrativa de perícia para esta LTS.';
    end if;

    v_estado_posterior := 'CONCLUIDO';
    v_acao_evento := 'CONCLUSAO_ACOMPANHAMENTO';
    v_observacao := nullif(btrim(coalesce(p_dados->>'observacao_administrativa', '')), '');
    if char_length(coalesce(v_observacao, '')) > 1000
      or coalesce(v_observacao, '') ~* '(^|[^[:alnum:]_])(cid([[:space:]-]?10)?|diagn[oó]stic[oa]s?)([^[:alnum:]_]|$)' then
      raise exception using errcode = '22023', message = 'A observação deve ser administrativa e ter até 1.000 caracteres.';
    end if;
  else
    if v_registro.estado <> 'CONCLUIDO' then
      raise exception using errcode = '40001', message = 'Somente registros concluídos podem ser reabertos.';
    end if;
    v_justificativa := btrim(coalesce(p_dados->>'justificativa', ''));
    if char_length(v_justificativa) not between 10 and 500
      or v_justificativa ~* '(^|[^[:alnum:]_])(cid([[:space:]-]?10)?|diagn[oó]stic[oa]s?)([^[:alnum:]_]|$)' then
      raise exception using errcode = '22023', message = 'Informe justificativa administrativa de 10 a 500 caracteres, sem dados clínicos.';
    end if;
    v_estado_posterior := 'EM_ACOMPANHAMENTO';
    v_acao_evento := 'REABERTURA_ACOMPANHAMENTO';
    v_observacao := v_justificativa;
  end if;

  update public.licencas_registros
  set estado = v_estado_posterior, atualizado_em = clock_timestamp()
  where id = v_id;

  v_dados_evento := jsonb_strip_nulls(jsonb_build_object(
    'acao', v_acao_evento,
    'estado_anterior', v_registro.estado,
    'estado_posterior', v_estado_posterior,
    'observacao_administrativa', v_observacao,
    'justificativa', case when p_acao = 'reabrir_acompanhamento' then v_justificativa else null end
  ));
  insert into public.licencas_eventos (registro_id, ator_id, tipo, dados)
  values (v_id, p_ator_id, 'ESTADO_ALTERADO', v_dados_evento);

  return jsonb_build_object('id', v_id, 'estado', v_estado_posterior, 'acao', v_acao_evento);
end;
$$;

revoke all on function public.licencas_operar_v3(text, uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.licencas_operar_v3(text, uuid, jsonb) to service_role;

commit;
