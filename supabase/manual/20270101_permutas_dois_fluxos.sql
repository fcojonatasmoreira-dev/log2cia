-- Fluxos de Permutas configuráveis pelo Master.
-- Aditiva; aplicar somente após validar o preflight no schema alvo.
begin;

do $$
begin
  if to_regclass('public.permutas_servico') is null
    or to_regclass('public.permutas_servico_historico') is null
    or to_regclass('public.permutas_servico_manifestacoes') is null
    or to_regclass('public.permutas_servico_escala') is null
    or to_regclass('public.permutas_servico_escala_historico') is null
    or to_regclass('public.policiais') is null then
    raise exception 'Pré-condição ausente: estrutura base de Permutas, Controle de Escala ou policiais.';
  end if;
  if to_regprocedure('public.permutas_servico_criar_v1(text,uuid,uuid,date,text,time,time,text,text)') is null
    or to_regprocedure('public.permutas_servico_confirmar_v1(uuid,uuid,date,text,time,time,text)') is null
    or to_regprocedure('public.permutas_servico_decidir_v2(uuid,uuid,boolean,boolean,text,text,text)') is null
    or to_regprocedure('public.permutas_servico_escala_atualizar_v1(uuid,uuid,text)') is null
    or to_regprocedure('public.permutas_servico_cancelar_v1(uuid,uuid,text)') is null then
    raise exception 'Pré-condição ausente: RPCs atuais de criação, confirmação, decisão, aplicação e cancelamento.';
  end if;
  if to_regclass('public.permutas_fluxo_configuracao') is not null
    or exists (select 1 from pg_catalog.pg_attribute where attrelid='public.permutas_servico'::regclass and attname in ('fluxo','fluxo_configurado_em') and attnum>0 and not attisdropped)
    or to_regprocedure('public.permutas_fluxo_configurar_v1(smallint,uuid)') is not null
    or to_regprocedure('public.permutas_fluxo_encaminhar_v1(uuid,uuid)') is not null
    or to_regprocedure('public.permutas_fluxo_aplicar_direto_v1(uuid,uuid)') is not null then
    raise exception 'Colisão: objetos de configuração de fluxo já existem; revisar manualmente.';
  end if;
  if not exists (select 1 from pg_catalog.pg_trigger where tgrelid='public.permutas_servico'::regclass and tgname='permutas_servico_escala_criar_pendencias_v1' and not tgisinternal)
    or not exists (select 1 from pg_catalog.pg_trigger where tgrelid='public.permutas_servico'::regclass and tgname='permutas_servico_notificar_transicao_v1' and not tgisinternal) then
    raise exception 'Pré-condição ausente: triggers atuais de Controle de Escala e notificações.';
  end if;
end;
$$;

create table public.permutas_fluxo_configuracao (
  singleton boolean primary key default true check (singleton),
  fluxo smallint not null check (fluxo in (1, 2)),
  alterado_por uuid references public.policiais(id) on delete restrict,
  alterado_em timestamptz not null default pg_catalog.clock_timestamp()
);
insert into public.permutas_fluxo_configuracao(singleton, fluxo) values (true, 1);
alter table public.permutas_fluxo_configuracao enable row level security;
revoke all on public.permutas_fluxo_configuracao from public, anon, authenticated, service_role;
grant select on public.permutas_fluxo_configuracao to service_role;

alter table public.permutas_servico
  add column fluxo smallint not null default 1,
  add constraint permutas_servico_fluxo_check check (fluxo in (1, 2));
alter table public.permutas_servico drop constraint permutas_servico_status_check;
alter table public.permutas_servico add constraint permutas_servico_status_check
  check (status in ('AGUARDANDO_CONFIRMACAO','AGUARDANDO_ANALISE','AGUARDANDO_ESCALANTE','DEFERIDA','INDEFERIDA','CANCELADA'));

alter table public.permutas_servico_historico drop constraint permutas_servico_historico_tipo_evento_check;
alter table public.permutas_servico_historico add constraint permutas_servico_historico_tipo_evento_check
  check (tipo_evento in ('CRIADA','MANIFESTACAO','CONFIRMADA','DEFERIDA','INDEFERIDA','CANCELADA','EDITADA','ENCAMINHADA_AO_OFICIAL','APLICADA_DIRETO'));
