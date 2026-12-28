BEGIN READ ONLY;
DO $assert$
DECLARE
  v_function oid := 'public.banco_horas_validar_anexo_pendente_v1()'::regprocedure;
BEGIN
  IF NOT EXISTS (
       SELECT 1 FROM public.banco_horas_solicitacoes s
       JOIN public.banco_horas_solicitacao_anexos a ON a.solicitacao_id=s.id
       WHERE s.id='20000000-0000-4000-8000-000000000003'
         AND s.tipo='folga' AND s.status='pendente'
         AND a.id='40000000-0000-4000-8000-000000000003'
         AND a.estado='DISPONIVEL' AND a.mime_type='application/pdf'
         AND EXISTS (SELECT 1 FROM storage.objects o
                     WHERE o.id='60000000-0000-4000-8000-000000000003'
                       AND o.bucket_id='banco-horas-comprovantes' AND o.name=a.objeto_path)
     ) THEN RAISE EXCEPTION 'BH_FOLGA_ATTACHMENT_LINK|failed'; END IF;
  IF (SELECT count(*) FROM public.banco_horas_solicitacoes WHERE id='20000000-0000-4000-8000-000000000003')<>1
     OR (SELECT count(*) FROM public.banco_horas_solicitacao_anexos WHERE solicitacao_id='20000000-0000-4000-8000-000000000003')<>1
     OR NOT EXISTS (SELECT 1 FROM public.banco_horas_solicitacao_anexos WHERE solicitacao_id='20000000-0000-4000-8000-000000000001' AND estado='DISPONIVEL') THEN
    RAISE EXCEPTION 'BH_FOLGA_ATTACHMENT_LINK|duplicate_or_legacy_link_changed';
  END IF;
  IF (SELECT prosecdef FROM pg_proc WHERE oid=v_function)
     OR pg_get_userbyid((SELECT proowner FROM pg_proc WHERE oid=v_function))<>'postgres'
     OR NOT has_function_privilege('service_role',v_function,'EXECUTE')
     OR has_function_privilege('anon',v_function,'EXECUTE')
     OR has_function_privilege('authenticated',v_function,'EXECUTE')
     OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.banco_horas_solicitacao_anexos'::regclass
                    AND tgname='banco_horas_anexo_pendente_v1' AND tgenabled='O'
                    AND tgfoid=v_function AND NOT tgisinternal)
     OR NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id='banco-horas-comprovantes' AND NOT public)
     OR NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid='storage.objects'::regclass
                    AND polname='banco_horas_comprovantes_deny_direct_client' AND NOT polpermissive) THEN
    RAISE EXCEPTION 'BH_FOLGA_ATTACHMENT_LINK|security_or_storage_regressed|owner=%|definer=%|service_exec=%|anon_exec=%|auth_exec=%|trigger=%|private_bucket=%|restrictive_policy=%',
      pg_get_userbyid((SELECT proowner FROM pg_proc WHERE oid=v_function)),
      (SELECT prosecdef FROM pg_proc WHERE oid=v_function),
      has_function_privilege('service_role',v_function,'EXECUTE'),
      has_function_privilege('anon',v_function,'EXECUTE'),
      has_function_privilege('authenticated',v_function,'EXECUTE'),
      EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.banco_horas_solicitacao_anexos'::regclass AND tgname='banco_horas_anexo_pendente_v1' AND tgenabled='O' AND tgfoid=v_function AND NOT tgisinternal),
      EXISTS(SELECT 1 FROM storage.buckets WHERE id='banco-horas-comprovantes' AND NOT public),
      EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='storage.objects'::regclass AND polname='banco_horas_comprovantes_deny_direct_client' AND NOT polpermissive);
  END IF;
  IF EXISTS (SELECT 1 FROM public.banco_horas_movimentacoes) THEN
    RAISE EXCEPTION 'BH_FOLGA_ATTACHMENT_LINK|ledger_changed';
  END IF;
END
$assert$;
SELECT 'BH_FOLGA_ATTACHMENT_HOTFIX|status=PASS|folga=pending|single_request=single_link|storage_link=verified|legacy=inclusion_preserved|ledger=unchanged' AS result;
ROLLBACK;
