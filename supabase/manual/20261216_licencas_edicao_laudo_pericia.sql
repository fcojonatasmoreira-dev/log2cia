-- Licenças e Atestados: correção administrativa auditada e laudos de perícia.
-- Preparado para revisão; NÃO executar sem preflight e autorização próprios.
-- Preserva RPCs v2/v3, histórico append-only e bucket privado existente.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $$
begin
  if current_setting('server_version_num')::integer < 130000
    or to_regclass('public.licencas_registros') is null
    or to_regclass('public.licencas_dados_restritos') is null
    or to_regclass('public.licencas_anexos') is null
    or to_regclass('public.licencas_periodos') is null
    or to_regclass('public.licencas_pericias') is null
    or to_regclass('public.licencas_eventos') is null
    or to_regclass('public.policiais') is null
    or to_regprocedure('public.licencas_operar_v3(text,uuid,jsonb)') is null
    or to_regprocedure('public.licencas_operar_v4(text,uuid,jsonb)') is not null
    or to_regclass('storage.buckets') is null
    or to_regclass('storage.objects') is null then
    raise exception 'Pré-condição ausente ou colisão de versão: schema/API de Licenças ou Supabase Storage incompatível';
  end if;
  if exists (
    select 1
    from (values
      ('public.licencas_registros'::regclass, 'id', 'uuid'),
      ('public.licencas_registros'::regclass, 'policial_id', 'uuid'),
      ('public.licencas_registros'::regclass, 'tipo_documental', 'text'),
      ('public.licencas_registros'::regclass, 'data_emissao', 'date'),
      ('public.licencas_registros'::regclass, 'data_inicio', 'date'),
      ('public.licencas_registros'::regclass, 'dias_prescritos', 'integer'),
      ('public.licencas_registros'::regclass, 'data_fim', 'date'),
      ('public.licencas_registros'::regclass, 'retorno_previsto', 'date'),
      ('public.licencas_registros'::regclass, 'categoria', 'text'),
      ('public.licencas_registros'::regclass, 'data_comparecimento', 'date'),
      ('public.licencas_registros'::regclass, 'horario_chegada', 'time without time zone'),
      ('public.licencas_registros'::regclass, 'horario_saida', 'time without time zone'),
      ('public.licencas_registros'::regclass, 'estado', 'text'),
      ('public.licencas_registros'::regclass, 'excluido_em', 'timestamp with time zone'),
      ('public.licencas_registros'::regclass, 'atualizado_em', 'timestamp with time zone'),
      ('public.licencas_dados_restritos'::regclass, 'registro_id', 'uuid'),
      ('public.licencas_dados_restritos'::regclass, 'cid', 'text'),
      ('public.licencas_dados_restritos'::regclass, 'medico_nome', 'text'),
      ('public.licencas_dados_restritos'::regclass, 'crm_uf', 'text'),
      ('public.licencas_dados_restritos'::regclass, 'estabelecimento', 'text'),
      ('public.licencas_dados_restritos'::regclass, 'profissional', 'text'),
      ('public.licencas_dados_restritos'::regclass, 'registro_profissional', 'text'),
      ('public.licencas_dados_restritos'::regclass, 'observacao_administrativa', 'text'),
      ('public.licencas_dados_restritos'::regclass, 'atualizado_por', 'uuid'),
      ('public.licencas_dados_restritos'::regclass, 'atualizado_em', 'timestamp with time zone'),
      ('public.licencas_periodos'::regclass, 'registro_id', 'uuid'),
      ('public.licencas_periodos'::regclass, 'id', 'uuid'),
      ('public.licencas_periodos'::regclass, 'data_inicio', 'date'),
      ('public.licencas_periodos'::regclass, 'data_fim', 'date'),
      ('public.licencas_periodos'::regclass, 'retorno_previsto', 'date'),
      ('public.licencas_periodos'::regclass, 'origem', 'text'),
      ('public.licencas_periodos'::regclass, 'criado_por', 'uuid'),
      ('public.licencas_periodos'::regclass, 'criado_em', 'timestamp with time zone'),
      ('public.licencas_pericias'::regclass, 'id', 'uuid'),
      ('public.licencas_pericias'::regclass, 'registro_id', 'uuid'),
      ('public.licencas_pericias'::regclass, 'data_hora', 'timestamp with time zone'),
      ('public.licencas_pericias'::regclass, 'local', 'text'),
      ('public.licencas_pericias'::regclass, 'estado', 'text'),
      ('public.licencas_pericias'::regclass, 'criado_por', 'uuid'),
      ('public.licencas_pericias'::regclass, 'criado_em', 'timestamp with time zone'),
      ('public.licencas_anexos'::regclass, 'id', 'uuid'),
      ('public.licencas_anexos'::regclass, 'registro_id', 'uuid'),
      ('public.licencas_anexos'::regclass, 'objeto_path', 'text'),
      ('public.licencas_anexos'::regclass, 'nome_original', 'text'),
      ('public.licencas_anexos'::regclass, 'mime_type', 'text'),
      ('public.licencas_anexos'::regclass, 'tamanho_bytes', 'integer'),
      ('public.licencas_anexos'::regclass, 'estado', 'text'),
      ('public.licencas_anexos'::regclass, 'criado_por', 'uuid'),
      ('public.licencas_anexos'::regclass, 'criado_em', 'timestamp with time zone'),
      ('public.licencas_anexos'::regclass, 'sha256', 'text'),
      ('public.licencas_anexos'::regclass, 'validado_em', 'timestamp with time zone'),
      ('public.licencas_eventos'::regclass, 'registro_id', 'uuid'),
      ('public.licencas_eventos'::regclass, 'ator_id', 'uuid'),
      ('public.licencas_eventos'::regclass, 'tipo', 'text'),
      ('public.licencas_eventos'::regclass, 'pericia_id', 'uuid'),
      ('public.licencas_eventos'::regclass, 'anexo_id', 'uuid'),
      ('public.licencas_eventos'::regclass, 'dados', 'jsonb'),
      ('public.licencas_eventos'::regclass, 'criado_em', 'timestamp with time zone')
    ) as esperado(relacao, coluna, tipo)
    where not exists (
      select 1 from pg_catalog.pg_attribute a
      where a.attrelid = esperado.relacao and a.attname = esperado.coluna
        and a.attnum > 0 and not a.attisdropped
        and pg_catalog.format_type(a.atttypid, a.atttypmod) = esperado.tipo
    )
  ) then
    raise exception 'Pré-condição incompatível: colunas/tipos de Licenças diferem do contrato M6/M7';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_attribute a
    where a.attrelid = 'public.policiais'::regclass and a.attname = 'id'
      and a.atttypid = 'pg_catalog.uuid'::regtype and a.attnum > 0 and not a.attisdropped
  ) or not exists (
    select 1 from pg_catalog.pg_attribute a
    where a.attrelid = 'public.policiais'::regclass and a.attname = 'role'
      and a.atttypid in ('pg_catalog.text'::regtype, 'pg_catalog.varchar'::regtype)
      and a.attnum > 0 and not a.attisdropped
  ) then
    raise exception 'Pré-condição incompatível: public.policiais.id/role';
  end if;
  if exists (
    select 1 from pg_catalog.pg_attribute a
    where a.attrelid = 'public.policiais'::regclass and a.attname = 'is_master'
      and a.attnum > 0 and not a.attisdropped and a.atttypid <> 'pg_catalog.bool'::regtype
  ) then
    raise exception 'Pré-condição incompatível: public.policiais.is_master deve ser boolean quando presente';
  end if;
  if exists (
    select 1 from pg_catalog.pg_attribute
    where attrelid = 'public.licencas_anexos'::regclass
      and attname in ('tipo_anexo', 'pericia_id') and attnum > 0 and not attisdropped
  ) then
    raise exception 'Colisão: colunas tipo_anexo/pericia_id já existem; revisar manualmente';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_class
    where oid = 'public.licencas_anexos'::regclass and relrowsecurity
  ) or not exists (
    select 1 from pg_catalog.pg_class
    where oid = 'storage.objects'::regclass and relrowsecurity
  ) then
    raise exception 'Pré-condição insegura: RLS deve permanecer habilitado';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_roles where rolname = 'service_role' and rolbypassrls
  ) then
    raise exception 'Pré-condição ausente: service_role deve existir para o gateway';
  end if;
  if has_function_privilege('anon', 'public.licencas_operar_v3(text,uuid,jsonb)', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.licencas_operar_v3(text,uuid,jsonb)', 'EXECUTE')
    or not has_function_privilege('service_role', 'public.licencas_operar_v3(text,uuid,jsonb)', 'EXECUTE') then
    raise exception 'Pré-condição incompatível: ACL da RPC v3';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.licencas_registros'::regclass
      and conname = 'licencas_registros_tipo_dados_check'
  ) or not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.licencas_eventos'::regclass
      and contype = 'c' and pg_catalog.pg_get_constraintdef(oid) like '%ESTADO_ALTERADO%'
  ) then
    raise exception 'Pré-condição incompatível: constraints de Licenças não correspondem ao contrato M6/M7';
  end if;
  if not exists (
    select 1 from storage.buckets
    where id = 'licencas-medicas' and public = false
      and file_size_limit = 5242880
      and allowed_mime_types @> array['application/pdf','image/jpeg','image/png']::text[]
  ) then
    raise exception 'Pré-condição ausente: bucket médico privado com limite e MIME types aprovados';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'licencas_medicas_sem_acesso_direto'
      and permissive = 'RESTRICTIVE' and cmd = 'ALL'
      and roles @> array['anon', 'authenticated']::name[]
      and btrim(qual) in (
        '(bucket_id <> ''licencas-medicas''::text)',
        'bucket_id <> ''licencas-medicas''::text'
      )
      and btrim(with_check) in (
        '(bucket_id <> ''licencas-medicas''::text)',
        'bucket_id <> ''licencas-medicas''::text'
      )
  ) then
    raise exception 'Pré-condição insegura: policy RESTRICTIVE do bucket precisa bloquear acesso direto de anon/authenticated';
  end if;
