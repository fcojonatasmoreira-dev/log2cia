-- Publicação transacional do VAR oficial a partir dos vínculos atuais.
-- Sem backfill: escalas antigas não são contabilizadas retroativamente.
create or replace function public.publicar_drso_escala_v1(p_escala_id uuid, p_usuario_id uuid)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_escala public.drso_escalas%rowtype;
  v_selecionados integer;
  v_conflitos integer;
  v_pessoa record;
begin
  if p_usuario_id is null then raise exception using errcode='22023', message='ATOR_INVALIDO'; end if;
  select * into v_escala from public.drso_escalas where id=p_escala_id for update;
  if not found or v_escala.status<>'aberta' then raise exception using errcode='P0001', message='ESCALA_NAO_ABERTA'; end if;
  select count(*) into v_selecionados from public.drso_voluntarios where escala_id=p_escala_id and status='selecionado';
  if v_selecionados <> v_escala.vagas then raise exception using errcode='P0001', message='QUANTIDADE_VAGAS_INCORRETA'; end if;
  for v_pessoa in
    select distinct coalesce(policial_id,policial_externo_id)::text as pessoa
    from public.drso_voluntarios where escala_id=p_escala_id and status='selecionado'
    order by pessoa
  loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('drso:'||v_pessoa.pessoa,0));
  end loop;
  select count(*) into v_conflitos from public.drso_voluntarios a
  join public.drso_voluntarios b on b.status='selecionado' and b.escala_id<>a.escala_id
    and (a.policial_id=b.policial_id or a.policial_externo_id=b.policial_externo_id)
  join public.drso_escalas other_e on other_e.id=b.escala_id
  where a.escala_id=p_escala_id and a.status='selecionado'
    and other_e.data_servico+other_e.horario_inicio < v_escala.data_servico+v_escala.horario_fim
      + case when v_escala.horario_fim<=v_escala.horario_inicio then interval '1 day' else interval '0 day' end
    and other_e.data_servico+other_e.horario_fim
      + case when other_e.horario_fim<=other_e.horario_inicio then interval '1 day' else interval '0 day' end
      > v_escala.data_servico+v_escala.horario_inicio;
  if v_conflitos>0 then raise exception using errcode='P0001', message='CONFLITO_SERVICO'; end if;
  -- A transição para fechado e a marcação inicial de programação são atômicas.
  -- Só marca estados ainda programáticos; resultados finais e ator já registrados são preservados.
  update public.drso_voluntarios
     set realizacao_status='PROGRAMADO', realizacao_atualizada_em=clock_timestamp(), realizacao_por=p_usuario_id
   where escala_id=p_escala_id and status='selecionado'
     and (realizacao_status='LEGADO_NAO_CONFIRMADO'
       or (realizacao_status='PROGRAMADO' and realizacao_por is null));
  update public.drso_escalas set status='fechada', fechada_em=clock_timestamp(), fechada_por=p_usuario_id where id=p_escala_id returning * into v_escala;
  return pg_catalog.to_jsonb(v_escala);
end;
$$;
revoke all on function public.publicar_drso_escala_v1(uuid,uuid) from public, anon, authenticated;
grant execute on function public.publicar_drso_escala_v1(uuid,uuid) to service_role;