alter table public.permutas_servico_historico drop constraint permutas_servico_historico_estado_anterior_check;
alter table public.permutas_servico_historico add constraint permutas_servico_historico_estado_anterior_check
  check (estado_anterior is null or estado_anterior in ('AGUARDANDO_CONFIRMACAO','AGUARDANDO_ANALISE','AGUARDANDO_ESCALANTE','DEFERIDA','INDEFERIDA','CANCELADA'));
alter table public.permutas_servico_historico drop constraint permutas_servico_historico_estado_novo_check;
alter table public.permutas_servico_historico add constraint permutas_servico_historico_estado_novo_check
  check (estado_novo in ('AGUARDANDO_CONFIRMACAO','AGUARDANDO_ANALISE','AGUARDANDO_ESCALANTE','DEFERIDA','INDEFERIDA','CANCELADA'));

create or replace function public.permutas_fluxo_configurar_v1(p_fluxo smallint, p_ator_id uuid)
returns smallint language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare v_role text; v_master boolean;
begin
  if p_fluxo is null or p_fluxo not in (1,2) or p_ator_id is null then
    raise exception using errcode='22023',message='Configuração do Fluxo de Permutas inválida.';
  end if;
  select pg_catalog.lower(pg_catalog.btrim(coalesce(p.role,''))),coalesce((pg_catalog.to_jsonb(p)->>'is_master')::boolean,false)
    into v_role,v_master from public.policiais p where p.id=p_ator_id;
  if not found or (v_role<>'master' and not v_master) then
    raise exception using errcode='42501',message='Somente Master pode alterar o Fluxo de Permutas.';
  end if;
  insert into public.permutas_fluxo_configuracao(singleton,fluxo,alterado_por,alterado_em)
    values(true,p_fluxo,p_ator_id,pg_catalog.clock_timestamp())
  on conflict(singleton) do update set fluxo=excluded.fluxo,alterado_por=excluded.alterado_por,alterado_em=excluded.alterado_em;
  return p_fluxo;
end;
$$;

create or replace function public.permutas_servico_criar_v1(
  p_tipo text,p_solicitante_id uuid,p_destinatario_id uuid,p_data date,p_turno text,
  p_inicio time,p_fim time,p_descricao text,p_motivo text
) returns uuid language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare v_id uuid; v_fluxo smallint; v_confirmada_em timestamptz;
begin
  if p_tipo not in ('SUBSTITUICAO_SIMPLES','TROCA_RECIPROCA') or p_solicitante_id is null
    or p_destinatario_id is null or p_solicitante_id=p_destinatario_id or p_data is null
    or length(btrim(coalesce(p_turno,''))) not between 1 and 80 or p_inicio is null or p_fim is null
    or p_inicio=p_fim or length(btrim(coalesce(p_descricao,''))) not between 1 and 500
    or length(btrim(coalesce(p_motivo,''))) not between 1 and 500 then
    raise exception using errcode='22023',message='Dados da permuta inválidos.';
  end if;
  select fluxo into v_fluxo from public.permutas_fluxo_configuracao where singleton=true for share;
  v_fluxo:=coalesce(v_fluxo,1);
  perform public.permutas_servico_bloquear_policial_v1(array[p_solicitante_id,p_destinatario_id]);
  if public.permutas_servico_conflito_v1(p_solicitante_id,p_data,p_inicio,p_fim)
    or public.permutas_servico_conflito_v1(p_destinatario_id,p_data,p_inicio,p_fim) then
    raise exception using errcode='23505',message='Há conflito de horário com outra permuta ativa.';
  end if;
  insert into public.permutas_servico(tipo,solicitante_id,destinatario_id,motivo,fluxo)
    values(p_tipo,p_solicitante_id,p_destinatario_id,btrim(p_motivo),v_fluxo) returning id into v_id;
  insert into public.permutas_servico_manifestacoes(permuta_id,policial_id,substituto_id,origem_servico,data_servico,turno,horario_inicio,horario_fim,descricao)
    values(v_id,p_solicitante_id,p_destinatario_id,'informado',p_data,btrim(p_turno),p_inicio,p_fim,btrim(p_descricao));
  insert into public.permutas_servico_historico(permuta_id,ator_id,tipo_evento,estado_novo)
    values(v_id,p_solicitante_id,'CRIADA','AGUARDANDO_CONFIRMACAO');
  insert into public.permutas_servico_historico(permuta_id,ator_id,tipo_evento,estado_anterior,estado_novo)
    values(v_id,p_solicitante_id,'MANIFESTACAO','AGUARDANDO_CONFIRMACAO','AGUARDANDO_CONFIRMACAO');
  v_confirmada_em:=pg_catalog.clock_timestamp();
  insert into public.permutas_servico_confirmacoes(permuta_id,policial_id,confirmada_em)
    values(v_id,p_solicitante_id,v_confirmada_em);
  insert into public.permutas_servico_historico(permuta_id,ator_id,tipo_evento,estado_anterior,estado_novo,ocorrido_em)
    values(v_id,p_solicitante_id,'CONFIRMADA','AGUARDANDO_CONFIRMACAO','AGUARDANDO_CONFIRMACAO',v_confirmada_em);
  return v_id;
