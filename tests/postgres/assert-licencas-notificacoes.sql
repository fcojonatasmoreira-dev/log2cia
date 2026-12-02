\set ON_ERROR_STOP on
do $$
declare v_count integer;
begin
  if not (select relrowsecurity from pg_catalog.pg_class where oid='public.notificacoes_internas'::regclass) then
    raise exception 'RLS da central foi desativada';
  end if;
  if not has_table_privilege('service_role','public.notificacoes_internas','SELECT')
     or has_table_privilege('service_role','public.notificacoes_internas','INSERT')
     or has_table_privilege('service_role','public.notificacoes_internas','UPDATE')
     or has_table_privilege('service_role','public.notificacoes_internas','DELETE') then
    raise exception 'Grants da central foram alterados';
  end if;
  if has_table_privilege('anon','public.notificacoes_internas','SELECT')
     or has_table_privilege('anon','public.notificacoes_internas','INSERT')
     or has_table_privilege('authenticated','public.notificacoes_internas','SELECT')
     or has_table_privilege('authenticated','public.notificacoes_internas','INSERT') then
    raise exception 'anon ou authenticated recebeu acesso direto à central';
  end if;
  if (select count(*) from public.notificacoes_internas where tipo in ('PERMUTA_RECEBIDA','BANCO_HORAS_NOVA')) <> 2 then
    raise exception 'Notificações dos outros módulos não foram preservadas';
  end if;
  if (select count(*) from pg_catalog.pg_trigger where tgrelid='public.licencas_eventos'::regclass
      and tgname='licencas_notificacoes_evento_v1' and not tgisinternal) <> 1
     or exists (select 1 from pg_catalog.pg_trigger where tgrelid='public.notificacoes_internas'::regclass and not tgisinternal) then
    raise exception 'Trigger ausente ou recursão detectada';
  end if;
  if has_function_privilege('anon','public.licencas_notificacoes_evento_v1()','EXECUTE')
     or has_function_privilege('authenticated','public.licencas_notificacoes_evento_v1()','EXECUTE')
     or has_function_privilege('service_role','public.licencas_notificacoes_evento_v1()','EXECUTE') then
    raise exception 'ACL do helper de trigger foi ampliada';
  end if;
  if not has_function_privilege('postgres','public.licencas_operar_v1(text,uuid,jsonb)','EXECUTE')
     or not has_function_privilege('service_role','public.licencas_operar_v1(text,uuid,jsonb)','EXECUTE')
     or has_function_privilege('anon','public.licencas_operar_v1(text,uuid,jsonb)','EXECUTE')
     or has_function_privilege('authenticated','public.licencas_operar_v1(text,uuid,jsonb)','EXECUTE') then
    raise exception 'ACL da RPC v2 não corresponde a postgres/service_role';
  end if;
end;
$$;

-- Titular em unidade A: registro e pendência chegam ao titular e P1-A,
-- nunca a P1-B, P1 sem unidade, Oficial, Master, is_master ou terceiro.
insert into public.licencas_registros values
  ('40000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','ATESTADO','PENDENTE');
set role service_role;
insert into public.licencas_eventos (registro_id,tipo,dados)
values ('40000000-0000-4000-8000-000000000001','REGISTRO_CRIADO','{"cid":"FICTICIO","medico":"NAO COPIAR"}');
reset role;
do $$
declare v_count integer;
begin
  if (select count(*) from public.notificacoes_internas where licenca_registro_id='40000000-0000-4000-8000-000000000001') <> 3 then
    raise exception 'Destinatários/tipos incorretos para registro e entrega pendente';
  end if;
  if exists (select 1 from public.notificacoes_internas
    where licenca_registro_id='40000000-0000-4000-8000-000000000001'
      and destinatario_id not in ('10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002')) then
    raise exception 'Aviso foi enviado a destinatário não autorizado';
  end if;
  if exists (select 1 from pg_catalog.pg_attribute where attrelid='public.notificacoes_internas'::regclass
    and attname in ('cid','diagnostico','medico','crm','documento','motivo','observacoes') and not attisdropped) then
    raise exception 'A central contém coluna clínica inesperada';
  end if;
end;
$$;

-- LTS com unidade B: pendência administrativa para P1-B, Oficial e Master;
-- inclui perfil is_master, mas não perfil policial comum nem P1 de outra unidade.
insert into public.licencas_registros values
  ('40000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000008','LTS','PENDENTE');
