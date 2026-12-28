-- Estende a proteção de repetição a solicitações pessoais e comprovantes.
-- Não altera a contabilização nem os registros legados.
begin;

do $$
declare
  v_tabela oid := pg_catalog.to_regclass('public.banco_horas_solicitacoes');
begin
  if v_tabela is null then raise exception 'Pré-condição ausente: public.banco_horas_solicitacoes.'; end if;
  if not exists (select 1 from pg_catalog.pg_attribute where attrelid=v_tabela and attname='policial_id' and atttypid='uuid'::regtype and not attisdropped)
     or not exists (select 1 from pg_catalog.pg_attribute where attrelid=v_tabela and attname='tipo' and not attisdropped) then
    raise exception 'Pré-condição incompatível: policial_id UUID e tipo devem existir.';
  end if;
  if exists (select 1 from pg_catalog.pg_attribute where attrelid=v_tabela and attname='chave_idempotencia' and not attisdropped)
     <> exists (select 1 from pg_catalog.pg_attribute where attrelid=v_tabela and attname='hash_idempotencia' and not attisdropped) then
    raise exception 'Revisão manual: somente uma coluna de idempotência existe.';
  end if;
end;
$$;

alter table public.banco_horas_solicitacoes
  add column if not exists chave_idempotencia uuid,
  add column if not exists hash_idempotencia text;

alter table public.banco_horas_solicitacoes
  drop constraint if exists banco_horas_solicitacoes_idempotencia_somente_inclusao_check;

do $$
begin
  if not exists (select 1 from pg_catalog.pg_constraint where conrelid='public.banco_horas_solicitacoes'::regclass and conname='banco_horas_solicitacoes_idempotencia_pareada_check') then
    alter table public.banco_horas_solicitacoes add constraint banco_horas_solicitacoes_idempotencia_pareada_check
      check ((chave_idempotencia is null) = (hash_idempotencia is null));
  end if;
  if not exists (select 1 from pg_catalog.pg_constraint where conrelid='public.banco_horas_solicitacoes'::regclass and conname='banco_horas_solicitacoes_hash_idempotencia_formato_check') then
    alter table public.banco_horas_solicitacoes add constraint banco_horas_solicitacoes_hash_idempotencia_formato_check
      check (hash_idempotencia is null or hash_idempotencia ~ '^[0-9a-f]{64}$');
  end if;
end;
$$;

create unique index if not exists banco_horas_solicitacoes_idempotencia_uidx
  on public.banco_horas_solicitacoes (policial_id, chave_idempotencia)
  where chave_idempotencia is not null;

do $$
begin
  if pg_catalog.to_regprocedure('public.solicitar_dispensa_folga_banco_horas_v1(uuid,uuid,numeric,date,text,text,text,text)') is null then
    raise exception 'Pré-condição ausente: RPC de dispensa com folga individual.';
  end if;
end;
$$;

create function public.solicitar_dispensa_folga_banco_horas_idempotente_v1(
  p_actor_id uuid,p_horas_solicitadas numeric,p_data_servico date,p_turno text,
  p_turno_descricao text,p_justificativa text,p_numero_ocorrencia text,
  p_chave_idempotencia uuid,p_hash_idempotencia text
) returns public.banco_horas_solicitacoes
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare v_existente public.banco_horas_solicitacoes; v_nova public.banco_horas_solicitacoes;
begin
  if p_actor_id is null or p_chave_idempotencia is null or p_hash_idempotencia is null or p_hash_idempotencia !~ '^[0-9a-f]{64}$' then
    raise exception using errcode='22023',message='IDEMPOTENCIA_INVALIDA';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('bh-request:'||p_actor_id::text||':'||p_chave_idempotencia::text,0));
  select * into v_existente from public.banco_horas_solicitacoes
   where policial_id=p_actor_id and chave_idempotencia=p_chave_idempotencia for update;
  if found then
    if v_existente.hash_idempotencia is distinct from p_hash_idempotencia then
      raise exception using errcode='23505',message='IDEMPOTENCY_KEY_REUSED';
    end if;
    return v_existente;
  end if;
  v_nova:=public.solicitar_dispensa_folga_banco_horas_v1(
    p_actor_id,null,p_horas_solicitadas,p_data_servico,p_turno,p_turno_descricao,p_justificativa,p_numero_ocorrencia);
  update public.banco_horas_solicitacoes set chave_idempotencia=p_chave_idempotencia,hash_idempotencia=p_hash_idempotencia
   where id=v_nova.id returning * into v_nova;
  return v_nova;
end;
$$;
alter function public.solicitar_dispensa_folga_banco_horas_idempotente_v1(uuid,numeric,date,text,text,text,text,uuid,text) owner to postgres;
revoke all on function public.solicitar_dispensa_folga_banco_horas_idempotente_v1(uuid,numeric,date,text,text,text,text,uuid,text) from public,anon,authenticated;
grant execute on function public.solicitar_dispensa_folga_banco_horas_idempotente_v1(uuid,numeric,date,text,text,text,text,uuid,text) to service_role;

commit;