end;
$$;

alter table public.licencas_anexos
  add column tipo_anexo text not null default 'DOCUMENTO_REGISTRO',
  add column pericia_id uuid;

alter table public.licencas_anexos
  add constraint licencas_anexos_pericia_fk
    foreign key (pericia_id) references public.licencas_pericias(id),
  add constraint licencas_anexos_tipo_pericia_check
    check (
      (tipo_anexo = 'DOCUMENTO_REGISTRO' and pericia_id is null)
      or (tipo_anexo = 'LAUDO_PERICIA' and pericia_id is not null)
    );

create index licencas_anexos_pericia_criado_idx
  on public.licencas_anexos (pericia_id, criado_em desc)
  where pericia_id is not null;

-- RPC dedicada às duas novas operações. A API continua derivando o ator da
-- sessão; só service_role pode invocá-la. As RPCs v2/v3 não são substituídas.
create function public.licencas_operar_v4(p_acao text, p_ator_id uuid, p_dados jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_role text;
  v_is_master boolean;
  v_registro public.licencas_registros%rowtype;
  v_restritos public.licencas_dados_restritos%rowtype;
  v_periodo public.licencas_periodos%rowtype;
  v_id uuid;
  v_pericia_id uuid;
  v_anexo_id uuid;
  v_tipo_anexo text;
  v_data_emissao date;
  v_data_inicio date;
  v_data_fim date;
  v_retorno date;
  v_dias integer;
  v_horario_chegada time;
  v_horario_saida time;
  v_estabelecimento text;
  v_profissional text;
  v_registro_profissional text;
  v_observacao text;
  v_antes jsonb;
  v_depois jsonb;
  v_campos jsonb;
  v_nome text;
  v_mime text;
  v_tamanho integer;
  v_objeto_path text;
  v_autorizado boolean := false;
begin
  select lower(btrim(coalesce(p.role, ''))),
    coalesce((pg_catalog.to_jsonb(p)->>'is_master')::boolean, false)
  into v_role, v_is_master
  from public.policiais p where p.id = p_ator_id;
  if not found then
    raise exception using errcode = '42501', message = 'Ator não autorizado.';
  end if;

  if p_acao = 'editar_registro' then
    if p_dados->>'modo_acesso' is distinct from 'administrativo'
      or not (v_role = 'p1' or v_role = 'master' or v_is_master) then
      raise exception using errcode = '42501', message = 'Somente P1 ou Master administrativo pode editar o registro.';
    end if;
    if (p_dados - array['registro_id','modo_acesso','data_emissao','data_inicio','data_fim',
      'retorno_previsto','data_comparecimento','horario_chegada','horario_saida',
      'estabelecimento','profissional','registro_profissional','observacao_administrativa']) <> '{}'::jsonb then
      raise exception using errcode = '22023', message = 'Campo não permitido para edição.';
    end if;
    v_id := nullif(p_dados->>'registro_id', '')::uuid;
    select * into v_registro from public.licencas_registros
    where id = v_id and excluido_em is null for update;
    if not found then raise exception using errcode = 'P0002', message = 'Registro não encontrado.'; end if;
    if v_registro.estado <> 'EM_ACOMPANHAMENTO' then
      raise exception using errcode = '55000', message = 'Somente registros em acompanhamento podem ser corrigidos.';
    end if;
    select * into v_restritos from public.licencas_dados_restritos
    where registro_id = v_id for update;
    if not found then raise exception using errcode = '55000', message = 'Dados administrativos do registro indisponíveis.'; end if;

    if v_registro.tipo_documental = 'LICENCA_ATESTADO' then
      select * into v_periodo from public.licencas_periodos
      where registro_id = v_id order by criado_em desc, id desc limit 1;
      if not found then
        v_periodo.data_inicio := v_registro.data_inicio;
        v_periodo.data_fim := v_registro.data_fim;
        v_periodo.retorno_previsto := v_registro.retorno_previsto;
      end if;
      v_data_emissao := nullif(p_dados->>'data_emissao','')::date;
      v_data_inicio := nullif(p_dados->>'data_inicio','')::date;
      v_data_fim := nullif(p_dados->>'data_fim','')::date;
      v_retorno := nullif(p_dados->>'retorno_previsto','')::date;
      if v_data_emissao is null or v_data_inicio is null or v_data_fim is null
        or v_retorno is null or v_data_fim < v_data_inicio
        or v_retorno <> v_data_fim + 1 then
        raise exception using errcode = '22023', message = 'Datas do afastamento inválidas.';
      end if;
      v_dias := v_data_fim - v_data_inicio + 1;
      if v_dias not between 1 and 365 then
        raise exception using errcode = '22023', message = 'O período deve ter de 1 a 365 dias.';
      end if;
      if (v_dias <= 3 and v_registro.categoria <> 'ATESTADO')
        or (v_dias > 3 and v_registro.categoria <> 'LTS') then
        raise exception using errcode = '22023', message = 'A correção não pode alterar a categoria do registro.';
      end if;
      v_observacao := nullif(btrim(coalesce(p_dados->>'observacao_administrativa','')), '');
      if char_length(coalesce(v_observacao,'')) > 1000
        or coalesce(v_observacao,'') ~* '(^|[^[:alnum:]_])(cid([[:space:]-]?10)?|diagn[oó]stic[oa]s?)([^[:alnum:]_]|$)' then
        raise exception using errcode = '22023', message = 'A observação deve ser administrativa, sem CID ou diagnóstico, e ter até 1.000 caracteres.';
      end if;
      v_antes := pg_catalog.jsonb_build_object(
        'data_emissao', v_registro.data_emissao, 'data_inicio', v_periodo.data_inicio,
        'data_fim', v_periodo.data_fim, 'retorno_previsto', v_periodo.retorno_previsto,
        'observacao_administrativa', v_restritos.observacao_administrativa
      );
      v_depois := pg_catalog.jsonb_build_object(
        'data_emissao', v_data_emissao, 'data_inicio', v_data_inicio,
        'data_fim', v_data_fim, 'retorno_previsto', v_retorno,
        'observacao_administrativa', v_observacao
      );
      update public.licencas_registros
      set data_emissao = v_data_emissao, data_inicio = v_data_inicio,
          dias_prescritos = v_dias, atualizado_em = clock_timestamp()
      where id = v_id;
      if v_periodo.data_inicio is distinct from v_data_inicio
        or v_periodo.data_fim is distinct from v_data_fim then
        insert into public.licencas_periodos
          (registro_id, data_inicio, data_fim, origem, criado_por)
        values (v_id, v_data_inicio, v_data_fim, 'RETIFICACAO', p_ator_id);
      end if;
      update public.licencas_dados_restritos
      set observacao_administrativa = v_observacao,
          atualizado_por = p_ator_id, atualizado_em = clock_timestamp()
      where registro_id = v_id;
    elsif v_registro.tipo_documental = 'DECLARACAO_COMPARECIMENTO' then
      v_data_inicio := nullif(p_dados->>'data_comparecimento','')::date;
      v_horario_chegada := nullif(p_dados->>'horario_chegada','')::time;
      v_horario_saida := nullif(p_dados->>'horario_saida','')::time;
      v_estabelecimento := nullif(btrim(coalesce(p_dados->>'estabelecimento','')), '');
      v_profissional := nullif(btrim(coalesce(p_dados->>'profissional','')), '');
      v_registro_profissional := nullif(btrim(coalesce(p_dados->>'registro_profissional','')), '');
      v_observacao := nullif(btrim(coalesce(p_dados->>'observacao_administrativa','')), '');
      if v_data_inicio is null or (v_horario_chegada is null and v_horario_saida is null)
        or (v_horario_chegada is not null and v_horario_saida is not null and v_horario_saida <= v_horario_chegada)
        or char_length(coalesce(v_estabelecimento,'')) > 180
        or char_length(coalesce(v_profissional,'')) > 180
        or char_length(coalesce(v_registro_profissional,'')) > 24
        or char_length(coalesce(v_observacao,'')) > 1000
        or coalesce(v_observacao,'') ~* '(^|[^[:alnum:]_])(cid([[:space:]-]?10)?|diagn[oó]stic[oa]s?)([^[:alnum:]_]|$)' then
        raise exception using errcode = '22023', message = 'Dados administrativos do comparecimento inválidos.';
      end if;
      v_antes := pg_catalog.jsonb_build_object(
        'data_comparecimento', v_registro.data_comparecimento,
        'horario_chegada', v_registro.horario_chegada, 'horario_saida', v_registro.horario_saida,
        'estabelecimento', v_restritos.estabelecimento, 'profissional', v_restritos.profissional,
        'registro_profissional', v_restritos.registro_profissional,
        'observacao_administrativa', v_restritos.observacao_administrativa
      );
      v_depois := pg_catalog.jsonb_build_object(
        'data_comparecimento', v_data_inicio, 'horario_chegada', v_horario_chegada,
        'horario_saida', v_horario_saida, 'estabelecimento', v_estabelecimento,
        'profissional', v_profissional, 'registro_profissional', v_registro_profissional,
        'observacao_administrativa', v_observacao
      );
      update public.licencas_registros
      set data_comparecimento = v_data_inicio, horario_chegada = v_horario_chegada,
          horario_saida = v_horario_saida, atualizado_em = clock_timestamp()
      where id = v_id;
      update public.licencas_dados_restritos
      set estabelecimento = v_estabelecimento, profissional = v_profissional,
          registro_profissional = v_registro_profissional,
          observacao_administrativa = v_observacao,
          atualizado_por = p_ator_id, atualizado_em = clock_timestamp()
      where registro_id = v_id;
    else
      raise exception using errcode = '22023', message = 'Tipo documental não editável.';
    end if;

    select coalesce(pg_catalog.jsonb_object_agg(k, pg_catalog.jsonb_build_object(
      'antes', v_antes->k, 'depois', v_depois->k
    )), '{}'::jsonb) into v_campos
    from pg_catalog.jsonb_object_keys(v_antes) as keys(k)
    where v_antes->k is distinct from v_depois->k;
    if v_campos = '{}'::jsonb then
      raise exception using errcode = '22023', message = 'Nenhuma informação foi alterada.';
    end if;
    insert into public.licencas_eventos (registro_id, ator_id, tipo, dados)
    values (v_id, p_ator_id, 'ESTADO_ALTERADO', pg_catalog.jsonb_build_object(
      'acao', 'REGISTRO_EDITADO', 'campos_alterados', v_campos
    ));
    select coalesce(pg_catalog.jsonb_agg(chave order by chave), '[]'::jsonb)
      into v_depois
    from pg_catalog.jsonb_object_keys(v_campos) as campos(chave);
    return pg_catalog.jsonb_build_object('id', v_id, 'campos_alterados', v_depois);
  end if;

  if p_acao in ('anexo_reservar', 'laudo_reservar') then
    v_id := nullif(p_dados->>'registro_id', '')::uuid;
    select * into v_registro from public.licencas_registros
    where id = v_id and excluido_em is null for update;
    if not found then raise exception using errcode = 'P0002', message = 'Registro não encontrado.'; end if;
    v_autorizado := ((v_role = 'p1' or v_role = 'master' or v_is_master)
        and p_dados->>'modo_acesso' = 'administrativo')
      or (v_role in ('policial', 'p1') and p_dados->>'modo_acesso' = 'policial' and p_ator_id = v_registro.policial_id)
      or ((v_role = 'master' or v_is_master) and p_dados->>'modo_acesso' = 'policial' and p_ator_id = v_registro.policial_id);
    if not v_autorizado then raise exception using errcode = '42501', message = 'Sem permissão para anexar a este registro.'; end if;
    if v_registro.estado = 'CONCLUIDO' then
      raise exception using errcode = '55000', message = 'Reabra o acompanhamento antes de anexar documentos.';
    end if;
    v_pericia_id := nullif(p_dados->>'pericia_id','')::uuid;
    if p_acao = 'laudo_reservar' then
      if v_registro.tipo_documental <> 'LICENCA_ATESTADO' or v_registro.categoria <> 'LTS'
        or v_pericia_id is null or not exists (
          select 1 from public.licencas_pericias p
          where p.id = v_pericia_id and p.registro_id = v_id
        ) then
        raise exception using errcode = '22023', message = 'O laudo deve estar vinculado a uma perícia deste registro LTS.';
      end if;
      v_tipo_anexo := 'LAUDO_PERICIA';
    else
      if v_pericia_id is not null then raise exception using errcode = '22023', message = 'Vínculo de perícia inválido para documento do registro.'; end if;
      v_tipo_anexo := 'DOCUMENTO_REGISTRO';
      if (select count(*) from public.licencas_anexos a
          where a.registro_id = v_id and a.tipo_anexo = 'DOCUMENTO_REGISTRO') >= 3 then
        raise exception using errcode = '22023', message = 'O registro permite no máximo três documentos gerais.';
      end if;
    end if;
    v_nome := nullif(btrim(p_dados->>'nome_original'),'');
    v_mime := p_dados->>'mime_type';
    v_tamanho := nullif(p_dados->>'tamanho_bytes','')::integer;
    v_objeto_path := p_dados->>'objeto_path';
    if v_nome is null or char_length(v_nome) > 180
      or v_tamanho is null or v_tamanho not between 1 and 5242880
      or v_mime is null or v_mime not in ('application/pdf','image/jpeg','image/png')
      or v_objeto_path is null then
      raise exception using errcode = '22023', message = 'Arquivo inválido.';
    end if;
    if not (
      (v_mime = 'application/pdf' and lower(v_nome) ~ '\.pdf$')
      or (v_mime = 'image/jpeg' and lower(v_nome) ~ '\.(jpg|jpeg)$')
      or (v_mime = 'image/png' and lower(v_nome) ~ '\.png$')
    ) then
      raise exception using errcode = '22023', message = 'Extensão incompatível com o formato informado.';
    end if;
    if v_tipo_anexo = 'LAUDO_PERICIA'
      and v_objeto_path not like v_registro.policial_id::text || '/' || v_id::text || '/pericias/' || v_pericia_id::text || '/%' then
      raise exception using errcode = '22023', message = 'Localização de armazenamento inválida.';
    elsif v_tipo_anexo = 'DOCUMENTO_REGISTRO'
      and v_objeto_path not like v_registro.policial_id::text || '/' || v_id::text || '/%' then
      raise exception using errcode = '22023', message = 'Localização de armazenamento inválida.';
    end if;
    insert into public.licencas_anexos
      (registro_id, objeto_path, nome_original, mime_type, tamanho_bytes, criado_por, tipo_anexo, pericia_id)
    values (v_id, v_objeto_path, v_nome, v_mime, v_tamanho, p_ator_id, v_tipo_anexo, v_pericia_id)
    returning id into v_anexo_id;
    insert into public.licencas_eventos (registro_id, ator_id, tipo, pericia_id, anexo_id, dados)
    values (v_id, p_ator_id, 'ANEXO_RESERVADO', v_pericia_id, v_anexo_id,
      pg_catalog.jsonb_build_object('tipo_anexo', v_tipo_anexo));
    return pg_catalog.jsonb_build_object('anexo_id', v_anexo_id, 'tipo_anexo', v_tipo_anexo);
  end if;

  raise exception using errcode = '22023', message = 'Operação inválida.';
end;
$$;

revoke all on function public.licencas_operar_v4(text, uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.licencas_operar_v4(text, uuid, jsonb) to service_role;

commit;