insert into public.licencas_eventos (registro_id,tipo,dados)
values ('40000000-0000-4000-8000-000000000002','REGISTRO_CRIADO','{"observacoes_administrativas":"FICTICIO"}');
do $$
begin
  if exists (select 1 from public.notificacoes_internas
    where licenca_registro_id='40000000-0000-4000-8000-000000000002'
      and tipo='LICENCA_LTS_AGUARDANDO_PERICIA'
      and destinatario_id not in ('10000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000007')) then
    raise exception 'Aviso de perícia enviado fora dos perfis previstos';
  end if;
  if (select count(*) from public.notificacoes_internas where licenca_registro_id='40000000-0000-4000-8000-000000000002'
      and tipo='LICENCA_LTS_AGUARDANDO_PERICIA') <> 4 then
    raise exception 'Destinatários de LTS divergiram (P1 da unidade, Oficial, Master e is_master)';
  end if;
  if exists (select 1 from public.notificacoes_internas
    where licenca_registro_id='40000000-0000-4000-8000-000000000002'
      and destinatario_id='10000000-0000-4000-8000-000000000009') then
    raise exception 'P1 escalante foi notificado por is_master apesar da restrição específica de perfil';
  end if;
end;
$$;

-- Unidade ausente: não amplia para todos os P1. Titular continua recebendo
-- aviso próprio; nenhum P1 recebe alerta de unidade desconhecida.
insert into public.licencas_registros values
  ('40000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','LTS','PENDENTE');
update public.policiais set unidade=null where id='10000000-0000-4000-8000-000000000001';
insert into public.licencas_eventos (registro_id,tipo,dados)
values ('40000000-0000-4000-8000-000000000003','REGISTRO_CRIADO','{}');
do $$
begin
  if exists (select 1 from public.notificacoes_internas n join public.policiais p on p.id=n.destinatario_id
      where n.licenca_registro_id='40000000-0000-4000-8000-000000000003' and p.role='p1') then
    raise exception 'P1 recebeu aviso sem unidade correspondente';
  end if;
  if not exists (select 1 from public.notificacoes_internas
      where licenca_registro_id='40000000-0000-4000-8000-000000000003'
        and destinatario_id='10000000-0000-4000-8000-000000000001'
        and tipo='LICENCA_REGISTRO_CRIADO') then
    raise exception 'Titular sem unidade perdeu aviso próprio';
  end if;
end;
$$;

-- Recebimento e ciclo de perícia. Textos clínicos fictícios existentes no
-- JSON do evento nunca são selecionados/copied para a notificação.
insert into public.licencas_registros values
  ('40000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000008','LTS','RECEBIDA');
insert into public.licencas_pericias values
  ('50000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000004','AGENDADA'),
  ('50000000-0000-4000-8000-000000000002','40000000-0000-4000-8000-000000000004','FALTA'),
  ('50000000-0000-4000-8000-000000000003','40000000-0000-4000-8000-000000000004','CANCELADA'),
  ('50000000-0000-4000-8000-000000000004','40000000-0000-4000-8000-000000000004','AGENDADA'),
  ('50000000-0000-4000-8000-000000000005','40000000-0000-4000-8000-000000000004','AGENDADA');
insert into public.licencas_eventos (registro_id,tipo,dados)
values ('40000000-0000-4000-8000-000000000004','ENTREGA_FISICA_RECEBIDA','{}');
insert into public.licencas_eventos (registro_id,tipo,pericia_id,dados)
values
  ('40000000-0000-4000-8000-000000000004','PERICIA_AGENDADA','50000000-0000-4000-8000-000000000001','{}'),
  ('40000000-0000-4000-8000-000000000004','PERICIA_FALTA','50000000-0000-4000-8000-000000000002','{"motivo_informado":"texto fictício"}'),
  ('40000000-0000-4000-8000-000000000004','PERICIA_CANCELADA','50000000-0000-4000-8000-000000000003','{}'),
  ('40000000-0000-4000-8000-000000000004','PERICIA_AGENDADA','50000000-0000-4000-8000-000000000004','{"relacao":"COMPLEMENTAR","cid":"FICTICIO"}'),
  ('40000000-0000-4000-8000-000000000004','PERICIA_REAGENDADA','50000000-0000-4000-8000-000000000005','{}');
