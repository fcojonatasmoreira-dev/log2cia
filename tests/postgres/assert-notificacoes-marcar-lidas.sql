\set ON_ERROR_STOP on

do $$
declare v_func regprocedure := 'public.notificacoes_marcar_lidas_v1(uuid,uuid[])'::regprocedure;
begin
  if not (select relrowsecurity from pg_catalog.pg_class where oid='public.notificacoes_internas'::regclass)
     or not has_table_privilege('service_role','public.notificacoes_internas','SELECT')
     or has_table_privilege('service_role','public.notificacoes_internas','INSERT')
     or has_table_privilege('service_role','public.notificacoes_internas','UPDATE')
     or has_table_privilege('service_role','public.notificacoes_internas','DELETE')
     or not has_column_privilege('service_role','public.notificacoes_internas','lida_em','UPDATE')
     or has_column_privilege('service_role','public.notificacoes_internas','tipo','UPDATE')
     or has_column_privilege('service_role','public.notificacoes_internas','destinatario_id','UPDATE') then
    raise exception 'A migration alterou indevidamente RLS/grants da tabela';
  end if;
  if has_table_privilege('anon','public.notificacoes_internas','SELECT')
     or has_table_privilege('authenticated','public.notificacoes_internas','SELECT') then
    raise exception 'anon/authenticated receberam acesso à tabela';
  end if;
  if not (select prosecdef and proconfig @> array['search_path=pg_catalog, pg_temp']::text[]
      from pg_catalog.pg_proc where oid=v_func)
     or not has_function_privilege('service_role',v_func,'EXECUTE')
     or has_function_privilege('anon',v_func,'EXECUTE')
     or has_function_privilege('authenticated',v_func,'EXECUTE') then
    raise exception 'SECURITY DEFINER/search_path/ACL da RPC estão incorretos';
  end if;
end;
$$;

-- Notificações fictícias representando os quatro módulos/referências.
insert into public.permutas_servico_escala values ('50000000-0000-4000-8000-000000000010');
insert into public.notificacoes_internas (destinatario_id,permuta_id,tipo,evento_chave)
values ('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','PERMUTA_RECEBIDA','MARCAR:PERMUTA');
insert into public.notificacoes_internas (destinatario_id,banco_horas_solicitacao_id,tipo,evento_chave)
values ('10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','BANCO_HORAS_DEFERIDA','MARCAR:BANCO');
insert into public.notificacoes_internas (destinatario_id,permuta_id,escala_id,tipo,evento_chave)
values ('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000010','PERMUTA_ESCALA_APLICADA','MARCAR:ESCALA');

create temporary table notificacoes_snapshot as
select id,destinatario_id,permuta_id,escala_id,banco_horas_solicitacao_id,
       licenca_registro_id,licenca_evento_id,tipo,mensagem_disponivel,criado_em,evento_chave
from public.notificacoes_internas
where destinatario_id='10000000-0000-4000-8000-000000000001' and lida_em is null;
grant select on notificacoes_snapshot to service_role;

set role service_role;
select public.notificacoes_marcar_lidas_v1(
  '10000000-0000-4000-8000-000000000001',
  array(select id from pg_temp.notificacoes_snapshot)
);
select public.notificacoes_marcar_lidas_v1(
  '10000000-0000-4000-8000-000000000001',
  array(select id from pg_temp.notificacoes_snapshot)
);
reset role;

do $$
begin
  if exists (
    select 1 from notificacoes_snapshot s
    left join public.notificacoes_internas n on n.id=s.id
    where n.id is null or n.lida_em is null
      or row(n.destinatario_id,n.permuta_id,n.escala_id,n.banco_horas_solicitacao_id,
             n.licenca_registro_id,n.licenca_evento_id,n.tipo,n.mensagem_disponivel,n.criado_em,n.evento_chave)
         is distinct from
         row(s.destinatario_id,s.permuta_id,s.escala_id,s.banco_horas_solicitacao_id,
             s.licenca_registro_id,s.licenca_evento_id,s.tipo,s.mensagem_disponivel,s.criado_em,s.evento_chave)
  ) then raise exception 'A RPC não marcou as próprias notificações ou alterou referências/outros campos.'; end if;
  if (select count(*) from public.notificacoes_internas where tipo in ('PERMUTA_RECEBIDA','BANCO_HORAS_NOVA')) < 2 then
    raise exception 'Notificações existentes de outros módulos foram removidas.';
  end if;
end;
$$;

-- A chamada feita em nome do ator 1 não altera aviso cujo destinatário é 8.
insert into public.notificacoes_internas (destinatario_id,licenca_registro_id,licenca_evento_id,tipo,evento_chave)
select '10000000-0000-4000-8000-000000000008','40000000-0000-4000-8000-000000000001',min(id),
       'LICENCA_REGISTRO_CRIADO','MARCAR:TERCEIRO'
from public.licencas_eventos where registro_id='40000000-0000-4000-8000-000000000001';
set role service_role;
select public.notificacoes_marcar_lidas_v1(
  '10000000-0000-4000-8000-000000000001',
  array[(select id from public.notificacoes_internas where evento_chave='MARCAR:TERCEIRO')]
);
reset role;
do $$
begin
  if (select lida_em from public.notificacoes_internas where evento_chave='MARCAR:TERCEIRO') is not null then
    raise exception 'A RPC marcou notificação de terceiro.';
  end if;
end;
$$;

-- O grant de coluna existente permite alterar somente lida_em; campos como
-- destinatario_id e tipo continuam imutáveis por UPDATE direto.
set role service_role;
do $$
declare v_negado boolean := false;
begin
  begin
    update public.notificacoes_internas set destinatario_id='10000000-0000-4000-8000-000000000002'
    where evento_chave='MARCAR:TERCEIRO';
  exception when insufficient_privilege then v_negado := true;
  end;
  if not v_negado then raise exception 'service_role conseguiu alterar destinatario_id'; end if;
end;
$$;
reset role;

-- Chave pendente para o runner testar duas chamadas simultâneas à RPC.
insert into public.notificacoes_internas (id,destinatario_id,licenca_registro_id,licenca_evento_id,tipo,evento_chave)
select '60000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',
       '40000000-0000-4000-8000-000000000001',min(id),'LICENCA_REGISTRO_CRIADO','MARCAR:CONCORRENTE'
from public.licencas_eventos where registro_id='40000000-0000-4000-8000-000000000001';

\echo 'Assertions da RPC de marcação de leitura passaram.'
