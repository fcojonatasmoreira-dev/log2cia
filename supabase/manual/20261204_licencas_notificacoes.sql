-- Integra eventos administrativos de Licenças à central existente.
-- Requer a central de notificações, suas extensões Banco de Horas/Controle
-- de Escala e a RPC de perícias com ações versionadas já instalada.
-- As notificações são gravadas pelo trigger na mesma transação do evento;
-- se a notificação falhar, a operação de origem também não será confirmada.
-- Aplicação manual somente após revisão de schema e destinatários.
begin;

do $$
declare
  v_funcao oid := to_regprocedure('public.licencas_operar_v1(text,uuid,jsonb)')::oid;
  v_definicao text;
begin
  if to_regclass('public.notificacoes_internas') is null
     or to_regclass('public.licencas_registros') is null
     or to_regclass('public.licencas_eventos') is null
     or to_regclass('public.policiais') is null then
    raise exception 'Pré-condições ausentes: central de notificações, Licenças ou policiais.';
  end if;
  if v_funcao is null then
    raise exception 'Pré-condição ausente: public.licencas_operar_v1(text,uuid,jsonb).';
  end if;
  v_definicao := pg_catalog.lower(pg_catalog.pg_get_functiondef(v_funcao));
  if pg_catalog.strpos(v_definicao, 'pericia_agendar_v2') = 0
     or pg_catalog.strpos(v_definicao, 'pericia_evento_v2') = 0 then
    raise exception 'RPC instalada sem ações versionadas de perícia; aplique e valide a atualização de perícias antes desta integração.';
  end if;
  if not exists (select 1 from pg_catalog.pg_proc p where p.oid = v_funcao and p.prosecdef
    and p.proconfig @> array['search_path=pg_catalog, pg_temp']::text[])
     or not exists (select 1 from pg_catalog.pg_roles where rolname in ('anon', 'authenticated', 'service_role'))
     or pg_catalog.has_function_privilege('anon', v_funcao, 'EXECUTE')
     or pg_catalog.has_function_privilege('authenticated', v_funcao, 'EXECUTE')
     or not pg_catalog.has_function_privilege('service_role', v_funcao, 'EXECUTE') then
    raise exception 'RPC incompatível: exige SECURITY DEFINER, search_path fixo e EXECUTE somente para service_role entre os perfis da aplicação.';
  end if;
  if not exists (select 1 from pg_catalog.pg_attribute where attrelid='public.notificacoes_internas'::regclass and attname='evento_chave' and not attisdropped)
     or to_regclass('public.notificacoes_internas_evento_uidx') is null then
    raise exception 'Pré-condição incompatível: chave e unicidade de evento da central não encontradas.';
  end if;
  if not exists (select 1 from pg_catalog.pg_attribute where attrelid='public.policiais'::regclass and attname='unidade' and not attisdropped)
     or not exists (select 1 from pg_catalog.pg_attribute where attrelid='public.policiais'::regclass and attname='role' and not attisdropped) then
    raise exception 'Pré-condição ausente: public.policiais.unidade/role para limitar avisos aos destinatários previstos.';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_attribute a
    where a.attrelid='public.licencas_eventos'::regclass and a.attname='id' and not a.attisdropped and a.atttypid='bigint'::regtype::oid
  ) or not exists (
    select 1 from pg_catalog.pg_attribute a
    where a.attrelid='public.licencas_eventos'::regclass and a.attname='registro_id' and not a.attisdropped and a.atttypid='uuid'::regtype::oid
  ) or not exists (
    select 1 from pg_catalog.pg_attribute a
    where a.attrelid='public.licencas_eventos'::regclass and a.attname='tipo' and not a.attisdropped and a.atttypid in ('text'::regtype::oid, 'varchar'::regtype::oid)
  ) or not exists (
    select 1 from pg_catalog.pg_attribute a
    where a.attrelid='public.licencas_eventos'::regclass and a.attname='dados' and not a.attisdropped and a.atttypid='jsonb'::regtype::oid
  ) or not exists (
    select 1 from pg_catalog.pg_attribute a
    where a.attrelid='public.licencas_registros'::regclass and a.attname='id' and not a.attisdropped and a.atttypid='uuid'::regtype::oid
  ) or not exists (
    select 1 from pg_catalog.pg_attribute a
    where a.attrelid='public.licencas_registros'::regclass and a.attname='policial_id' and not a.attisdropped and a.atttypid='uuid'::regtype::oid
  ) or not exists (
    select 1 from pg_catalog.pg_attribute a
    where a.attrelid='public.policiais'::regclass and a.attname='id' and not a.attisdropped and a.atttypid='uuid'::regtype::oid
  ) then
    raise exception 'Schema incompatível: IDs, tipo do evento e dados não correspondem ao schema esperado de Licenças.';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_index i
    where i.indexrelid = 'public.notificacoes_internas_evento_uidx'::regclass
      and i.indrelid = 'public.notificacoes_internas'::regclass
      and i.indisunique and i.indisvalid and i.indisready and i.indnkeyatts = 2
      and (select pg_catalog.array_agg(a.attname::name order by k.ord)
        from pg_catalog.unnest(i.indkey::smallint[]) with ordinality k(attnum, ord)
        join pg_catalog.pg_attribute a on a.attrelid=i.indrelid and a.attnum=k.attnum
        where k.ord <= i.indnkeyatts) = array['destinatario_id','evento_chave']::name[]
      and pg_catalog.pg_get_expr(i.indpred, i.indrelid) ilike '%evento_chave IS NOT NULL%'
  ) then raise exception 'Índice de idempotência incompatível: notificacoes_internas_evento_uidx precisa ser único por destinatário e evento não nulo.'; end if;
  if not exists (select 1 from pg_catalog.pg_class c where c.oid='public.notificacoes_internas'::regclass and c.relrowsecurity)
     or not pg_catalog.has_table_privilege('service_role', 'public.notificacoes_internas', 'SELECT') then
    raise exception 'RLS/grants incompatíveis: central deve manter RLS e SELECT para service_role; INSERT é feito somente pelo dono SECURITY DEFINER do trigger.';
  end if;
  if not exists (select 1 from pg_catalog.pg_class c join pg_catalog.pg_roles r on r.rolname=current_user
    where c.oid='public.notificacoes_internas'::regclass and (c.relowner=r.oid or r.rolsuper or r.rolbypassrls)) then
    raise exception 'O dono da função SECURITY DEFINER precisa ser dono da central ou possuir BYPASSRLS para inserir sem ampliar as policies.';
  end if;
  if exists (select 1 from pg_catalog.pg_class c join pg_catalog.pg_roles r on r.rolname=current_user
    where c.oid='public.notificacoes_internas'::regclass and c.relforcerowsecurity and not (r.rolsuper or r.rolbypassrls)) then
    raise exception 'RLS forçada pode bloquear INSERT pelo dono SECURITY DEFINER; revisar a política existente antes da aplicação.';
  end if;
  if exists (select 1 from pg_catalog.pg_attribute where attrelid='public.notificacoes_internas'::regclass and attname in ('licenca_registro_id','licenca_evento_id') and not attisdropped)
     or to_regprocedure('public.licencas_notificacoes_evento_v1()') is not null
     or to_regclass('public.notificacoes_internas_licenca_evento_idx') is not null
     or exists (select 1 from pg_catalog.pg_trigger where tgrelid='public.licencas_eventos'::regclass and tgname='licencas_notificacoes_evento_v1' and not tgisinternal) then
    raise exception 'Colisão: integração de notificações de Licenças já existe; revisar manualmente.';
  end if;
  if exists (select 1 from pg_catalog.pg_constraint where conrelid='public.notificacoes_internas'::regclass and conname in ('notificacoes_internas_referencia_licenca_consistente_check','notificacoes_internas_referencia_tipo_check')) then
    raise exception 'Colisão: constraint de referência de Licenças já existe; revisar manualmente.';
  end if;
  if not exists (select 1 from pg_catalog.pg_constraint where conrelid='public.notificacoes_internas'::regclass and conname='notificacoes_internas_referencia_exclusiva_check' and contype='c')
     or not exists (select 1 from pg_catalog.pg_constraint where conrelid='public.notificacoes_internas'::regclass and conname='notificacoes_internas_tipo_check' and contype='c') then
    raise exception 'Pré-condição incompatível: constraints de referência/tipo da central não encontradas.';
  end if;
  if exists (
    select 1 from public.notificacoes_internas
    where tipo not in (
      'PERMUTA_RECEBIDA','PERMUTA_AGUARDANDO_ANALISE','PERMUTA_DEFERIDA','PERMUTA_INDEFERIDA','PERMUTA_CANCELADA',
      'BANCO_HORAS_NOVA','BANCO_HORAS_DEFERIDA','BANCO_HORAS_INDEFERIDA',
      'PERMUTA_ESCALA_APLICADA','PERMUTA_ESCALA_REABERTA','PERMUTA_ESCALA_REVISAO_CONCLUIDA'
    )
  ) then raise exception 'Revisão necessária: notificações existentes possuem tipos fora da lista conhecida.'; end if;