do $$
begin
  if (select count(*) from public.notificacoes_internas where licenca_registro_id='40000000-0000-4000-8000-000000000004') <> 20 then
    raise exception 'Quantidade/tipos de recebimento e perícias inesperados';
  end if;
  if (select count(*) from public.notificacoes_internas where licenca_registro_id='40000000-0000-4000-8000-000000000004'
        and tipo='LICENCA_PERICIA_COMPLEMENTAR') <> 2 then
    raise exception 'Perícia complementar não foi rotulada/destinada corretamente';
  end if;
  if (select count(*) from public.notificacoes_internas where licenca_registro_id='40000000-0000-4000-8000-000000000004'
      and tipo='LICENCA_PERICIA_REAGENDADA') <> 2 then
    raise exception 'Reagendamento não foi notificado ao titular e P1 da unidade';
  end if;
  if exists (select 1 from public.notificacoes_internas where licenca_registro_id='40000000-0000-4000-8000-000000000004'
      and tipo='LICENCA_PERICIA_AGENDADA' and destinatario_id in ('10000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000007')) then
    raise exception 'Aviso rotineiro de agendamento enviado a Oficial/Master';
  end if;
end;
$$;

-- Evento incoerente deve abortar a operação de origem.
do $$
declare v_before bigint; v_failed boolean := false;
begin
  select count(*) into v_before from public.licencas_eventos;
  begin
    insert into public.licencas_eventos (registro_id,tipo,pericia_id,dados)
    values ('40000000-0000-4000-8000-000000000004','PERICIA_FALTA','50000000-0000-4000-8000-000000000001','{}');
  exception when others then v_failed := true;
  end;
  if not v_failed or (select count(*) from public.licencas_eventos) <> v_before then
    raise exception 'Evento incompatível não foi revertido atomicamente';
  end if;
end;
$$;

-- Falha artificial de persistência de aviso também reverte evento de origem.
create function public.teste_forcar_falha_notificacao() returns trigger
language plpgsql as $$ begin raise exception 'falha fictícia de destinatário'; end $$;
create trigger teste_forcar_falha_notificacao before insert on public.notificacoes_internas
for each row execute function public.teste_forcar_falha_notificacao();
do $$
declare v_before bigint; v_failed boolean := false;
begin
  select count(*) into v_before from public.licencas_eventos;
  begin
    insert into public.licencas_eventos (registro_id,tipo,dados)
    values ('40000000-0000-4000-8000-000000000001','REGISTRO_CRIADO','{}');
  exception when others then v_failed := true;
  end;
  if not v_failed or (select count(*) from public.licencas_eventos) <> v_before then
    raise exception 'Falha ao notificar não reverteu o evento de origem';
  end if;
end;
$$;
drop trigger teste_forcar_falha_notificacao on public.notificacoes_internas;
drop function public.teste_forcar_falha_notificacao();

-- Mesma chave e destinatário é idempotente; a concorrência real é exercitada
-- pelo runner em duas sessões simultâneas.
insert into public.notificacoes_internas (destinatario_id,licenca_registro_id,licenca_evento_id,tipo,evento_chave)
select '10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001',
       min(id),'LICENCA_REGISTRO_CRIADO','TESTE:IDEMPOTENCIA'
from public.licencas_eventos where registro_id='40000000-0000-4000-8000-000000000001'
on conflict (destinatario_id,evento_chave) where evento_chave is not null do nothing;
insert into public.notificacoes_internas (destinatario_id,licenca_registro_id,licenca_evento_id,tipo,evento_chave)
select '10000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001',
       min(id),'LICENCA_REGISTRO_CRIADO','TESTE:IDEMPOTENCIA'
from public.licencas_eventos where registro_id='40000000-0000-4000-8000-000000000001'
on conflict (destinatario_id,evento_chave) where evento_chave is not null do nothing;
do $$
begin
  if (select count(*) from public.notificacoes_internas where evento_chave='TESTE:IDEMPOTENCIA') <> 1 then
    raise exception 'Notificação repetida não foi deduplicada';
  end if;
  if (select count(*) from public.notificacoes_internas where tipo in ('PERMUTA_RECEBIDA','BANCO_HORAS_NOVA')) <> 2 then
    raise exception 'Tipos/linhas preexistentes de outros módulos foram alterados';
  end if;
end;
$$;

\echo 'Assertions da migration Licenças/Notificações passaram.'
