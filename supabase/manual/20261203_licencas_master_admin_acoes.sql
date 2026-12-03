-- Correção manual: habilita ações administrativas já existentes do módulo
-- Licenças para Master, preservando as ações de P1 e o escopo próprio do modo Policial.
-- A RPC recebe service_role somente da API. A API deriva p_ator_id e substitui
-- modo_acesso pelo modo da sessão assinada; nunca chamar esta função do cliente.
-- Revisar contra a função instalada antes de aplicar. Não executar automaticamente.
begin;

do $$
declare
  v_funcao regprocedure := to_regprocedure('public.licencas_operar_v1(text,uuid,jsonb)');
  v_prosecdef boolean;
  v_proconfig text[];
  v_proacl aclitem[];
  v_owner oid;
  v_service_role oid;
begin
  if v_funcao is null then
    raise exception 'Pré-condição ausente: public.licencas_operar_v1(text,uuid,jsonb)';
  end if;
  select p.prosecdef, p.proconfig, p.proacl, p.proowner into v_prosecdef, v_proconfig, v_proacl, v_owner
  from pg_catalog.pg_proc p where p.oid = v_funcao;
  if v_prosecdef is distinct from true
     or array_position(v_proconfig, 'search_path=pg_catalog, pg_temp') is null then
    raise exception 'Pré-condição incompatível: a RPC deve permanecer SECURITY DEFINER com search_path pg_catalog, pg_temp';
  end if;
  select oid into v_service_role from pg_catalog.pg_roles where rolname = 'service_role';
  if v_service_role is null then raise exception 'Pré-condição ausente: role service_role'; end if;
  if not has_function_privilege('service_role', v_funcao, 'EXECUTE') then
    raise exception 'Pré-condição incompatível: service_role precisa manter EXECUTE';
  end if;
  if not exists (
    select 1 from pg_catalog.aclexplode(coalesce(v_proacl, pg_catalog.acldefault('f', v_owner))) acl
    where acl.grantee = v_service_role and acl.privilege_type = 'EXECUTE'
  ) then
    raise exception 'Pré-condição incompatível: service_role precisa de EXECUTE direto na RPC';
  end if;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'anon')
     and has_function_privilege('anon', v_funcao, 'EXECUTE') then
    raise exception 'Pré-condição incompatível: anon não pode executar a RPC';
  end if;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'authenticated')
     and has_function_privilege('authenticated', v_funcao, 'EXECUTE') then
    raise exception 'Pré-condição incompatível: authenticated não pode executar a RPC';
  end if;
  if exists (
    select 1 from pg_catalog.aclexplode(coalesce(v_proacl, pg_catalog.acldefault('f', v_owner))) acl
    where acl.grantee = 0 and acl.privilege_type = 'EXECUTE'
  ) then
    raise exception 'Pré-condição incompatível: PUBLIC não pode executar a RPC';
  end if;
  if exists (
    select 1 from pg_catalog.aclexplode(coalesce(v_proacl, pg_catalog.acldefault('f', v_owner))) acl
    where acl.privilege_type = 'EXECUTE' and acl.grantee not in (v_owner, v_service_role)
  ) then
    raise exception 'Pré-condição incompatível: a ACL contém destinatário adicional de EXECUTE';
  end if;
end;
$$;

