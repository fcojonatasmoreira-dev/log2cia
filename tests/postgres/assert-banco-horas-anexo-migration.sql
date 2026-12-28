DO $$
DECLARE v_acl_diff record;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM storage.buckets WHERE id='banco-horas-comprovantes' AND name='banco-horas-comprovantes' AND public=false AND file_size_limit=5242880 AND allowed_mime_types=ARRAY['application/pdf','image/jpeg','image/png']::text[]) THEN RAISE EXCEPTION 'ASSERT_PRIVATE_BUCKET_CONFIG_PRESERVED'; END IF;
  IF (SELECT count(*) FROM public.banco_horas_solicitacao_anexos)<>1 OR NOT EXISTS(SELECT 1 FROM public.banco_horas_solicitacao_anexos WHERE id='40000000-0000-4000-8000-000000000001' AND solicitacao_id='20000000-0000-4000-8000-000000000001' AND objeto_path='20000000-0000-4000-8000-000000000001/legacy.pdf' AND estado='DISPONIVEL') THEN RAISE EXCEPTION 'ASSERT_LEGACY_ATTACHMENT_LINK_PRESERVED'; END IF;
  IF (SELECT count(*) FROM storage.objects WHERE id='60000000-0000-4000-8000-000000000001' AND bucket_id='banco-horas-comprovantes' AND name='20000000-0000-4000-8000-000000000001/legacy.pdf')<>1 THEN RAISE EXCEPTION 'ASSERT_LEGACY_STORAGE_OBJECT_PRESERVED'; END IF;
  IF pg_get_functiondef('public.banco_horas_validar_anexo_pendente_v1()'::regprocedure) NOT LIKE '%BH_LEGACY_SENTINEL%' THEN RAISE EXCEPTION 'ASSERT_LEGACY_FUNCTION_REPLACED'; END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.banco_horas_solicitacao_anexos'::regclass AND tgname='banco_horas_anexo_pendente_v1' AND tgenabled='O' AND tgfoid='public.banco_horas_validar_anexo_pendente_v1()'::regprocedure AND NOT tgisinternal) THEN RAISE EXCEPTION 'ASSERT_VALIDATION_TRIGGER_NOT_INSTALLED'; END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='public.banco_horas_solicitacao_anexos'::regclass AND polname='bh_fixture_existing_attachment_policy') OR NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='storage.objects'::regclass AND polname='bh_fixture_existing_storage_policy') THEN RAISE EXCEPTION 'ASSERT_EXISTING_POLICIES_PRESERVED'; END IF;
  IF NOT has_table_privilege('service_role','public.banco_horas_solicitacao_anexos','SELECT') OR NOT has_table_privilege('service_role','public.banco_horas_solicitacao_anexos','INSERT') OR NOT has_any_column_privilege('service_role','public.banco_horas_solicitacao_anexos','UPDATE') OR has_table_privilege('service_role','public.banco_horas_solicitacao_anexos','DELETE') THEN RAISE EXCEPTION 'ASSERT_EXISTING_ACL_EFFECTIVE_ACCESS'; END IF;
  WITH acl_after AS (
    SELECT object_name,role_name,'TABLE'::text AS scope,privilege_type,
           has_table_privilege(role_name,object_name,privilege_type) AS granted
    FROM (VALUES ('public.banco_horas_solicitacao_anexos'),('storage.objects')) objects(object_name)
    CROSS JOIN (VALUES ('anon'),('authenticated'),('service_role')) roles(role_name)
    CROSS JOIN (VALUES ('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE'),('REFERENCES'),('TRIGGER')) privileges(privilege_type)
    UNION ALL
    SELECT object_name,role_name,'COLUMN:'||a.attname,privilege_type,
           has_column_privilege(role_name,object_name,a.attname,privilege_type)
    FROM (VALUES ('public.banco_horas_solicitacao_anexos'),('storage.objects')) objects(object_name)
    CROSS JOIN (VALUES ('anon'),('authenticated'),('service_role')) roles(role_name)
    JOIN pg_catalog.pg_class c ON c.oid=to_regclass(objects.object_name)
    JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
    CROSS JOIN (VALUES ('SELECT'),('INSERT'),('UPDATE'),('REFERENCES')) privileges(privilege_type)
    UNION ALL
    SELECT 'public.banco_horas_validar_anexo_pendente_v1()',role_name,'FUNCTION','EXECUTE',
           has_function_privilege(role_name,'public.banco_horas_validar_anexo_pendente_v1()','EXECUTE')
    FROM (VALUES ('anon'),('authenticated'),('service_role')) roles(role_name)
  )
  SELECT coalesce(baseline_acl.object_name,post_acl.object_name) AS object_name,
         coalesce(baseline_acl.role_name,post_acl.role_name) AS role_name,
         coalesce(baseline_acl.scope,post_acl.scope) AS scope,
         coalesce(baseline_acl.privilege_type,post_acl.privilege_type) AS privilege_type,
         baseline_acl.granted AS before_granted,post_acl.granted AS after_granted
    INTO v_acl_diff
    FROM public.bh_fixture_acl_baseline baseline_acl
    FULL JOIN acl_after post_acl USING(object_name,role_name,scope,privilege_type)
   WHERE baseline_acl.granted IS DISTINCT FROM post_acl.granted
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'ASSERT_EFFECTIVE_ACL_CHANGED|object=%|role=%|scope=%|privilege=%|before=%|after=%',v_acl_diff.object_name,v_acl_diff.role_name,v_acl_diff.scope,v_acl_diff.privilege_type,v_acl_diff.before_granted,v_acl_diff.after_granted;
  END IF;
  IF NOT has_function_privilege('service_role','public.banco_horas_validar_anexo_pendente_v1()','EXECUTE') OR has_function_privilege('anon','public.banco_horas_validar_anexo_pendente_v1()','EXECUTE') OR has_function_privilege('authenticated','public.banco_horas_validar_anexo_pendente_v1()','EXECUTE') THEN RAISE EXCEPTION 'ASSERT_EXISTING_FUNCTION_ACL_PRESERVED'; END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='storage.objects'::regclass AND polname='banco_horas_comprovantes_deny_direct_client' AND NOT polpermissive) THEN RAISE EXCEPTION 'ASSERT_RESTRICTIVE_STORAGE_POLICY'; END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_policy p WHERE p.polrelid='storage.objects'::regclass AND p.polname='banco_horas_comprovantes_deny_direct_client' AND cardinality(p.polroles)=2 AND p.polroles @> ARRAY[(SELECT oid FROM pg_roles WHERE rolname='anon'),(SELECT oid FROM pg_roles WHERE rolname='authenticated')]::oid[] AND regexp_replace(pg_get_expr(p.polqual,p.polrelid),'::text|[()[:space:]]','','g')='bucket_id<>''banco-horas-comprovantes''' AND regexp_replace(pg_get_expr(p.polwithcheck,p.polrelid),'::text|[()[:space:]]','','g')='bucket_id<>''banco-horas-comprovantes''') THEN RAISE EXCEPTION 'ASSERT_RESTRICTIVE_STORAGE_POLICY_SEMANTICS'; END IF;
  INSERT INTO public.banco_horas_solicitacao_anexos(solicitacao_id,objeto_path,nome_arquivo,mime_type,tamanho_bytes,sha256,criado_por)
  VALUES('20000000-0000-4000-8000-000000000004','fixture/new.pdf','new.pdf','application/pdf',8,repeat('b',64),'10000000-0000-4000-8000-000000000001');
  BEGIN
    INSERT INTO public.banco_horas_solicitacao_anexos(solicitacao_id,objeto_path,nome_arquivo,mime_type,tamanho_bytes,sha256,criado_por)
    VALUES('20000000-0000-4000-8000-000000000002','fixture/dispensa.pdf','dispensa.pdf','application/pdf',8,repeat('c',64),'10000000-0000-4000-8000-000000000001');
    RAISE EXCEPTION 'ASSERT_NON_ATTACHMENT_REQUEST_ALLOWED';
  EXCEPTION WHEN check_violation THEN IF SQLERRM='ASSERT_NON_ATTACHMENT_REQUEST_ALLOWED' THEN RAISE; END IF; END;
END $$;
SELECT 'BH_ATTACHMENT_LEGACY_UPGRADE|status=PASS|links=preserved|storage_metadata=preserved|function=preserved|policies=preserved|acl=preserved|bucket=unchanged|new_upload=accepted|invalid_request=rejected';
