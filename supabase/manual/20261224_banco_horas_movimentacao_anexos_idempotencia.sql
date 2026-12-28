-- Comprovante privado e idempotência da concessão administrativa de folga.
-- Aplicar depois de 20261224_banco_horas_anexos_folga.sql e da migration de
-- idempotência de solicitações. Não altera o saldo nem a RPC contábil existente.
begin;

do $$
begin
  if to_regclass('public.banco_horas_movimentacoes') is null
     or to_regclass('public.banco_horas_solicitacoes') is null
     or to_regprocedure('public.conceder_folga_banco_horas_audit_v1(uuid,text,jsonb)') is null then
    raise exception 'Pré-condição ausente: Banco de Horas e RPC auditável de concessão de folga.';
  end if;
  if not exists(select 1 from storage.buckets where id='banco-horas-comprovantes' and public=false) then
    raise exception 'Pré-condição insegura: bucket privado de comprovantes não está instalado.';
  end if;
  if to_regclass('public.banco_horas_movimentacao_anexos') is not null
     or to_regclass('public.banco_horas_movimentacao_idempotencia') is not null then
    raise exception 'Revisão manual: estrutura de anexos ou idempotência de movimentações já existe.';
  end if;
end;
$$;

create table public.banco_horas_movimentacao_anexos (
  id uuid primary key default gen_random_uuid(),
  movimentacao_id uuid not null references public.banco_horas_movimentacoes(id) on delete restrict,
  objeto_path text not null unique,
  nome_arquivo text not null check(length(nome_arquivo) between 1 and 255),
  mime_type text not null check(mime_type in ('application/pdf','image/jpeg','image/png')),
  tamanho_bytes integer not null check(tamanho_bytes between 1 and 5242880),
  sha256 text not null check(sha256 ~ '^[0-9a-f]{64}$'),
  upload_token_expira_em timestamptz,
  estado text not null default 'PENDENTE_UPLOAD' check(estado in ('PENDENTE_UPLOAD','DISPONIVEL','REJEITADO','CANCELADO')),
  criado_por uuid not null references public.policiais(id) on delete restrict,
  criado_em timestamptz not null default now(), atualizado_em timestamptz not null default now(),
  constraint banco_horas_movimentacao_anexo_unico unique(movimentacao_id)
);

create function public.banco_horas_validar_anexo_movimentacao_v1()
returns trigger language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare v_tipo text;
begin
  if tg_op='UPDATE' then new.upload_token_expira_em:=greatest(old.upload_token_expira_em,new.upload_token_expira_em); end if;
  if tg_op='UPDATE' and new.movimentacao_id is not distinct from old.movimentacao_id
     and not (new.estado in ('PENDENTE_UPLOAD','DISPONIVEL') and old.estado is distinct from new.estado)
     and not (new.estado='PENDENTE_UPLOAD' and old.estado='PENDENTE_UPLOAD' and new.upload_token_expira_em is distinct from old.upload_token_expira_em) then return new; end if;
  select tipo into v_tipo from public.banco_horas_movimentacoes where id=new.movimentacao_id for update;
  if not found or v_tipo is distinct from 'concessao_folga' then
    raise exception using errcode='23514',message='ANEXO_MOVIMENTACAO_NAO_E_CONCESSAO_FOLGA';
  end if;
  return new;
end;
$$;
alter function public.banco_horas_validar_anexo_movimentacao_v1() owner to postgres;
revoke all on function public.banco_horas_validar_anexo_movimentacao_v1() from public,anon,authenticated;
grant execute on function public.banco_horas_validar_anexo_movimentacao_v1() to service_role;
create trigger banco_horas_movimentacao_anexo_validar_v1 before insert or update
on public.banco_horas_movimentacao_anexos for each row execute function public.banco_horas_validar_anexo_movimentacao_v1();
alter table public.banco_horas_movimentacao_anexos enable row level security;
revoke all on public.banco_horas_movimentacao_anexos from public,anon,authenticated,service_role;
grant select,insert on public.banco_horas_movimentacao_anexos to service_role;
grant update(objeto_path,nome_arquivo,mime_type,tamanho_bytes,sha256,estado,atualizado_em,upload_token_expira_em) on public.banco_horas_movimentacao_anexos to service_role;

create table public.banco_horas_movimentacao_idempotencia (
  ator_id uuid not null references public.policiais(id) on delete restrict,
  chave uuid not null,
  hash text not null check(hash ~ '^[0-9a-f]{64}$'),
  movimentacao_id uuid not null unique references public.banco_horas_movimentacoes(id) on delete restrict,
  criado_em timestamptz not null default now(),
  primary key(ator_id,chave)
);
alter table public.banco_horas_movimentacao_idempotencia enable row level security;
revoke all on public.banco_horas_movimentacao_idempotencia from public,anon,authenticated,service_role;
grant select,insert on public.banco_horas_movimentacao_idempotencia to service_role;

create function public.conceder_folga_banco_horas_idempotente_v1(
  p_actor_id uuid,p_actor_role text,p_payload jsonb,p_chave uuid,p_hash text
) returns public.banco_horas_movimentacoes
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare v_map public.banco_horas_movimentacao_idempotencia; v_mov public.banco_horas_movimentacoes;
begin
  if p_actor_id is null or p_chave is null or p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then raise exception using errcode='22023',message='IDEMPOTENCIA_INVALIDA'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('bh-mov:'||p_actor_id::text||':'||p_chave::text,0));
  select * into v_map from public.banco_horas_movimentacao_idempotencia where ator_id=p_actor_id and chave=p_chave for update;
  if found then
    if v_map.hash is distinct from p_hash then raise exception using errcode='23505',message='IDEMPOTENCY_KEY_REUSED'; end if;
    select * into v_mov from public.banco_horas_movimentacoes where id=v_map.movimentacao_id;
    if not found then raise exception 'IDEMPOTENCY_MOVEMENT_MISSING'; end if;
    return v_mov;
  end if;
  v_mov:=public.conceder_folga_banco_horas_audit_v1(p_actor_id,p_actor_role,p_payload);
  insert into public.banco_horas_movimentacao_idempotencia(ator_id,chave,hash,movimentacao_id) values(p_actor_id,p_chave,p_hash,v_mov.id);
  return v_mov;
end;
$$;
alter function public.conceder_folga_banco_horas_idempotente_v1(uuid,text,jsonb,uuid,text) owner to postgres;
revoke all on function public.conceder_folga_banco_horas_idempotente_v1(uuid,text,jsonb,uuid,text) from public,anon,authenticated;
grant execute on function public.conceder_folga_banco_horas_idempotente_v1(uuid,text,jsonb,uuid,text) to service_role;

commit;