end;
$$;

create or replace function public.permutas_servico_confirmar_v1(
  p_permuta_id uuid,p_ator_id uuid,p_data date default null,p_turno text default null,
  p_inicio time default null,p_fim time default null,p_descricao text default null
) returns text language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare v_permuta public.permutas_servico%rowtype; v_estado_novo text:='AGUARDANDO_CONFIRMACAO'; v_manifestacoes integer; v_confirmacoes integer;
begin
  select * into v_permuta from public.permutas_servico where id=p_permuta_id for update;
  if not found or v_permuta.status<>'AGUARDANDO_CONFIRMACAO' then raise exception using errcode='40001',message='A permuta não está aguardando confirmação.'; end if;
  if p_ator_id not in (v_permuta.solicitante_id,v_permuta.destinatario_id) then raise exception using errcode='42501',message='Somente os policiais envolvidos podem confirmar esta permuta.'; end if;
  if exists(select 1 from public.permutas_servico_confirmacoes where permuta_id=p_permuta_id and policial_id=p_ator_id) then raise exception using errcode='23505',message='Este policial já confirmou a permuta.'; end if;
  if v_permuta.tipo='TROCA_RECIPROCA' and p_ator_id=v_permuta.destinatario_id and not exists(select 1 from public.permutas_servico_manifestacoes where permuta_id=p_permuta_id and policial_id=p_ator_id) then
    if p_data is null or length(btrim(coalesce(p_turno,''))) not between 1 and 80 or p_inicio is null or p_fim is null or p_inicio=p_fim or length(btrim(coalesce(p_descricao,''))) not between 1 and 500 then
      raise exception using errcode='22023',message='Informe data, turno, horário e descrição da manifestação recíproca.';
    end if;
    perform public.permutas_servico_bloquear_policial_v1(array[v_permuta.solicitante_id,v_permuta.destinatario_id]);
    if public.permutas_servico_conflito_v1(p_ator_id,p_data,p_inicio,p_fim) or public.permutas_servico_conflito_v1(v_permuta.solicitante_id,p_data,p_inicio,p_fim) then
      raise exception using errcode='23505',message='Há conflito de horário com outra permuta ativa.';
    end if;
    insert into public.permutas_servico_manifestacoes(permuta_id,policial_id,substituto_id,origem_servico,data_servico,turno,horario_inicio,horario_fim,descricao)
      values(p_permuta_id,p_ator_id,v_permuta.solicitante_id,'informado',p_data,btrim(p_turno),p_inicio,p_fim,btrim(p_descricao));
    insert into public.permutas_servico_historico(permuta_id,ator_id,tipo_evento,estado_anterior,estado_novo)
      values(p_permuta_id,p_ator_id,'MANIFESTACAO',v_permuta.status,v_permuta.status);
  end if;
  insert into public.permutas_servico_confirmacoes(permuta_id,policial_id) values(p_permuta_id,p_ator_id);
  select count(*) into v_manifestacoes from public.permutas_servico_manifestacoes where permuta_id=p_permuta_id;
  select count(*) into v_confirmacoes from public.permutas_servico_confirmacoes where permuta_id=p_permuta_id;
  if v_confirmacoes=2 and v_manifestacoes=(case when v_permuta.tipo='TROCA_RECIPROCA' then 2 else 1 end) then
    v_estado_novo:=case when v_permuta.fluxo=2 then 'AGUARDANDO_ESCALANTE' else 'AGUARDANDO_ANALISE' end;
  end if;
  update public.permutas_servico set status=v_estado_novo,atualizada_em=pg_catalog.clock_timestamp() where id=p_permuta_id;
  insert into public.permutas_servico_historico(permuta_id,ator_id,tipo_evento,estado_anterior,estado_novo)
    values(p_permuta_id,p_ator_id,'CONFIRMADA',v_permuta.status,v_estado_novo);
  return v_estado_novo;
