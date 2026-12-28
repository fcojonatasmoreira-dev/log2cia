do $$
declare a public.banco_horas_solicitacoes; b public.banco_horas_solicitacoes;
begin
  a:=public.solicitar_dispensa_folga_banco_horas_idempotente_v1(
    '10000000-0000-4000-8000-000000000001',12,date '2026-02-01','A',null,'fixture idempotency','LIVRO 1',
    '50000000-0000-4000-8000-000000000021',repeat('b',64));
  b:=public.solicitar_dispensa_folga_banco_horas_idempotente_v1(
    '10000000-0000-4000-8000-000000000001',12,date '2026-02-01','A',null,'fixture idempotency','LIVRO 1',
    '50000000-0000-4000-8000-000000000021',repeat('b',64));
  if a.id is distinct from b.id or (select count(*) from public.banco_horas_solicitacoes where chave_idempotencia='50000000-0000-4000-8000-000000000021')<>1 then
    raise exception 'ASSERT_IDEMPOTENT_RPC_DUPLICATED';
  end if;
  begin
    perform public.solicitar_dispensa_folga_banco_horas_idempotente_v1(
      '10000000-0000-4000-8000-000000000001',12,date '2026-02-01','A',null,'different','LIVRO 1',
      '50000000-0000-4000-8000-000000000021',repeat('c',64));
    raise exception 'ASSERT_IDEMPOTENCY_CONTENT_NOT_BOUND';
  exception when unique_violation then if sqlerrm='ASSERT_IDEMPOTENCY_CONTENT_NOT_BOUND' then raise; end if; end;
end $$;
select 'BH_IDEMPOTENCY|status=PASS|repeat=single_request|different_payload=rejected';
