\set ON_ERROR_STOP on
begin;

insert into public.permutas_servico (id,tipo,status,solicitante_id,destinatario_id,motivo)
values ('90000000-0000-4000-8000-000000000011','TROCA_RECIPROCA','AGUARDANDO_ANALISE','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','fixture retificação');
insert into public.permutas_servico_manifestacoes (id,permuta_id,policial_id,substituto_id,data_servico,turno,horario_inicio,horario_fim,descricao) values
 ('91000000-0000-4000-8000-000000000011','90000000-0000-4000-8000-000000000011','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','2026-12-01','A','08:00','16:00','fixture selecionada'),
 ('91000000-0000-4000-8000-000000000012','90000000-0000-4000-8000-000000000011','10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','2026-12-02','B','18:00','06:00','fixture recíproca');
insert into public.permutas_servico_confirmacoes (permuta_id,policial_id) values
 ('90000000-0000-4000-8000-000000000011','10000000-0000-4000-8000-000000000001'),
 ('90000000-0000-4000-8000-000000000011','10000000-0000-4000-8000-000000000002');
update public.permutas_servico set status='DEFERIDA' where id='90000000-0000-4000-8000-000000000011';

select public.permutas_servico_escala_retificar_v1(
  (select id from public.permutas_servico_escala where manifestacao_id='91000000-0000-4000-8000-000000000011'),
  '10000000-0000-4000-8000-000000000003', '2027-01-01', 'Retificado', '20:00', '06:00', 'Correção de serviço autorizada');

do $$ begin
  if (select data_servico from public.permutas_servico_manifestacoes where id='91000000-0000-4000-8000-000000000011') <> '2027-01-01' then raise exception 'Data da manifestação selecionada não foi atualizada.'; end if;
  if (select turno from public.permutas_servico_manifestacoes where id='91000000-0000-4000-8000-000000000011') <> 'Retificado' then raise exception 'Turno da manifestação selecionada não foi atualizado.'; end if;
  if (select data_servico from public.permutas_servico_manifestacoes where id='91000000-0000-4000-8000-000000000012') <> '2026-12-02' then raise exception 'Retificação alterou o outro serviço da permuta recíproca.'; end if;
  if (select status from public.permutas_servico where id='90000000-0000-4000-8000-000000000011') <> 'DEFERIDA' then raise exception 'Retificação alterou a decisão original.'; end if;
  if (select count(*) from public.permutas_servico_confirmacoes where permuta_id='90000000-0000-4000-8000-000000000011') <> 2 then raise exception 'Retificação alterou confirmações existentes.'; end if;
  if (select count(*) from public.permutas_servico_escala_retificacoes where escala_id=(select id from public.permutas_servico_escala where manifestacao_id='91000000-0000-4000-8000-000000000011') and ator_id='10000000-0000-4000-8000-000000000003' and justificativa='Correção de serviço autorizada') <> 1 then raise exception 'Histórico auditável da retificação ausente.'; end if;
  if not has_table_privilege('service_role','public.permutas_servico_escala_retificacoes','SELECT')
    or has_table_privilege('anon','public.permutas_servico_escala_retificacoes','SELECT')
    or has_table_privilege('authenticated','public.permutas_servico_escala_retificacoes','SELECT')
    or has_table_privilege('service_role','public.permutas_servico_escala_retificacoes','UPDATE') then raise exception 'ACL do histórico de retificação diverge.'; end if;
  if not has_function_privilege('service_role','public.permutas_servico_escala_retificar_v1(uuid,uuid,date,text,time without time zone,time without time zone,text)','EXECUTE')
    or has_function_privilege('anon','public.permutas_servico_escala_retificar_v1(uuid,uuid,date,text,time without time zone,time without time zone,text)','EXECUTE')
    or has_function_privilege('authenticated','public.permutas_servico_escala_retificar_v1(uuid,uuid,date,text,time without time zone,time without time zone,text)','EXECUTE') then raise exception 'ACL da RPC de retificação diverge.'; end if;
end $$;

set local role service_role;
do $$ begin
  begin
    perform public.permutas_servico_escala_retificar_v1(
      (select id from public.permutas_servico_escala where manifestacao_id='91000000-0000-4000-8000-000000000011'),
      '10000000-0000-4000-8000-000000000005', '2027-01-02', 'A', '08:00', '16:00', 'Tentativa não autorizada');
    raise exception 'Policial sem perfil administrativo conseguiu retificar.';
  exception when sqlstate '42501' then null;
  end;
end $$;
reset role;

insert into public.permutas_servico (id,tipo,status,solicitante_id,destinatario_id,motivo)
values ('90000000-0000-4000-8000-000000000019','SUBSTITUICAO_SIMPLES','DEFERIDA','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','conflito retificação');
insert into public.permutas_servico_manifestacoes (id,permuta_id,policial_id,substituto_id,data_servico,turno,horario_inicio,horario_fim,descricao)
values ('91000000-0000-4000-8000-000000000019','90000000-0000-4000-8000-000000000019','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','2027-01-01','X','23:00','02:00','conflito sintético');
insert into public.permutas_servico_escala (manifestacao_id,permuta_id)
values ('91000000-0000-4000-8000-000000000019','90000000-0000-4000-8000-000000000019');
set local role service_role;
do $$ begin
  begin
    perform public.permutas_servico_escala_retificar_v1(
      (select id from public.permutas_servico_escala where manifestacao_id='91000000-0000-4000-8000-000000000011'),
      '10000000-0000-4000-8000-000000000004', '2027-01-01', 'Conflito', '21:00', '01:00', 'Conflito de horário');
    raise exception 'Retificação conflitante foi aceita.';
  exception when sqlstate '23505' then null;
  end;
  begin
    perform public.permutas_servico_escala_retificar_v1(
      (select id from public.permutas_servico_escala where manifestacao_id='91000000-0000-4000-8000-000000000011'),
      '10000000-0000-4000-8000-000000000004', '2027-01-02', 'Igual', '08:00', '08:00', 'Horário inválido');
    raise exception 'Horários iguais foram aceitos.';
  exception when sqlstate '22023' then null;
  end;
end $$;
reset role;
rollback;