end;
$$;

create or replace function public.permutas_servico_conflito_v1(p_policial_id uuid,p_data date,p_inicio time,p_fim time)
returns boolean language sql volatile security definer set search_path=pg_catalog,pg_temp as $$
  select exists(select 1 from public.permutas_servico_manifestacoes m join public.permutas_servico p on p.id=m.permuta_id
    cross join lateral (select tsrange(m.data_servico+m.horario_inicio,m.data_servico+m.horario_fim+case when m.horario_fim<=m.horario_inicio then interval '1 day' else interval '0' end,'[)') intervalo_existente,
      tsrange(p_data+p_inicio,p_data+p_fim+case when p_fim<=p_inicio then interval '1 day' else interval '0' end,'[)') intervalo_novo) janelas
    where p.status in ('AGUARDANDO_CONFIRMACAO','AGUARDANDO_ANALISE','AGUARDANDO_ESCALANTE','DEFERIDA')
      and p_policial_id in (m.policial_id,m.substituto_id) and janelas.intervalo_existente && janelas.intervalo_novo)
$$;

-- A retificação também considera a nova fila como serviço ativo para conflitos.
create or replace function public.permutas_servico_escala_retificar_v1(
  p_escala_id uuid,p_ator_id uuid,p_data_servico date,p_turno text,
  p_horario_inicio time,p_horario_fim time,p_justificativa text
) returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  v_escala public.permutas_servico_escala%rowtype;
  v_permuta public.permutas_servico%rowtype;
  v_manifestacao public.permutas_servico_manifestacoes%rowtype;
  v_role text; v_master boolean; v_antes jsonb; v_depois jsonb;
  v_agora timestamptz:=pg_catalog.clock_timestamp();
