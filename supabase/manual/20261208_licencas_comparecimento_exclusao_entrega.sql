begin;
set local lock_timeout = '5s';
set local statement_timeout = '90s';

do $$
begin
  if to_regprocedure('public.licencas_operar_v1(text,uuid,jsonb)') is null then
    raise exception 'Pré-condição ausente: public.licencas_operar_v1(text,uuid,jsonb)';
  end if;
  if to_regclass('public.licencas_registros') is null
    or to_regclass('public.licencas_dados_restritos') is null
    or to_regclass('public.licencas_eventos') is null then
    raise exception 'Pré-condição ausente: schema base de Licenças';
  end if;
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    raise exception 'Pré-condição ausente: role service_role';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'licencas_operar_v1'
      and p.prosecdef and 'search_path=pg_catalog, pg_temp' = any(coalesce(p.proconfig, array[]::text[]))
  ) then
    raise exception 'Pré-condição incompatível: atributos SECURITY DEFINER/search_path da RPC v1';
  end if;
  if not has_function_privilege('service_role', 'public.licencas_operar_v1(text,uuid,jsonb)', 'EXECUTE')
    or has_function_privilege('anon', 'public.licencas_operar_v1(text,uuid,jsonb)', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.licencas_operar_v1(text,uuid,jsonb)', 'EXECUTE')
    or exists (
      select 1 from pg_catalog.pg_proc p
      cross join lateral pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
      where p.oid = 'public.licencas_operar_v1(text,uuid,jsonb)'::regprocedure
        and a.privilege_type = 'EXECUTE'
        and a.grantee not in (p.proowner, (select oid from pg_catalog.pg_roles where rolname = 'service_role'))
    ) then
    raise exception 'Pré-condição incompatível: ACL da RPC v1 deve permanecer exclusiva de service_role';
  end if;
  if to_regprocedure('public.licencas_operar_v2(text,uuid,jsonb)') is not null
    or to_regclass('public.licencas_exclusoes') is not null then
    raise exception 'Colisão: objetos da migration já existem; revisar manualmente';
  end if;
  if exists (select 1 from pg_catalog.pg_attribute
      where attrelid = 'public.licencas_registros'::regclass and attname in
        ('tipo_documental', 'data_comparecimento', 'horario_chegada', 'horario_saida', 'excluido_em')
        and attnum > 0 and not attisdropped)
    or exists (select 1 from pg_catalog.pg_attribute
      where attrelid = 'public.licencas_dados_restritos'::regclass and attname in
        ('estabelecimento', 'profissional', 'registro_profissional', 'observacao_administrativa')
        and attnum > 0 and not attisdropped) then
    raise exception 'Colisão: colunas da migration já existem; revisar manualmente';
  end if;
end;
$$;

alter table public.licencas_registros
  add column tipo_documental text not null default 'LICENCA_ATESTADO',
  add column data_comparecimento date,
  add column horario_chegada time,
  add column horario_saida time,
  add column excluido_em timestamptz;

alter table public.licencas_registros
  drop constraint licencas_registros_dias_prescritos_check,
  alter column data_emissao drop not null,
  alter column data_inicio drop not null,
  alter column dias_prescritos drop not null;

alter table public.licencas_registros drop column data_fim;
alter table public.licencas_registros drop column retorno_previsto;
alter table public.licencas_registros drop column categoria;
alter table public.licencas_registros
  add column data_fim date generated always as (case when dias_prescritos is null then null else data_inicio + (dias_prescritos - 1) end) stored,
  add column retorno_previsto date generated always as (case when dias_prescritos is null then null else data_inicio + dias_prescritos end) stored,
  add column categoria text generated always as (case when dias_prescritos is null then null when dias_prescritos <= 3 then 'ATESTADO' else 'LTS' end) stored,
  add constraint licencas_registros_tipo_documental_check check (tipo_documental in ('LICENCA_ATESTADO', 'DECLARACAO_COMPARECIMENTO')),
  add constraint licencas_registros_tipo_dados_check check (
    (tipo_documental = 'LICENCA_ATESTADO' and data_emissao is not null and data_inicio is not null
      and dias_prescritos between 1 and 365 and data_comparecimento is null
      and horario_chegada is null and horario_saida is null)
    or
    (tipo_documental = 'DECLARACAO_COMPARECIMENTO' and data_emissao is null and data_inicio is null
      and dias_prescritos is null and data_comparecimento is not null
      and (horario_chegada is not null or horario_saida is not null)
      and (horario_chegada is null or horario_saida is null or horario_saida > horario_chegada))
  );

alter table public.licencas_dados_restritos
  alter column medico_nome drop not null,
  alter column crm_uf drop not null,
  add column estabelecimento text,
  add column profissional text,
  add column registro_profissional text,
  add column observacao_administrativa text;

alter table public.licencas_dados_restritos
  drop constraint licencas_dados_restritos_medico_nome_check,
  drop constraint licencas_dados_restritos_crm_uf_check,
  add constraint licencas_dados_restritos_profissional_check check (
    (medico_nome is null or char_length(btrim(medico_nome)) between 1 and 180)
    and (crm_uf is null or crm_uf ~ '^[0-9]{1,12}/[A-Z]{2}$')
    and ((medico_nome is null) = (crm_uf is null))
  ),
  add constraint licencas_dados_restritos_comparecimento_check check (
    (estabelecimento is null or char_length(btrim(estabelecimento)) between 1 and 180)
    and (profissional is null or char_length(btrim(profissional)) between 1 and 180)
    and (registro_profissional is null or char_length(btrim(registro_profissional)) between 1 and 24)
    and (observacao_administrativa is null or char_length(observacao_administrativa) <= 1000)
  );

create table public.licencas_exclusoes (
  registro_id uuid primary key references public.licencas_registros(id),
  ator_id uuid not null references public.policiais(id),
  justificativa text not null check (char_length(btrim(justificativa)) between 10 and 500),
  criado_em timestamptz not null default clock_timestamp()
);
alter table public.licencas_exclusoes enable row level security;
revoke all on public.licencas_exclusoes from public, anon, authenticated, service_role;
create index licencas_registros_ativos_tipo_idx
  on public.licencas_registros(tipo_documental, data_inicio desc) where excluido_em is null;

create function public.licencas_operar_v2(p_acao text, p_ator_id uuid, p_dados jsonb)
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
  v_resultado jsonb;
  v_dados jsonb := coalesce(p_dados, '{}'::jsonb);
  v_motivo text;
  v_master_self_operation boolean;
  v_master_admin_operation boolean;
  v_data_inicio date;
  v_dias integer;
begin
  select lower(btrim(coalesce(p.role, ''))), coalesce((to_jsonb(p)->>'is_master')::boolean, false)
    into v_role, v_is_master from public.policiais p where p.id = p_ator_id;
  if not found then raise exception using errcode = '42501', message = 'Ator não autorizado.'; end if;

  if p_acao = 'excluir' then
    if (v_role = 'p1_escalante_servico_ordinario' or not (v_role = 'master' or v_is_master)
      or v_dados->>'modo_acesso' is distinct from 'administrativo') then
      raise exception using errcode = '42501', message = 'Somente Master em modo Administrativo pode excluir registros.';
    end if;
    v_id := nullif(v_dados->>'registro_id', '')::uuid;
    v_motivo := btrim(coalesce(v_dados->>'justificativa', ''));
    if char_length(v_motivo) not between 10 and 500 then
      raise exception using errcode = '22023', message = 'Informe uma justificativa administrativa de 10 a 500 caracteres.';
    end if;
    if v_motivo ~* '(^|[^[:alnum:]_])(cid([[:space:]-]?10)?|diagn[oó]stic[oa]s?)([^[:alnum:]_]|$)' then
      raise exception using errcode = '22023', message = 'A justificativa não pode conter CID ou diagnóstico.';
    end if;
    select * into v_registro from public.licencas_registros where id = v_id for update;
    if not found then raise exception using errcode = 'P0002', message = 'Registro não encontrado.'; end if;
    if v_registro.excluido_em is not null then
      return jsonb_build_object('id', v_id, 'excluido', true, 'ja_excluido', true);
    end if;
    update public.licencas_registros set excluido_em = clock_timestamp(), atualizado_em = clock_timestamp() where id = v_id;
    insert into public.licencas_exclusoes (registro_id, ator_id, justificativa)
      values (v_id, p_ator_id, v_motivo);
    return jsonb_build_object('id', v_id, 'excluido', true);
  end if;

  if p_acao = 'criar' and v_dados->>'tipo_documental' = 'DECLARACAO_COMPARECIMENTO' then
    v_id := nullif(v_dados->>'policial_id', '')::uuid;
    if v_dados->>'origem' = 'DIGITAL_POLICIAL' then
      if v_role = 'p1_escalante_servico_ordinario' or v_dados->>'modo_acesso' is distinct from 'policial' or p_ator_id <> v_id
        or (v_role not in ('policial', 'p1', 'master') and not v_is_master) then
        raise exception using errcode = '42501', message = 'O envio digital deve ser do próprio policial em modo Policial.';
      end if;
    elsif v_dados->>'origem' = 'PRESENCIAL_P1' then
      if v_role = 'p1_escalante_servico_ordinario' or v_dados->>'modo_acesso' is distinct from 'administrativo'
        or (v_role <> 'p1' and not (v_role = 'master' or v_is_master)) then
        raise exception using errcode = '42501', message = 'Somente P1 ou Master administrativo pode cadastrar presencialmente.';
      end if;
    else
      raise exception using errcode = '22023', message = 'Origem do registro inválida.';
    end if;
    if v_id is null or nullif(v_dados->>'data_comparecimento', '') is null
      or (nullif(v_dados->>'horario_chegada', '') is null and nullif(v_dados->>'horario_saida', '') is null)
      or (nullif(v_dados->>'horario_chegada', '') is not null and nullif(v_dados->>'horario_saida', '') is not null
        and (v_dados->>'horario_saida')::time <= (v_dados->>'horario_chegada')::time) then
      raise exception using errcode = '22023', message = 'Dados da declaração de comparecimento inválidos.';
    end if;
    if char_length(coalesce(btrim(v_dados->>'estabelecimento'), '')) > 180
      or char_length(coalesce(btrim(v_dados->>'profissional'), '')) > 180
      or char_length(coalesce(btrim(v_dados->>'registro_profissional'), '')) > 24
      or char_length(coalesce(btrim(v_dados->>'observacao_administrativa'), '')) > 1000
      or coalesce(v_dados->>'observacao_administrativa', '') ~* '(^|[^[:alnum:]_])(cid([[:space:]-]?10)?|diagn[oó]stic[oa]s?)([^[:alnum:]_]|$)' then
      raise exception using errcode = '22023', message = 'Dados administrativos da declaração inválidos.';
    end if;
    insert into public.licencas_registros
      (policial_id, tipo_documental, data_comparecimento, horario_chegada, horario_saida, origem, criado_por,
       entrega_fisica_status, recebido_por, recebido_em)
    values (v_id, 'DECLARACAO_COMPARECIMENTO', (v_dados->>'data_comparecimento')::date,
      nullif(v_dados->>'horario_chegada', '')::time, nullif(v_dados->>'horario_saida', '')::time,
      v_dados->>'origem', p_ator_id, 'PENDENTE', null, null)
    returning * into v_registro;
    insert into public.licencas_dados_restritos
      (registro_id, cid, medico_nome, crm_uf, estabelecimento, profissional, registro_profissional, observacao_administrativa, atualizado_por)
    values (v_registro.id, null, null, null, nullif(btrim(v_dados->>'estabelecimento'), ''),
      nullif(btrim(v_dados->>'profissional'), ''), nullif(upper(btrim(v_dados->>'registro_profissional')), ''),
      nullif(btrim(v_dados->>'observacao_administrativa'), ''), p_ator_id);
    insert into public.licencas_eventos (registro_id, ator_id, tipo, dados)
      values (v_registro.id, p_ator_id, 'REGISTRO_CRIADO', jsonb_build_object('tipo_documental', 'DECLARACAO_COMPARECIMENTO'));
    return jsonb_build_object('id', v_registro.id, 'tipo_documental', 'DECLARACAO_COMPARECIMENTO', 'entrega_fisica_status', 'PENDENTE');
  end if;

  if p_acao = 'criar' then
    v_id := nullif(v_dados->>'policial_id', '')::uuid;
    v_data_inicio := nullif(v_dados->>'data_inicio', '')::date;
    v_dias := nullif(v_dados->>'dias_prescritos', '')::integer;
    v_master_self_operation := (v_role = 'master' or v_is_master)
      and v_role <> 'p1_escalante_servico_ordinario'
      and v_dados->>'modo_acesso' = 'policial'
      and v_dados->>'origem' = 'DIGITAL_POLICIAL'
      and v_id = p_ator_id;
    v_master_admin_operation := (v_role = 'master' or v_is_master)
      and v_role <> 'p1_escalante_servico_ordinario'
      and v_dados->>'modo_acesso' = 'administrativo'
      and v_dados->>'origem' = 'PRESENCIAL_P1';
    if v_dados->>'origem' = 'DIGITAL_POLICIAL' and (
      v_dados->>'modo_acesso' is distinct from 'policial'
      or p_ator_id <> v_id
      or (v_role not in ('policial', 'p1') and not coalesce(v_master_self_operation, false))
    ) then
      raise exception using errcode = '42501', message = 'O envio digital deve ser do próprio policial em modo Policial.';
    end if;
    if v_dados->>'origem' = 'PRESENCIAL_P1'
      and v_role <> 'p1' and not coalesce(v_master_admin_operation, false) then
      raise exception using errcode = '42501', message = 'Somente P1 ou Master administrativo pode registrar presencialmente.';
    end if;
    if v_dados->>'origem' not in ('DIGITAL_POLICIAL', 'PRESENCIAL_P1') then
      raise exception using errcode = '22023', message = 'Origem do registro inválida.';
    end if;
    if v_id is null or nullif(v_dados->>'data_emissao', '') is null
      or v_dias is null or v_dias not between 1 and 365 or v_data_inicio is null then
      raise exception using errcode = '22023', message = 'Dados do afastamento inválidos.';
    end if;
    if char_length(coalesce(btrim(v_dados->>'medico_nome'), '')) not between 1 and 180
      or upper(replace(btrim(coalesce(v_dados->>'crm_uf', '')), ' ', '')) !~ '^[0-9]{1,12}/[A-Z]{2}$'
      or char_length(coalesce(v_dados->>'cid', '')) > 32 then
      raise exception using errcode = '22023', message = 'Dados médicos inválidos.';
    end if;
    insert into public.licencas_registros
      (policial_id, data_emissao, data_inicio, dias_prescritos, origem, criado_por,
       entrega_fisica_status, recebido_por, recebido_em)
    values (v_id, (v_dados->>'data_emissao')::date, v_data_inicio, v_dias, v_dados->>'origem', p_ator_id,
      'PENDENTE', null, null)
    returning * into v_registro;
    insert into public.licencas_dados_restritos
      (registro_id, cid, medico_nome, crm_uf, atualizado_por)
    values (v_registro.id, nullif(btrim(v_dados->>'cid'), ''), btrim(v_dados->>'medico_nome'),
      upper(replace(btrim(v_dados->>'crm_uf'), ' ', '')), p_ator_id);
    insert into public.licencas_periodos (registro_id, data_inicio, data_fim, origem, criado_por)
    values (v_registro.id, v_registro.data_inicio, v_registro.data_fim, 'INICIAL', p_ator_id);
    insert into public.licencas_eventos (registro_id, ator_id, tipo)
      values (v_registro.id, p_ator_id, 'REGISTRO_CRIADO');
    return jsonb_build_object('id', v_registro.id, 'data_fim', v_registro.data_fim,
      'retorno_previsto', v_registro.retorno_previsto, 'categoria', v_registro.categoria,
      'entrega_fisica_status', 'PENDENTE');
  end if;

  if p_acao = 'receber' then
    if v_role = 'p1_escalante_servico_ordinario' or not ((v_role = 'p1' and v_dados->>'modo_acesso' = 'administrativo')
      or ((v_role = 'master' or v_is_master) and v_dados->>'modo_acesso' = 'administrativo')) then
      raise exception using errcode = '42501', message = 'Somente P1 ou Master administrativo pode confirmar recebimento físico.';
    end if;
    v_id := nullif(v_dados->>'registro_id', '')::uuid;
    select * into v_registro from public.licencas_registros where id = v_id for update;
    if not found or v_registro.excluido_em is not null then
      raise exception using errcode = 'P0002', message = 'Registro não encontrado.';
    end if;
    if v_registro.entrega_fisica_status = 'RECEBIDA' then
      return jsonb_build_object('id', v_id, 'entrega_fisica_status', 'RECEBIDA', 'ja_confirmada', true);
    end if;
  else
    v_id := nullif(v_dados->>'registro_id', '')::uuid;
    if v_id is not null then
      select * into v_registro from public.licencas_registros where id = v_id for update;
      if not found or v_registro.excluido_em is not null then
        raise exception using errcode = 'P0002', message = 'Registro não encontrado.';
      end if;
      if v_registro.tipo_documental = 'DECLARACAO_COMPARECIMENTO'
        and p_acao in ('periodo', 'pericia_agendar', 'pericia_agendar_v2', 'pericia_evento', 'pericia_evento_v2') then
        raise exception using errcode = '42501', message = 'Comparecimento não admite períodos ou perícias de afastamento.';
      end if;
    end if;
  end if;

  v_resultado := public.licencas_operar_v1(p_acao, p_ator_id, v_dados);
  return v_resultado;
end;
$$;

revoke all on function public.licencas_operar_v2(text, uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.licencas_operar_v2(text, uuid, jsonb) to service_role;

commit;