end;
$$;

alter table public.notificacoes_internas
  add column licenca_registro_id uuid references public.licencas_registros(id) on delete restrict,
  add column licenca_evento_id bigint references public.licencas_eventos(id) on delete restrict;

alter table public.notificacoes_internas
  drop constraint notificacoes_internas_referencia_exclusiva_check,
  add constraint notificacoes_internas_referencia_exclusiva_check
    check (pg_catalog.num_nonnulls(permuta_id, banco_horas_solicitacao_id, licenca_registro_id) = 1),
  add constraint notificacoes_internas_referencia_licenca_consistente_check
    check ((licenca_registro_id is null) = (licenca_evento_id is null)),
  add constraint notificacoes_internas_referencia_tipo_check
    check ((licenca_registro_id is not null) = (pg_catalog.left(tipo, 8) = 'LICENCA_'));

alter table public.notificacoes_internas
  drop constraint notificacoes_internas_tipo_check,
  add constraint notificacoes_internas_tipo_check check (tipo in (
    'PERMUTA_RECEBIDA','PERMUTA_AGUARDANDO_ANALISE','PERMUTA_DEFERIDA','PERMUTA_INDEFERIDA','PERMUTA_CANCELADA',
    'BANCO_HORAS_NOVA','BANCO_HORAS_DEFERIDA','BANCO_HORAS_INDEFERIDA',
    'PERMUTA_ESCALA_APLICADA','PERMUTA_ESCALA_REABERTA','PERMUTA_ESCALA_REVISAO_CONCLUIDA',
    'LICENCA_REGISTRO_CRIADO','LICENCA_ENTREGA_FISICA_PENDENTE','LICENCA_ENTREGA_FISICA_RECEBIDA',
    'LICENCA_LTS_AGUARDANDO_PERICIA','LICENCA_PERICIA_AGENDADA','LICENCA_PERICIA_REAGENDADA',
    'LICENCA_PERICIA_FALTA','LICENCA_PERICIA_CANCELADA','LICENCA_PERICIA_COMPLEMENTAR'
  ));