begin
  if p_ator_id is null then raise exception using errcode='42501',message='Responsável administrativo inválido.'; end if;
  select pg_catalog.lower(pg_catalog.btrim(coalesce(p.role,''))),coalesce((pg_catalog.to_jsonb(p)->>'is_master')::boolean,false)
    into v_role,v_master from public.policiais p where p.id=p_ator_id;
  if not found or (v_role not in ('master','oficial','p1','p1_escalante_servico_ordinario') and not v_master) then
    raise exception using errcode='42501',message='Perfil sem autorização para retificar serviço.';
  end if;
  if p_data_servico is null or pg_catalog.length(pg_catalog.btrim(coalesce(p_turno,''))) not between 1 and 80
    or p_horario_inicio is null or p_horario_fim is null or p_horario_inicio=p_horario_fim
    or pg_catalog.length(pg_catalog.btrim(coalesce(p_justificativa,''))) not between 3 and 500 then
    raise exception using errcode='22023',message='Dados inválidos para retificação do serviço.';
  end if;
  select * into v_escala from public.permutas_servico_escala where id=p_escala_id for update;
  if not found then raise exception using errcode='P0002',message='Serviço da escala não encontrado.'; end if;
  if v_escala.situacao<>'PENDENTE_NA_ESCALA' or v_escala.encerrada_em is not null then
    raise exception using errcode='40001',message='Somente serviço pendente e não aplicado pode ser retificado.';
  end if;
  select * into v_permuta from public.permutas_servico where id=v_escala.permuta_id;
  if not found or v_permuta.status<>'DEFERIDA' then
    raise exception using errcode='40001',message='Somente serviço de permuta deferida pode ser retificado.';
  end if;
  select * into v_manifestacao from public.permutas_servico_manifestacoes
    where id=v_escala.manifestacao_id and permuta_id=v_escala.permuta_id for update;
  if not found then raise exception using errcode='P0002',message='Manifestação do serviço não encontrada.'; end if;
  perform public.permutas_servico_bloquear_policial_v1(array[v_manifestacao.policial_id,v_manifestacao.substituto_id]);
  v_antes:=pg_catalog.jsonb_build_object('data_servico',v_manifestacao.data_servico,'turno',v_manifestacao.turno,
    'horario_inicio',v_manifestacao.horario_inicio,'horario_fim',v_manifestacao.horario_fim);
  v_depois:=pg_catalog.jsonb_build_object('data_servico',p_data_servico,'turno',pg_catalog.btrim(p_turno),
    'horario_inicio',p_horario_inicio,'horario_fim',p_horario_fim);
  if v_antes=v_depois then raise exception using errcode='22023',message='A retificação não altera os dados do serviço.'; end if;
  if exists(
    select 1 from public.permutas_servico_manifestacoes m join public.permutas_servico p on p.id=m.permuta_id
    where m.id<>v_manifestacao.id and p.status in ('AGUARDANDO_CONFIRMACAO','AGUARDANDO_ANALISE','AGUARDANDO_ESCALANTE','DEFERIDA')
      and (v_manifestacao.policial_id in (m.policial_id,m.substituto_id) or v_manifestacao.substituto_id in (m.policial_id,m.substituto_id))
      and pg_catalog.tsrange(m.data_servico+m.horario_inicio,m.data_servico+m.horario_fim+case when m.horario_fim<=m.horario_inicio then interval '1 day' else interval '0' end,'[)')
        && pg_catalog.tsrange(p_data_servico+p_horario_inicio,p_data_servico+p_horario_fim+case when p_horario_fim<=p_horario_inicio then interval '1 day' else interval '0' end,'[)')
  ) then raise exception using errcode='23505',message='Há conflito de horário com outro serviço ativo.'; end if;
  update public.permutas_servico_manifestacoes set data_servico=p_data_servico,turno=pg_catalog.btrim(p_turno),
    horario_inicio=p_horario_inicio,horario_fim=p_horario_fim where id=v_manifestacao.id;
  insert into public.permutas_servico_escala_retificacoes
    (escala_id,permuta_id,manifestacao_id,ator_id,valores_anteriores,valores_novos,justificativa,ocorrido_em)
  values(v_escala.id,v_escala.permuta_id,v_manifestacao.id,p_ator_id,v_antes,v_depois,pg_catalog.btrim(p_justificativa),v_agora);
  update public.permutas_servico_escala set atualizada_em=v_agora where id=v_escala.id;
  return v_depois;
end;
$$;
revoke all on function public.permutas_servico_escala_retificar_v1(uuid,uuid,date,text,time,time,text) from public,anon,authenticated;
grant execute on function public.permutas_servico_escala_retificar_v1(uuid,uuid,date,text,time,time,text) to service_role;

create or replace function public.permutas_servico_decidir_v2(
  p_permuta_id uuid,p_ator_id uuid,p_deferir boolean,p_servicos_conferidos boolean,
  p_mensagem_escalante text,p_mensagem_policial_1 text,p_mensagem_policial_2 text
) returns text language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare v_permuta public.permutas_servico%rowtype; v_novo text; v_role text; v_master boolean;
  v_mensagem_escalante text:=nullif(btrim(p_mensagem_escalante),'');
  v_mensagem_policial_1 text:=nullif(btrim(p_mensagem_policial_1),'');
  v_mensagem_policial_2 text:=nullif(btrim(p_mensagem_policial_2),'');
