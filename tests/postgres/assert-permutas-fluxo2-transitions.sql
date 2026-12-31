-- Cenários sintéticos focados no snapshot, encaminhamento e aplicação do Fluxo 2.
set role service_role;
select public.permutas_fluxo_configurar_v1(2::smallint,'10000000-0000-4000-8000-000000000010');
do $$
declare v_id uuid; v_fluxo smallint; v_status text;
begin
  v_id:=public.permutas_servico_criar_v1('SUBSTITUICAO_SIMPLES','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','2028-02-10','A','08:00','16:00','Snapshot de criação','Confirmação do snapshot');
  perform public.permutas_fluxo_configurar_v1(1::smallint,'10000000-0000-4000-8000-000000000010');
  v_status:=public.permutas_servico_confirmar_v1(v_id,'10000000-0000-4000-8000-000000000002',null,null,null,null,null);
  select fluxo into v_fluxo from public.permutas_servico where id=v_id;
  if v_fluxo<>2 or v_status<>'AGUARDANDO_ESCALANTE' then raise exception 'Fluxo e confirmação não conservaram o snapshot inicial'; end if;
end $$;
select public.permutas_fluxo_configurar_v1(2::smallint,'10000000-0000-4000-8000-000000000010');
insert into public.permutas_servico(id,tipo,status,solicitante_id,destinatario_id,motivo,fluxo)
values('92000000-0000-4000-8000-000000000001','SUBSTITUICAO_SIMPLES','AGUARDANDO_ESCALANTE','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','Flow 2 forward',2);
insert into public.permutas_servico_manifestacoes(id,permuta_id,policial_id,substituto_id,data_servico,turno,horario_inicio,horario_fim,descricao)
values('93000000-0000-4000-8000-000000000001','92000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','2028-02-01','A','08:00','16:00','Flow 2 forward');
select public.permutas_fluxo_configurar_v1(1::smallint,'10000000-0000-4000-8000-000000000010');
select public.permutas_fluxo_configurar_v1(2::smallint,'10000000-0000-4000-8000-000000000010');
insert into public.permutas_servico(id,tipo,status,solicitante_id,destinatario_id,motivo,fluxo)
values('92000000-0000-4000-8000-000000000004','SUBSTITUICAO_SIMPLES','AGUARDANDO_ESCALANTE','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','Flow 2 role check',2);
do $$ begin
  begin
    perform public.permutas_fluxo_encaminhar_v1('92000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000003');
    raise exception 'Oficial teve permissão de Escalante';
  exception when sqlstate '42501' then null; end;
end $$;
select public.permutas_fluxo_configurar_v1(1::smallint,'10000000-0000-4000-8000-000000000010');
do $$ begin
  if (select fluxo from public.permutas_servico where id='92000000-0000-4000-8000-000000000001')<>2 then raise exception 'Solicitação perdeu snapshot de Fluxo 2'; end if;
  if public.permutas_fluxo_encaminhar_v1('92000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000004')<>'AGUARDANDO_ANALISE' then raise exception 'Encaminhamento não moveu solicitação ao Oficial'; end if;
  if (select status from public.permutas_servico where id='92000000-0000-4000-8000-000000000001')<>'AGUARDANDO_ANALISE' then raise exception 'Estado de análise ausente'; end if;
  if (select count(*) from public.permutas_servico_historico where permuta_id='92000000-0000-4000-8000-000000000001' and tipo_evento='ENCAMINHADA_AO_OFICIAL')<>1 then raise exception 'Histórico de encaminhamento ausente'; end if;
end $$;
select public.permutas_servico_decidir_v2('92000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000003',true,true,null,null,null);
do $$ begin
  if (select status from public.permutas_servico where id='92000000-0000-4000-8000-000000000001')<>'DEFERIDA' then raise exception 'Deferimento não retornou à fila do Escalante'; end if;
  if not exists(select 1 from public.permutas_servico_escala where permuta_id='92000000-0000-4000-8000-000000000001' and situacao='PENDENTE_NA_ESCALA') then raise exception 'Escala pendente não foi criada após deferimento'; end if;
end $$;
select public.permutas_fluxo_configurar_v1(2::smallint,'10000000-0000-4000-8000-000000000010');
insert into public.permutas_servico(id,tipo,status,solicitante_id,destinatario_id,motivo,fluxo)
values('92000000-0000-4000-8000-000000000002','SUBSTITUICAO_SIMPLES','AGUARDANDO_ESCALANTE','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','Flow 2 direct',2);
insert into public.permutas_servico_manifestacoes(id,permuta_id,policial_id,substituto_id,data_servico,turno,horario_inicio,horario_fim,descricao)
values('93000000-0000-4000-8000-000000000002','92000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','2028-02-02','A','08:00','16:00','Flow 2 direct');
select public.permutas_fluxo_aplicar_direto_v1('92000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000004');
do $$ begin
  if (select status from public.permutas_servico where id='92000000-0000-4000-8000-000000000002')<>'DEFERIDA' then raise exception 'Aplicação direta não deferiu'; end if;
  if not exists(select 1 from public.permutas_servico_escala where permuta_id='92000000-0000-4000-8000-000000000002' and situacao='APLICADA_NA_ESCALA' and responsavel_id='10000000-0000-4000-8000-000000000004') then raise exception 'Aplicação não reutilizou o Controle de Escala'; end if;
  if (select count(*) from public.permutas_servico_historico where permuta_id='92000000-0000-4000-8000-000000000002' and tipo_evento='APLICADA_DIRETO' and ator_id='10000000-0000-4000-8000-000000000004')<>1 then raise exception 'Auditoria da aplicação direta ausente'; end if;
  begin
    perform public.permutas_fluxo_aplicar_direto_v1('92000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000004');
    raise exception 'Aplicação direta duplicada foi aceita';
  exception when sqlstate '40001' then null; end;
end $$;
insert into public.permutas_servico(id,tipo,status,solicitante_id,destinatario_id,motivo,fluxo)
values('92000000-0000-4000-8000-000000000003','SUBSTITUICAO_SIMPLES','AGUARDANDO_ESCALANTE','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','Flow 2 denial',2);
insert into public.permutas_servico_manifestacoes(id,permuta_id,policial_id,substituto_id,data_servico,turno,horario_inicio,horario_fim,descricao)
values('93000000-0000-4000-8000-000000000003','92000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','2028-02-03','A','08:00','16:00','Flow 2 denial');
select public.permutas_fluxo_encaminhar_v1('92000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000004');
select public.permutas_servico_decidir_v2('92000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000003',false,true,null,null,null);
do $$ begin
  if (select status from public.permutas_servico where id='92000000-0000-4000-8000-000000000003')<>'INDEFERIDA' then raise exception 'Indeferimento ausente'; end if;
  begin
    perform public.permutas_fluxo_aplicar_direto_v1('92000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000004');
    raise exception 'Solicitação indeferida foi aplicada';
  exception when sqlstate '40001' then null; end;
end $$;
select 'PERMUTAS_FLUXO2_TRANSITIONS|status=PASS';