create index notificacoes_internas_licenca_evento_idx
  on public.notificacoes_internas (licenca_evento_id)
  where licenca_evento_id is not null;

create function public.licencas_notificacoes_evento_v1()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_titular uuid;
  v_unidade text;
  v_categoria text;
  v_status_entrega text;
  v_tipo text;
  v_destinatario uuid;
  v_tipo_admin text;
begin
  select r.policial_id, p.unidade::text, r.categoria, r.entrega_fisica_status
    into v_titular, v_unidade, v_categoria, v_status_entrega
  from public.licencas_registros r
  join public.policiais p on p.id = r.policial_id
  where r.id = new.registro_id;
  if not found then return new; end if;

  if new.tipo = 'REGISTRO_CRIADO' then
    v_tipo := 'LICENCA_REGISTRO_CRIADO';
    insert into public.notificacoes_internas
      (destinatario_id, licenca_registro_id, licenca_evento_id, tipo, evento_chave)
    values (v_titular, new.registro_id, new.id, v_tipo, 'LICENCA:' || new.id::text || ':' || v_tipo)
    on conflict (destinatario_id, evento_chave) where evento_chave is not null do nothing;

    if v_status_entrega = 'PENDENTE' then
      v_tipo := 'LICENCA_ENTREGA_FISICA_PENDENTE';
      for v_destinatario in
        select distinct q.id from (
          select v_titular as id
          union all
          select p.id from public.policiais p
          where pg_catalog.lower(pg_catalog.btrim(coalesce(p.role, ''))) = 'p1'
            and v_unidade is not null and p.unidade::text = v_unidade
        ) q
      loop
        insert into public.notificacoes_internas
          (destinatario_id, licenca_registro_id, licenca_evento_id, tipo, evento_chave)
        values (v_destinatario, new.registro_id, new.id, v_tipo, 'LICENCA:' || new.id::text || ':' || v_tipo)
        on conflict (destinatario_id, evento_chave) where evento_chave is not null do nothing;
      end loop;
    end if;
    if v_categoria = 'LTS' then
      v_tipo := 'LICENCA_LTS_AGUARDANDO_PERICIA';
      for v_destinatario in
        select distinct q.id from (
          select p.id from public.policiais p
          where pg_catalog.lower(pg_catalog.btrim(coalesce(p.role, ''))) = 'p1'
            and v_unidade is not null and p.unidade::text = v_unidade
          union all
          select p.id from public.policiais p
          where pg_catalog.lower(pg_catalog.btrim(coalesce(p.role, ''))) <> 'p1_escalante_servico_ordinario'
            and (pg_catalog.lower(pg_catalog.btrim(coalesce(p.role, ''))) = 'oficial'
              or pg_catalog.lower(pg_catalog.btrim(coalesce(p.role, ''))) = 'master'
              or pg_catalog.to_jsonb(p)->>'is_master' = 'true')
        ) q
      loop
        insert into public.notificacoes_internas
          (destinatario_id, licenca_registro_id, licenca_evento_id, tipo, evento_chave)
        values (v_destinatario, new.registro_id, new.id, v_tipo, 'LICENCA:' || new.id::text || ':' || v_tipo)
        on conflict (destinatario_id, evento_chave) where evento_chave is not null do nothing;
      end loop;
    end if;
    return new;
  end if;

  if new.tipo = 'ENTREGA_FISICA_RECEBIDA' and v_status_entrega is distinct from 'RECEBIDA' then
    raise exception 'Evento de recebimento físico incompatível com o estado do registro.';
  end if;

  if new.tipo in ('PERICIA_AGENDADA','PERICIA_REAGENDADA','PERICIA_FALTA','PERICIA_CANCELADA') then
    if v_categoria is distinct from 'LTS' then
      raise exception 'Evento de perícia incompatível com a categoria do registro.';
    end if;
    if not exists (
      select 1 from public.licencas_pericias p
      where p.id = new.pericia_id and p.registro_id = new.registro_id
        and ((new.tipo in ('PERICIA_AGENDADA','PERICIA_REAGENDADA') and p.estado = 'AGENDADA')
          or (new.tipo = 'PERICIA_FALTA' and p.estado = 'FALTA')
          or (new.tipo = 'PERICIA_CANCELADA' and p.estado = 'CANCELADA'))
    ) then raise exception 'Evento de perícia sem registro correspondente no estado esperado.'; end if;
  end if;

  if new.tipo = 'ENTREGA_FISICA_RECEBIDA' then
    v_tipo := 'LICENCA_ENTREGA_FISICA_RECEBIDA';
  elsif new.tipo = 'PERICIA_AGENDADA' and new.dados->>'relacao' = 'COMPLEMENTAR' then
    v_tipo := 'LICENCA_PERICIA_COMPLEMENTAR';
  elsif new.tipo = 'PERICIA_AGENDADA' then
    v_tipo := 'LICENCA_PERICIA_AGENDADA';
  elsif new.tipo = 'PERICIA_REAGENDADA' then
    v_tipo := 'LICENCA_PERICIA_REAGENDADA';
  elsif new.tipo = 'PERICIA_FALTA' then
    v_tipo := 'LICENCA_PERICIA_FALTA';
  elsif new.tipo = 'PERICIA_CANCELADA' then
    v_tipo := 'LICENCA_PERICIA_CANCELADA';
  else
    return new;
  end if;

  for v_destinatario in
    select distinct q.id from (
      select v_titular as id
      union all
      select p.id from public.policiais p
      where pg_catalog.lower(pg_catalog.btrim(coalesce(p.role, ''))) = 'p1'
        and v_unidade is not null and p.unidade::text = v_unidade
      union all
      select p.id from public.policiais p
      where pg_catalog.lower(pg_catalog.btrim(coalesce(p.role, ''))) <> 'p1_escalante_servico_ordinario'
        and (pg_catalog.lower(pg_catalog.btrim(coalesce(p.role, ''))) = 'oficial'
          or pg_catalog.lower(pg_catalog.btrim(coalesce(p.role, ''))) = 'master'
          or pg_catalog.to_jsonb(p)->>'is_master' = 'true')
        and new.tipo in ('PERICIA_FALTA', 'PERICIA_CANCELADA')
    ) q
  loop
    insert into public.notificacoes_internas
      (destinatario_id, licenca_registro_id, licenca_evento_id, tipo, evento_chave)
    values (v_destinatario, new.registro_id, new.id, v_tipo, 'LICENCA:' || new.id::text || ':' || v_tipo)
    on conflict (destinatario_id, evento_chave) where evento_chave is not null do nothing;
  end loop;

  if new.tipo in ('PERICIA_FALTA', 'PERICIA_CANCELADA') and v_categoria = 'LTS' then
    v_tipo_admin := 'LICENCA_LTS_AGUARDANDO_PERICIA';
    for v_destinatario in
      select distinct p.id from public.policiais p
      where pg_catalog.lower(pg_catalog.btrim(coalesce(p.role, ''))) = 'p1'
        and v_unidade is not null and p.unidade::text = v_unidade
    loop
      insert into public.notificacoes_internas
        (destinatario_id, licenca_registro_id, licenca_evento_id, tipo, evento_chave)
      values (v_destinatario, new.registro_id, new.id, v_tipo_admin, 'LICENCA:' || new.id::text || ':' || v_tipo_admin)
      on conflict (destinatario_id, evento_chave) where evento_chave is not null do nothing;
    end loop;
  end if;
  return new;
end;
$$;

revoke all on function public.licencas_notificacoes_evento_v1() from public, anon, authenticated, service_role;
create trigger licencas_notificacoes_evento_v1
  after insert on public.licencas_eventos
  for each row execute function public.licencas_notificacoes_evento_v1();

commit;