begin
  select * into v_permuta from public.permutas_servico where id=p_permuta_id for update;
  if not found or v_permuta.status<>'AGUARDANDO_ANALISE' then raise exception using errcode='40001',message='A permuta não está aguardando análise do Oficial.'; end if;
  select pg_catalog.lower(pg_catalog.btrim(coalesce(p.role,''))),coalesce((pg_catalog.to_jsonb(p)->>'is_master')::boolean,false) into v_role,v_master from public.policiais p where p.id=p_ator_id;
  if not found or (v_role<>'oficial' and v_role<>'master' and not v_master) then raise exception using errcode='42501',message='Somente Oficial ou Master pode decidir permutas.'; end if;
  if p_deferir is null or p_servicos_conferidos is distinct from true then raise exception using errcode='22023',message='Confirme os serviços e informe a decisão.'; end if;
  if char_length(coalesce(v_mensagem_escalante,''))>3000 or char_length(coalesce(v_mensagem_policial_1,''))>3000 or char_length(coalesce(v_mensagem_policial_2,''))>3000 then raise exception using errcode='22023',message='As mensagens devem ter até 3000 caracteres cada.'; end if;
  v_novo:=case when p_deferir then 'DEFERIDA' else 'INDEFERIDA' end;
  update public.permutas_servico set status=v_novo,atualizada_em=pg_catalog.clock_timestamp() where id=p_permuta_id;
  insert into public.permutas_servico_historico(permuta_id,ator_id,tipo_evento,estado_anterior,estado_novo,servicos_conferidos,mensagem_escalante,mensagem_policial_1,mensagem_policial_2)
    values(p_permuta_id,p_ator_id,v_novo,v_permuta.status,v_novo,p_servicos_conferidos,v_mensagem_escalante,v_mensagem_policial_1,v_mensagem_policial_2);
  return v_novo;
end;
$$;

create or replace function public.permutas_fluxo_encaminhar_v1(p_permuta_id uuid,p_ator_id uuid)
returns text language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare v_permuta public.permutas_servico%rowtype; v_role text; v_master boolean;
begin
  select * into v_permuta from public.permutas_servico where id=p_permuta_id for update;
  if not found or v_permuta.fluxo<>2 or v_permuta.status<>'AGUARDANDO_ESCALANTE' then raise exception using errcode='40001',message='A permuta não está aguardando encaminhamento do Escalante.'; end if;
  select pg_catalog.lower(pg_catalog.btrim(coalesce(p.role,''))),coalesce((pg_catalog.to_jsonb(p)->>'is_master')::boolean,false) into v_role,v_master from public.policiais p where p.id=p_ator_id;
  if not found or (v_role not in ('p1','p1_escalante_servico_ordinario','master') and not v_master) then raise exception using errcode='42501',message='Somente Escalante autorizado ou Master pode encaminhar a permuta.'; end if;
  update public.permutas_servico set status='AGUARDANDO_ANALISE',atualizada_em=pg_catalog.clock_timestamp() where id=p_permuta_id;
  insert into public.permutas_servico_historico(permuta_id,ator_id,tipo_evento,estado_anterior,estado_novo)
    values(p_permuta_id,p_ator_id,'ENCAMINHADA_AO_OFICIAL',v_permuta.status,'AGUARDANDO_ANALISE');
  return 'AGUARDANDO_ANALISE';
end;
$$;

create or replace function public.permutas_fluxo_aplicar_direto_v1(p_permuta_id uuid,p_ator_id uuid)
returns text language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare v_permuta public.permutas_servico%rowtype; v_role text; v_master boolean; v_escala record; v_total integer:=0;
begin
  select * into v_permuta from public.permutas_servico where id=p_permuta_id for update;
  if not found or v_permuta.fluxo<>2 or v_permuta.status<>'AGUARDANDO_ESCALANTE' then raise exception using errcode='40001',message='A permuta não está aguardando aplicação direta pelo Escalante.'; end if;
  select pg_catalog.lower(pg_catalog.btrim(coalesce(p.role,''))),coalesce((pg_catalog.to_jsonb(p)->>'is_master')::boolean,false) into v_role,v_master from public.policiais p where p.id=p_ator_id;
  if not found or (v_role not in ('p1','p1_escalante_servico_ordinario','master') and not v_master) then raise exception using errcode='42501',message='Somente Escalante autorizado ou Master pode aplicar diretamente.'; end if;
  update public.permutas_servico set status='DEFERIDA',atualizada_em=pg_catalog.clock_timestamp() where id=p_permuta_id;
  insert into public.permutas_servico_historico(permuta_id,ator_id,tipo_evento,estado_anterior,estado_novo,servicos_conferidos)
    values(p_permuta_id,p_ator_id,'APLICADA_DIRETO',v_permuta.status,'DEFERIDA',false);
  for v_escala in select id from public.permutas_servico_escala where permuta_id=p_permuta_id and situacao='PENDENTE_NA_ESCALA' and encerrada_em is null order by id for update loop
    perform public.permutas_servico_escala_atualizar_v1(v_escala.id,p_ator_id,'APLICAR');
    v_total:=v_total+1;
  end loop;
  if v_total=0 then raise exception using errcode='40001',message='Não há serviço pendente para aplicar na escala.'; end if;
  return 'APLICADA_NA_ESCALA';