create or replace function public.licencas_operar_v1(p_acao text, p_ator_id uuid, p_dados jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_role text;
  v_is_master boolean;
  v_master_self_operation boolean;
  v_master_admin_operation boolean;
  v_registro public.licencas_registros%rowtype;
  v_id uuid;
  v_pericia_id uuid;
  v_anexo_id uuid;
  v_data_inicio date;
  v_data_fim date;
  v_dias integer;
  v_tipo_evento text;
  v_dados_evento jsonb;
  v_estado text;
begin
  select lower(btrim(coalesce(p.role, ''))), coalesce((to_jsonb(p)->>'is_master')::boolean, false)
    into v_role, v_is_master from public.policiais p where p.id = p_ator_id;
  if not found then raise exception using errcode = '42501', message = 'Ator não autorizado.'; end if;
  if p_acao = 'anexo_url_emitida' then
    v_anexo_id := nullif(p_dados->>'anexo_id', '')::uuid;
    v_id := nullif(p_dados->>'registro_id', '')::uuid;
    select r.* into v_registro
    from public.licencas_registros r
    join public.licencas_anexos a on a.registro_id = r.id
    where r.id = v_id and a.id = v_anexo_id and a.estado = 'VALIDADO';
    if not found then raise exception using errcode = 'P0002', message = 'Documento não encontrado.'; end if;
    if v_role = 'p1_escalante_servico_ordinario'
      or (v_role = 'policial' and p_ator_id <> v_registro.policial_id)
      or ((v_role = 'master' or v_is_master)
        and p_dados->>'modo_acesso' is distinct from 'administrativo'
        and (p_dados->>'modo_acesso' is distinct from 'policial' or p_ator_id <> v_registro.policial_id))
      or (v_role not in ('policial', 'p1', 'oficial', 'master') and not v_is_master) then
      raise exception using errcode = '42501', message = 'Sem permissão para acessar este documento.';
    end if;
    insert into public.licencas_eventos (registro_id, ator_id, tipo, anexo_id)
    values (v_id, p_ator_id, 'ANEXO_URL_EMITIDA', v_anexo_id);
    return jsonb_build_object('auditado', true);
  end if;
  v_master_self_operation := (v_role = 'master' or v_is_master)
    and p_dados->>'modo_acesso' = 'policial'
    and (
      (p_acao = 'criar'
        and p_dados->>'origem' = 'DIGITAL_POLICIAL'
        and p_dados->>'policial_id' = p_ator_id::text)
      or (p_acao in ('anexo_reservar', 'anexo_validar', 'anexo_rejeitar')
        and exists (
          select 1 from public.licencas_registros r
          where r.id::text = coalesce(p_dados->>'registro_id', '')
            and r.policial_id = p_ator_id
        ))
    );
  v_master_admin_operation := (v_role = 'master' or v_is_master)
    and v_role <> 'p1_escalante_servico_ordinario'
    and p_dados->>'modo_acesso' = 'administrativo'
    and (
      (p_acao = 'criar' and p_dados->>'origem' = 'PRESENCIAL_P1')
      or p_acao in ('receber', 'periodo', 'pericia_agendar', 'pericia_agendar_v2',
        'pericia_evento', 'pericia_evento_v2', 'anexo_reservar', 'anexo_validar', 'anexo_rejeitar')
    );
  if v_role = 'p1_escalante_servico_ordinario'
    or ((v_role = 'master' or v_is_master)
      and not coalesce(v_master_self_operation, false)
      and not coalesce(v_master_admin_operation, false)) then
    raise exception using errcode = '42501', message = 'Perfil sem acesso a esta operação médica.';
  end if;
  if p_acao = 'criar' then
    v_id := nullif(p_dados->>'policial_id', '')::uuid;
    v_data_inicio := nullif(p_dados->>'data_inicio', '')::date;
    v_dias := nullif(p_dados->>'dias_prescritos', '')::integer;
    if p_dados->>'origem' = 'DIGITAL_POLICIAL' and (
      p_dados->>'modo_acesso' is distinct from 'policial'
      or p_ator_id <> v_id
      or (v_role not in ('policial', 'p1') and not v_master_self_operation)
    ) then
      raise exception using errcode = '42501', message = 'O envio digital deve ser do próprio policial em modo Policial.';
    end if;
    if p_dados->>'origem' = 'PRESENCIAL_P1' and v_role <> 'p1' and not v_master_admin_operation then
      raise exception using errcode = '42501', message = 'Somente P1 ou Master administrativo pode registrar presencialmente.';
    end if;
    if v_dias is null or v_dias not between 1 and 365 or v_data_inicio is null then
      raise exception using errcode = '22023', message = 'Dados do afastamento inválidos.';
    end if;
    if p_dados->>'origem' not in ('DIGITAL_POLICIAL', 'PRESENCIAL_P1') then
      raise exception using errcode = '22023', message = 'Origem do registro inválida.';
    end if;
    insert into public.licencas_registros
      (policial_id, data_emissao, data_inicio, dias_prescritos, origem, criado_por,
       entrega_fisica_status, recebido_por, recebido_em)
    values (v_id, (p_dados->>'data_emissao')::date, v_data_inicio, v_dias, p_dados->>'origem', p_ator_id,
      case when p_dados->>'origem' = 'PRESENCIAL_P1' then 'RECEBIDA' else 'PENDENTE' end,
      case when p_dados->>'origem' = 'PRESENCIAL_P1' then p_ator_id else null end,
      case when p_dados->>'origem' = 'PRESENCIAL_P1' then clock_timestamp() else null end)
    returning * into v_registro;
    insert into public.licencas_dados_restritos (registro_id, cid, medico_nome, crm_uf, atualizado_por)
    values (v_registro.id, nullif(btrim(p_dados->>'cid'), ''), btrim(p_dados->>'medico_nome'), upper(replace(btrim(p_dados->>'crm_uf'), ' ', '')), p_ator_id);
    insert into public.licencas_periodos (registro_id, data_inicio, data_fim, origem, criado_por)
    values (v_registro.id, v_registro.data_inicio, v_registro.data_fim, 'INICIAL', p_ator_id);
    insert into public.licencas_eventos (registro_id, ator_id, tipo) values (v_registro.id, p_ator_id, 'REGISTRO_CRIADO');
    if v_registro.entrega_fisica_status = 'RECEBIDA' then
      insert into public.licencas_eventos (registro_id, ator_id, tipo) values (v_registro.id, p_ator_id, 'ENTREGA_FISICA_RECEBIDA');
    end if;
    return jsonb_build_object('id', v_registro.id, 'data_fim', v_registro.data_fim, 'retorno_previsto', v_registro.retorno_previsto, 'categoria', v_registro.categoria);
  end if;

  v_id := nullif(p_dados->>'registro_id', '')::uuid;
  select * into v_registro from public.licencas_registros where id = v_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'Registro não encontrado.'; end if;

  if p_acao = 'receber' then
    if v_role <> 'p1' and not v_master_admin_operation then raise exception using errcode = '42501', message = 'Somente P1 ou Master administrativo pode confirmar recebimento físico.'; end if;
    if v_registro.entrega_fisica_status <> 'PENDENTE' then raise exception using errcode = '40001', message = 'A entrega física já foi registrada.'; end if;
    update public.licencas_registros set entrega_fisica_status = 'RECEBIDA', recebido_por = p_ator_id,
      recebido_em = clock_timestamp(), atualizado_em = clock_timestamp() where id = v_id;
    insert into public.licencas_eventos (registro_id, ator_id, tipo) values (v_id, p_ator_id, 'ENTREGA_FISICA_RECEBIDA');
    return jsonb_build_object('id', v_id, 'entrega_fisica_status', 'RECEBIDA');
  elsif p_acao = 'periodo' then
    if v_role <> 'p1' and not v_master_admin_operation then raise exception using errcode = '42501', message = 'Somente P1 ou Master administrativo pode registrar períodos.'; end if;
    v_data_inicio := (p_dados->>'data_inicio')::date;
    v_data_fim := (p_dados->>'data_fim')::date;
    if v_data_fim < v_data_inicio then raise exception using errcode = '22023', message = 'Período inválido.'; end if;
    insert into public.licencas_periodos (registro_id, data_inicio, data_fim, origem, criado_por)
    values (v_id, v_data_inicio, v_data_fim, p_dados->>'origem', p_ator_id) returning id into v_pericia_id;
    insert into public.licencas_eventos (registro_id, ator_id, tipo, dados)
    values (v_id, p_ator_id, 'PERIODO_ADICIONADO', jsonb_build_object('periodo_id', v_pericia_id));
    return jsonb_build_object('periodo_id', v_pericia_id);
  elsif p_acao in ('pericia_agendar', 'pericia_agendar_v2') then
    if (v_role <> 'p1' and not v_master_admin_operation) or p_dados->>'modo_acesso' is distinct from 'administrativo' or v_registro.categoria <> 'LTS' then raise exception using errcode = '42501', message = 'Operação de perícia não autorizada.'; end if;
    if char_length(coalesce(p_dados->>'observacoes', '')) > 2000
      or coalesce(p_dados->>'observacoes', '') ~* '(^|[^[:alnum:]_])(cid([[:space:]-]?10)?|diagn[oó]stic[oa]s?)([^[:alnum:]_]|$)' then
      raise exception using errcode = '22023', message = 'As observações devem conter somente orientações administrativas e respeitar o limite de 2.000 caracteres.';
    end if;
    v_pericia_id := nullif(p_dados->>'substitui_pericia_id', '')::uuid;
    if v_pericia_id is not null then
      select estado into v_estado from public.licencas_pericias
      where id = v_pericia_id and registro_id = v_id
      for update;
      if not found or v_estado not in ('AGENDADA', 'FALTA', 'REALIZADA', 'CANCELADA', 'REAGENDADA') then
        raise exception using errcode = '40001', message = 'Agendamento anterior não encontrado para este registro.';
      end if;
      -- O lock da linha-pai (licencas_registros) serializa todas as marcações
      -- desta LTS. Uma cadeia só pode ter um filho por predecessor, mesmo se
      -- esse filho foi posteriormente cancelado; a próxima marcação deve
      -- apontar para o filho mais recente, preservando uma trilha linear.
      if exists (select 1 from public.licencas_pericias where substitui_pericia_id = v_pericia_id) then
        raise exception using errcode = '40001', message = 'Este agendamento já possui uma perícia relacionada. Atualize o histórico antes de continuar.';
      end if;
      if v_estado = 'AGENDADA' then
        update public.licencas_pericias set estado = 'REAGENDADA'
        where id = v_pericia_id and registro_id = v_id and estado = 'AGENDADA';
        if not found then raise exception using errcode = '40001', message = 'O agendamento anterior mudou de situação.'; end if;
      end if;
    elsif exists (select 1 from public.licencas_pericias where registro_id = v_id) then
      -- Evita duplicar a primeira perícia. Perícias seguintes sempre devem
      -- identificar o predecessor explicitamente.
      raise exception using errcode = '40001', message = 'Já existe histórico de perícia para esta LTS. Selecione o agendamento relacionado.';
    end if;
    v_tipo_evento := case when v_estado = 'REALIZADA' and v_pericia_id is not null
      then 'PERICIA_AGENDADA'
      when v_pericia_id is null then 'PERICIA_AGENDADA'
      else 'PERICIA_REAGENDADA' end;
    v_dados_evento := case when v_estado = 'REALIZADA' and v_pericia_id is not null
      then jsonb_build_object('relacao', 'COMPLEMENTAR') else '{}'::jsonb end;
    insert into public.licencas_pericias (registro_id, data_hora, local, observacoes, substitui_pericia_id, criado_por)
    values (v_id, (p_dados->>'data_hora')::timestamptz, btrim(p_dados->>'local'), nullif(p_dados->>'observacoes', ''), v_pericia_id, p_ator_id)
    returning id into v_pericia_id;
    insert into public.licencas_eventos (registro_id, ator_id, tipo, pericia_id, dados)
    values (v_id, p_ator_id, v_tipo_evento, v_pericia_id, v_dados_evento);
    return jsonb_build_object('pericia_id', v_pericia_id);
  elsif p_acao in ('pericia_evento', 'pericia_evento_v2') then
    if (v_role <> 'p1' and not v_master_admin_operation) or p_dados->>'modo_acesso' is distinct from 'administrativo' then raise exception using errcode = '42501', message = 'Somente P1 ou Master administrativo pode atualizar perícias.'; end if;
    v_pericia_id := (p_dados->>'pericia_id')::uuid;
    v_estado := p_dados->>'estado';
    v_tipo_evento := case v_estado when 'REALIZADA' then 'PERICIA_REALIZADA' when 'FALTA' then 'PERICIA_FALTA' when 'CANCELADA' then 'PERICIA_CANCELADA' else null end;
    if v_tipo_evento is null then raise exception using errcode = '22023', message = 'Estado de perícia inválido.'; end if;
    if char_length(coalesce(p_dados->>'motivo_informado', '')) > 500
      or char_length(coalesce(p_dados->>'observacoes_administrativas', '')) > 2000
      or coalesce(p_dados->>'motivo_informado', '') ~* '(^|[^[:alnum:]_])(cid([[:space:]-]?10)?|diagn[oó]stic[oa]s?)([^[:alnum:]_]|$)'
      or coalesce(p_dados->>'observacoes_administrativas', '') ~* '(^|[^[:alnum:]_])(cid([[:space:]-]?10)?|diagn[oó]stic[oa]s?)([^[:alnum:]_]|$)' then
      raise exception using errcode = '22023', message = 'Informações administrativas inválidas ou acima do limite permitido.';
    end if;
    update public.licencas_pericias set estado = v_estado where id = v_pericia_id and registro_id = v_id and estado = 'AGENDADA';
    if not found then raise exception using errcode = '40001', message = 'Perícia não está agendada.'; end if;
    insert into public.licencas_eventos (registro_id, ator_id, tipo, pericia_id, dados)
    values (v_id, p_ator_id, v_tipo_evento, v_pericia_id, jsonb_strip_nulls(jsonb_build_object(
      'motivo_informado', nullif(btrim(p_dados->>'motivo_informado'), ''),
      'observacoes_administrativas', nullif(btrim(p_dados->>'observacoes_administrativas'), '')
    )));
    return jsonb_build_object('pericia_id', v_pericia_id, 'estado', v_estado);
  elsif p_acao = 'anexo_reservar' then
    if v_role <> 'p1' and (v_role <> 'policial' or p_ator_id <> v_registro.policial_id) and not v_master_self_operation and not v_master_admin_operation then raise exception using errcode = '42501', message = 'Sem permissão para anexar a este registro.'; end if;
    if (select count(*) from public.licencas_anexos where registro_id = v_id) >= 3 then raise exception using errcode = '22023', message = 'O registro permite no máximo três anexos.'; end if;
    if (p_dados->>'tamanho_bytes')::integer not between 1 and 5242880
      or p_dados->>'mime_type' not in ('application/pdf', 'image/jpeg', 'image/png') then
      raise exception using errcode = '22023', message = 'Arquivo inválido.';
    end if;
    insert into public.licencas_anexos (registro_id, objeto_path, nome_original, mime_type, tamanho_bytes, criado_por)
    values (v_id, p_dados->>'objeto_path', p_dados->>'nome_original', p_dados->>'mime_type', (p_dados->>'tamanho_bytes')::integer, p_ator_id)
    returning id into v_anexo_id;
    insert into public.licencas_eventos (registro_id, ator_id, tipo, anexo_id) values (v_id, p_ator_id, 'ANEXO_RESERVADO', v_anexo_id);
    return jsonb_build_object('anexo_id', v_anexo_id);
  elsif p_acao in ('anexo_validar', 'anexo_rejeitar') then
    if v_role <> 'p1' and (v_role <> 'policial' or p_ator_id <> v_registro.policial_id) and not v_master_self_operation and not v_master_admin_operation then raise exception using errcode = '42501', message = 'Sem permissão para validar este anexo.'; end if;
    v_anexo_id := (p_dados->>'anexo_id')::uuid;
    v_estado := case when p_acao = 'anexo_validar' then 'VALIDADO' else 'REJEITADO' end;
    update public.licencas_anexos set estado = v_estado, sha256 = nullif(p_dados->>'sha256', ''), validado_em = clock_timestamp()
      where id = v_anexo_id and registro_id = v_id and estado = 'PENDENTE_VALIDACAO';
    if not found then raise exception using errcode = '40001', message = 'Anexo pendente não encontrado.'; end if;
    insert into public.licencas_eventos (registro_id, ator_id, tipo, anexo_id) values (v_id, p_ator_id, case when v_estado = 'VALIDADO' then 'ANEXO_VALIDADO' else 'ANEXO_REJEITADO' end, v_anexo_id);
    return jsonb_build_object('anexo_id', v_anexo_id, 'estado', v_estado);
  end if;
  raise exception using errcode = '22023', message = 'Operação inválida.';
end;
$$;

commit;
