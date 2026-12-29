-- Licenças: CRM alfanumérico e conclusão documental automática de atestados.
-- Preparação manual. Não aplicar sem revisar o schema remoto e a ordem das RPCs.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $$
declare
  v_definicao text;
  v_antigo text := '!~ ''^[0-9]{1,12}/[A-Z]{2}$''';
  v_novo text := '!~ ''^[A-Z0-9]{1,12}/[A-Z]{2}$''';
begin
  if to_regprocedure('public.licencas_operar_v3(text,uuid,jsonb)') is null
    or to_regprocedure('public.licencas_operar_v4(text,uuid,jsonb)') is null
    or to_regprocedure('public.licencas_operar_v5(text,uuid,jsonb)') is not null
    or to_regclass('public.licencas_registros') is null
    or to_regclass('public.licencas_dados_restritos') is null
    or to_regclass('public.licencas_eventos') is null then
    raise exception 'Pré-condição ausente ou colisão: schema/RPC de Licenças incompatível';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint c
    where c.conrelid = 'public.licencas_dados_restritos'::regclass
      and c.conname = 'licencas_dados_restritos_profissional_check'
      and c.contype = 'c'
  ) then
    raise exception 'Pré-condição ausente: constraint profissional de dados restritos';
  end if;
  v_definicao := pg_catalog.pg_get_functiondef('public.licencas_operar_v2(text,uuid,jsonb)'::regprocedure);
  if length(v_definicao) - length(replace(v_definicao, v_antigo, '')) <> length(v_antigo) then
    raise exception 'Pré-condição incompatível: validação CRM da RPC v2 não corresponde ao esperado';
  end if;
  if not has_function_privilege('service_role', 'public.licencas_operar_v4(text,uuid,jsonb)', 'EXECUTE')
    or has_function_privilege('anon', 'public.licencas_operar_v4(text,uuid,jsonb)', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.licencas_operar_v4(text,uuid,jsonb)', 'EXECUTE') then
    raise exception 'Pré-condição incompatível: ACL da RPC v4';
  end if;
end;
$$;

-- Amplia somente o componente de registro; mantém UF, tamanho, pareamento
-- médico/CRM e todos os valores já armazenados.
alter table public.licencas_dados_restritos
  drop constraint licencas_dados_restritos_profissional_check,
  add constraint licencas_dados_restritos_profissional_check check (
    (medico_nome is null or char_length(btrim(medico_nome)) between 1 and 180)
    and (crm_uf is null or crm_uf ~ '^[A-Z0-9]{1,12}/[A-Z]{2}$')
    and ((medico_nome is null) = (crm_uf is null))
  );

-- O v2 continua sendo a fonte da criação. Substitui a regex antiga de forma
-- cirúrgica e aborta se a definição remota não corresponder exatamente.
do $$
declare
  v_definicao text;
  v_antigo text := '!~ ''^[0-9]{1,12}/[A-Z]{2}$''';
  v_novo text := '!~ ''^[A-Z0-9]{1,12}/[A-Z]{2}$''';
begin
  v_definicao := pg_catalog.pg_get_functiondef('public.licencas_operar_v2(text,uuid,jsonb)'::regprocedure);
  execute replace(v_definicao, v_antigo, v_novo);
end;
$$;

create function public.licencas_operar_v5(p_acao text, p_ator_id uuid, p_dados jsonb)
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
  v_crm text;
  v_crm_anterior text;
begin
  if p_acao = 'receber' then
    select lower(btrim(coalesce(p.role, ''))),
      coalesce((pg_catalog.to_jsonb(p)->>'is_master')::boolean, false)
      into v_role, v_is_master
    from public.policiais p where p.id = p_ator_id;
    if not found then raise exception using errcode = '42501', message = 'Ator não autorizado.'; end if;
    if v_role = 'p1_escalante_servico_ordinario'
      or p_dados->>'modo_acesso' is distinct from 'administrativo'
      or not (v_role = 'p1' or v_role = 'master' or v_is_master) then
      raise exception using errcode = '42501', message = 'Somente P1 ou Master administrativo pode confirmar recebimento físico.';
    end if;
    v_id := nullif(p_dados->>'registro_id', '')::uuid;
    select * into v_registro from public.licencas_registros
    where id = v_id and excluido_em is null for update;
    if not found then raise exception using errcode = 'P0002', message = 'Registro não encontrado.'; end if;
    if v_registro.tipo_documental = 'LICENCA_ATESTADO'
      and v_registro.categoria = 'ATESTADO'
      and v_registro.entrega_fisica_status = 'RECEBIDA'
      and v_registro.estado = 'CONCLUIDO' then
      return pg_catalog.jsonb_build_object('id', v_id, 'entrega_fisica_status', 'RECEBIDA',
        'estado', 'CONCLUIDO', 'ja_confirmada', true, 'acompanhamento_concluido', true);
    end if;
    v_resultado := public.licencas_operar_v3(p_acao, p_ator_id, coalesce(p_dados, '{}'::jsonb));
    select * into v_registro from public.licencas_registros where id = v_id for update;
    if v_registro.tipo_documental = 'LICENCA_ATESTADO'
      and v_registro.categoria = 'ATESTADO'
      and v_registro.entrega_fisica_status = 'RECEBIDA'
      and v_registro.estado = 'EM_ACOMPANHAMENTO' then
      update public.licencas_registros
      set estado = 'CONCLUIDO', atualizado_em = clock_timestamp()
      where id = v_id;
      insert into public.licencas_eventos (registro_id, ator_id, tipo, dados)
      values (v_id, p_ator_id, 'ESTADO_ALTERADO', pg_catalog.jsonb_build_object(
        'acao', 'CONCLUSAO_AUTOMATICA_RECEBIMENTO_FISICO',
        'estado_anterior', 'EM_ACOMPANHAMENTO', 'estado_posterior', 'CONCLUIDO'
      ));
      return coalesce(v_resultado, '{}'::jsonb) || pg_catalog.jsonb_build_object(
        'estado', 'CONCLUIDO', 'acompanhamento_concluido', true);
    end if;
    return v_resultado;
  end if;

  if p_acao = 'editar_registro' and coalesce(p_dados, '{}'::jsonb) ? 'crm_uf' then
    select lower(btrim(coalesce(p.role, ''))),
      coalesce((pg_catalog.to_jsonb(p)->>'is_master')::boolean, false)
      into v_role, v_is_master
    from public.policiais p where p.id = p_ator_id;
    if not found then raise exception using errcode = '42501', message = 'Ator não autorizado.'; end if;
    if v_role = 'p1_escalante_servico_ordinario'
      or p_dados->>'modo_acesso' is distinct from 'administrativo'
      or not (v_role = 'p1' or v_role = 'master' or v_is_master) then
      raise exception using errcode = '42501', message = 'Somente P1 ou Master administrativo pode editar o registro.';
    end if;
    v_id := nullif(p_dados->>'registro_id', '')::uuid;
    v_crm := upper(replace(btrim(coalesce(p_dados->>'crm_uf', '')), ' ', ''));
    if v_crm !~ '^[A-Z0-9]{1,12}/[A-Z]{2}$' then
      raise exception using errcode = '22023', message = 'Informe CRM/UF em formato válido.';
    end if;
    select * into v_registro from public.licencas_registros
    where id = v_id and excluido_em is null for update;
    if not found then raise exception using errcode = 'P0002', message = 'Registro não encontrado.'; end if;
    if v_registro.tipo_documental <> 'LICENCA_ATESTADO' or v_registro.estado <> 'EM_ACOMPANHAMENTO' then
      raise exception using errcode = '55000', message = 'Somente atestados ou licenças em acompanhamento podem ser corrigidos.';
    end if;
    select crm_uf into v_crm_anterior from public.licencas_dados_restritos
    where registro_id = v_id for update;
    if not found then raise exception using errcode = '55000', message = 'Dados médicos do registro indisponíveis.'; end if;
    begin
      v_resultado := public.licencas_operar_v4('editar_registro', p_ator_id,
        (p_dados - 'crm_uf') || pg_catalog.jsonb_build_object('modo_acesso', 'administrativo'));
    exception when sqlstate '22023' then
      if sqlerrm <> 'Nenhuma informação foi alterada.' then raise; end if;
      v_resultado := pg_catalog.jsonb_build_object('id', v_id, 'campos_alterados', '[]'::jsonb);
    end;
    if v_crm_anterior is distinct from v_crm then
      update public.licencas_dados_restritos
      set crm_uf = v_crm, atualizado_por = p_ator_id, atualizado_em = clock_timestamp()
      where registro_id = v_id;
      insert into public.licencas_eventos (registro_id, ator_id, tipo, dados)
      values (v_id, p_ator_id, 'ESTADO_ALTERADO', pg_catalog.jsonb_build_object(
        'acao', 'REGISTRO_EDITADO',
        'campos_alterados', pg_catalog.jsonb_build_object('crm_uf', pg_catalog.jsonb_build_object('alterado', true))
      ));
    end if;
    return v_resultado || pg_catalog.jsonb_build_object('crm_atualizado', v_crm_anterior is distinct from v_crm);
  end if;

  if p_acao in ('editar_registro', 'anexo_reservar', 'laudo_reservar') then
    return public.licencas_operar_v4(p_acao, p_ator_id, coalesce(p_dados, '{}'::jsonb));
  end if;
  return public.licencas_operar_v3(p_acao, p_ator_id, coalesce(p_dados, '{}'::jsonb));
end;
$$;

revoke all on function public.licencas_operar_v5(text, uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.licencas_operar_v5(text, uuid, jsonb) to service_role;

commit;
