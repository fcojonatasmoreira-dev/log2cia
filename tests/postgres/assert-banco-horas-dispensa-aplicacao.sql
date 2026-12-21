\set ON_ERROR_STOP on

do $$
declare v_status text; v_actor uuid; v_ocorrido timestamptz; v_authorizer uuid; v_decisao timestamptz; v_parecer text;
begin
  if (select aplicacao_escala_status from public.banco_horas_solicitacoes where id='20000000-0000-4000-8000-000000000001') <> 'PENDENTE_NA_ESCALA' then
    raise exception 'Dispensa deferida preexistente não foi inicializada como pendente.';
  end if;
  if (select aplicacao_escala_status from public.banco_horas_solicitacoes where id='20000000-0000-4000-8000-000000000002') is not null
    or (select aplicacao_escala_status from public.banco_horas_solicitacoes where id='20000000-0000-4000-8000-000000000003') is not null then
    raise exception 'Estado de aplicação foi atribuído a solicitação não elegível.';
  end if;
  insert into public.banco_horas_solicitacoes (id,policial_id,tipo,status,data_servico)
  values ('20000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000002','dispensa','deferida','2026-12-26');
  if (select aplicacao_escala_status from public.banco_horas_solicitacoes where id='20000000-0000-4000-8000-000000000005') <> 'PENDENTE_NA_ESCALA' then
    raise exception 'Nova dispensa deferida não recebeu estado pendente.';
  end if;
  update public.banco_horas_solicitacoes set status='deferida' where id='20000000-0000-4000-8000-000000000002';
  if (select aplicacao_escala_status from public.banco_horas_solicitacoes where id='20000000-0000-4000-8000-000000000002') <> 'PENDENTE_NA_ESCALA' then
    raise exception 'Transição para deferida não recebeu estado pendente.';
  end if;
  if not pg_catalog.has_table_privilege('service_role','public.banco_horas_solicitacoes','SELECT')
    or not pg_catalog.has_table_privilege('service_role','public.banco_horas_solicitacoes','UPDATE')
    or pg_catalog.has_table_privilege('anon','public.banco_horas_solicitacoes','UPDATE')
    or pg_catalog.has_table_privilege('authenticated','public.banco_horas_solicitacoes','UPDATE')
    or not (select rolbypassrls from pg_catalog.pg_roles where rolname='service_role')
    or not (select relrowsecurity from pg_catalog.pg_class where oid='public.banco_horas_solicitacoes'::regclass) then
    raise exception 'ACL ou RLS não preservados.';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid='public.banco_horas_solicitacoes'::regclass
      and conname='banco_horas_solicitacoes_aplicacao_escala_por_fkey' and confdeltype='r'
  ) then raise exception 'FK do escalante não bloqueia remoção da identidade.'; end if;
end;
$$;

begin;
set role service_role;
update public.banco_horas_solicitacoes
set aplicacao_escala_status='APLICADA_NA_ESCALA', aplicacao_escala_por='10000000-0000-4000-8000-000000000002', aplicacao_escala_em='2026-12-21 15:00:00+00'
where id='20000000-0000-4000-8000-000000000001' and tipo='dispensa' and status='deferida' and aplicacao_escala_status='PENDENTE_NA_ESCALA';
rollback;
reset role;

do $$ begin
  if (select aplicacao_escala_status from public.banco_horas_solicitacoes where id='20000000-0000-4000-8000-000000000001') <> 'PENDENTE_NA_ESCALA' then
    raise exception 'Rollback deixou confirmação de aplicação persistida.';
  end if;
end $$;