end;
$$;

create or replace function public.permutas_servico_cancelar_v1(p_permuta_id uuid,p_ator_id uuid,p_justificativa text)
returns text language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare v_permuta public.permutas_servico%rowtype; v_role text; v_master boolean; v_justificativa text:=nullif(pg_catalog.btrim(coalesce(p_justificativa,'')), ''); v_admin boolean:=false;
begin
  if p_ator_id is null then raise exception using errcode='22023',message='Identidade autenticada ausente.'; end if;
  select * into v_permuta from public.permutas_servico where id=p_permuta_id for update;
  if not found then raise exception using errcode='P0002',message='Permuta não encontrada.'; end if;
  select pg_catalog.lower(pg_catalog.btrim(coalesce(p.role,''))),coalesce((pg_catalog.to_jsonb(p)->>'is_master')::boolean,false) into v_role,v_master from public.policiais p where p.id=p_ator_id;
  if not found then raise exception using errcode='42501',message='Ator não autorizado.'; end if;
  v_admin:=v_role in ('oficial','master') or v_master;
  if v_permuta.status in ('AGUARDANDO_CONFIRMACAO','AGUARDANDO_ANALISE','AGUARDANDO_ESCALANTE') and p_ator_id=v_permuta.solicitante_id then
    if v_justificativa is not null and pg_catalog.char_length(v_justificativa)>3000 then raise exception using errcode='22023',message='O motivo pode ter até 3000 caracteres.'; end if;
  elsif v_permuta.status='DEFERIDA' and v_admin then
    if v_justificativa is null or pg_catalog.char_length(v_justificativa)>3000 then raise exception using errcode='22023',message='Informe justificativa administrativa de até 3000 caracteres.'; end if;
  else raise exception using errcode='40001',message='A permuta não pode ser cancelada por este usuário ou nesta situação.';
  end if;
  insert into public.permutas_servico_historico(permuta_id,ator_id,tipo_evento,estado_anterior,estado_novo,justificativa)
    values(p_permuta_id,p_ator_id,'CANCELADA',v_permuta.status,'CANCELADA',v_justificativa);
  update public.permutas_servico set status='CANCELADA',atualizada_em=pg_catalog.clock_timestamp() where id=p_permuta_id;
  return 'CANCELADA';
end;
$$;

revoke all on function public.permutas_fluxo_configurar_v1(smallint,uuid) from public,anon,authenticated,service_role;
revoke all on function public.permutas_fluxo_encaminhar_v1(uuid,uuid) from public,anon,authenticated,service_role;
revoke all on function public.permutas_fluxo_aplicar_direto_v1(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.permutas_fluxo_configurar_v1(smallint,uuid) to service_role;
grant execute on function public.permutas_fluxo_encaminhar_v1(uuid,uuid) to service_role;
grant execute on function public.permutas_fluxo_aplicar_direto_v1(uuid,uuid) to service_role;

revoke all on function public.permutas_servico_criar_v1(text,uuid,uuid,date,text,time,time,text,text) from public,anon,authenticated,service_role;
revoke all on function public.permutas_servico_confirmar_v1(uuid,uuid,date,text,time,time,text) from public,anon,authenticated,service_role;
revoke all on function public.permutas_servico_decidir_v2(uuid,uuid,boolean,boolean,text,text,text) from public,anon,authenticated,service_role;
revoke all on function public.permutas_servico_cancelar_v1(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.permutas_servico_criar_v1(text,uuid,uuid,date,text,time,time,text,text) to service_role;
grant execute on function public.permutas_servico_confirmar_v1(uuid,uuid,date,text,time,time,text) to service_role;
grant execute on function public.permutas_servico_decidir_v2(uuid,uuid,boolean,boolean,text,text,text) to service_role;
grant execute on function public.permutas_servico_cancelar_v1(uuid,uuid,text) to service_role;
commit;
