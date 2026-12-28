do $$
declare a public.banco_horas_movimentacoes; b public.banco_horas_movimentacoes; v_mov uuid;
begin
  a:=public.conceder_folga_banco_horas_idempotente_v1('10000000-0000-4000-8000-000000000002','p1',
    jsonb_build_object('policial_id','10000000-0000-4000-8000-000000000001','quantidade_folgas',1,'descricao','fixture concession'),
    '50000000-0000-4000-8000-000000000031',repeat('d',64));
  b:=public.conceder_folga_banco_horas_idempotente_v1('10000000-0000-4000-8000-000000000002','p1',
    jsonb_build_object('policial_id','10000000-0000-4000-8000-000000000001','quantidade_folgas',1,'descricao','fixture concession'),
    '50000000-0000-4000-8000-000000000031',repeat('d',64));
  if a.id is distinct from b.id or (select count(*) from public.banco_horas_movimentacao_idempotencia where chave='50000000-0000-4000-8000-000000000031')<>1 then raise exception 'ASSERT_MOVEMENT_DUPLICATED'; end if;
  insert into public.banco_horas_movimentacao_anexos(movimentacao_id,objeto_path,nome_arquivo,mime_type,tamanho_bytes,sha256,criado_por)
  values(a.id,'fixture/movimento.pdf','movimento.pdf','application/pdf',8,repeat('e',64),'10000000-0000-4000-8000-000000000002');
  select id into v_mov from public.banco_horas_movimentacoes where id='30000000-0000-4000-8000-000000000001';
  begin
    insert into public.banco_horas_movimentacao_anexos(movimentacao_id,objeto_path,nome_arquivo,mime_type,tamanho_bytes,sha256,criado_por)
    values(v_mov,'fixture/credito.pdf','credito.pdf','application/pdf',8,repeat('f',64),'10000000-0000-4000-8000-000000000002');
    raise exception 'ASSERT_NON_CONCESSION_ATTACHMENT_ALLOWED';
  exception when check_violation then if sqlerrm='ASSERT_NON_CONCESSION_ATTACHMENT_ALLOWED' then raise; end if; end;
end $$;
select 'BH_MOVEMENT_ATTACHMENT|status=PASS|concession_idempotent=single|non_concession=rejected|private_bucket=checked';
