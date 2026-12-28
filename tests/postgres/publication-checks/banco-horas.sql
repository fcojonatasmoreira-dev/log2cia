-- Gate somente de leitura para as três migrations de Banco de Horas 24/12.
-- Executar com psql -X -v ON_ERROR_STOP=1; não revela linhas de policiais.
\set ON_ERROR_STOP on
BEGIN READ ONLY;
DO $gate$
DECLARE
  t oid; a smallint; b smallint;
BEGIN
  IF current_setting('server_version_num')::int <> 170006 THEN
    RAISE EXCEPTION 'BH_PUBLISH_PREFLIGHT|postgres_version_mismatch';
  END IF;
  t := to_regclass('public.banco_horas_solicitacoes');
  IF t IS NULL OR to_regclass('public.banco_horas_movimentacoes') IS NULL
     OR to_regclass('public.policiais') IS NULL THEN
    RAISE EXCEPTION 'BH_PUBLISH_PREFLIGHT|base_schema_missing';
  END IF;
  IF to_regprocedure('public.solicitar_dispensa_folga_banco_horas_v1(uuid,uuid,numeric,date,text,text,text,text)') IS NULL
     OR to_regprocedure('public.conceder_folga_banco_horas_audit_v1(uuid,text,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'BH_PUBLISH_PREFLIGHT|base_rpc_missing';
  END IF;
  IF to_regclass('storage.buckets') IS NULL OR to_regclass('storage.objects') IS NULL
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='storage.objects'::regclass) THEN
    RAISE EXCEPTION 'BH_PUBLISH_PREFLIGHT|storage_or_rls_missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role' AND rolbypassrls)
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    RAISE EXCEPTION 'BH_PUBLISH_PREFLIGHT|roles_incompatible';
  END IF;
  IF to_regclass('public.banco_horas_solicitacao_anexos') IS NULL
     OR to_regprocedure('public.banco_horas_validar_anexo_pendente_v1()') IS NULL
     OR NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id='banco-horas-comprovantes'
       AND name='banco-horas-comprovantes' AND public=false AND file_size_limit=5242880
       AND allowed_mime_types=ARRAY['application/pdf','image/jpeg','image/png']::text[])
     OR to_regclass('public.banco_horas_movimentacao_anexos') IS NOT NULL
     OR to_regclass('public.banco_horas_movimentacao_idempotencia') IS NOT NULL
     OR to_regprocedure('public.solicitar_dispensa_folga_banco_horas_idempotente_v1(uuid,numeric,date,text,text,text,text,uuid,text)') IS NOT NULL
     OR to_regprocedure('public.conceder_folga_banco_horas_idempotente_v1(uuid,text,jsonb,uuid,text)') IS NOT NULL
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.banco_horas_solicitacao_anexos'::regclass)
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.banco_horas_solicitacao_anexos'::regclass AND tgname='banco_horas_anexo_pendente_v1' AND (tgenabled<>'O' OR tgfoid<>to_regprocedure('public.banco_horas_validar_anexo_pendente_v1()')) AND NOT tgisinternal)
     OR NOT has_table_privilege('service_role','public.banco_horas_solicitacao_anexos','SELECT')
     OR NOT has_table_privilege('service_role','public.banco_horas_solicitacao_anexos','INSERT')
     OR NOT has_any_column_privilege('service_role','public.banco_horas_solicitacao_anexos','UPDATE')
     OR has_table_privilege('service_role','public.banco_horas_solicitacao_anexos','DELETE')
     OR has_table_privilege('anon','public.banco_horas_solicitacao_anexos','SELECT')
     OR has_table_privilege('authenticated','public.banco_horas_solicitacao_anexos','SELECT')
     OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.banco_horas_solicitacao_anexos'::regclass AND attname='solicitacao_id' AND atttypid='uuid'::regtype AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.banco_horas_solicitacao_anexos'::regclass AND attname='objeto_path' AND atttypid='text'::regtype AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.banco_horas_solicitacao_anexos'::regclass AND contype='f' AND confrelid='public.banco_horas_solicitacoes'::regclass AND convalidated) THEN
    RAISE EXCEPTION 'BH_PUBLISH_PREFLIGHT|legacy_infrastructure_or_new_target_mismatch';
  END IF;
  IF (SELECT prosecdef FROM pg_proc WHERE oid=to_regprocedure('public.banco_horas_validar_anexo_pendente_v1()'))
     OR NOT has_function_privilege('service_role','public.banco_horas_validar_anexo_pendente_v1()','EXECUTE')
     OR has_function_privilege('anon','public.banco_horas_validar_anexo_pendente_v1()','EXECUTE')
     OR has_function_privilege('authenticated','public.banco_horas_validar_anexo_pendente_v1()','EXECUTE') THEN
    RAISE EXCEPTION 'BH_PUBLISH_PREFLIGHT|legacy_function_acl_or_security_mismatch';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid='storage.objects'::regclass AND p.polname='banco_horas_comprovantes_deny_direct_client'
      AND (p.polpermissive OR p.polcmd<>'*'
        OR cardinality(p.polroles)<>2
        OR NOT p.polroles @> ARRAY[(SELECT oid FROM pg_roles WHERE rolname='anon'),(SELECT oid FROM pg_roles WHERE rolname='authenticated')]::oid[]
        OR regexp_replace(pg_get_expr(p.polqual,p.polrelid),'::text|[()[:space:]]','','g') IS DISTINCT FROM 'bucket_id<>''banco-horas-comprovantes'''
        OR regexp_replace(pg_get_expr(p.polwithcheck,p.polrelid),'::text|[()[:space:]]','','g') IS DISTINCT FROM 'bucket_id<>''banco-horas-comprovantes''')) THEN
    RAISE EXCEPTION 'BH_PUBLISH_PREFLIGHT|existing_storage_policy_incompatible';
  END IF;
  IF EXISTS (SELECT 1 FROM (VALUES
      ('id','uuid'::regtype),('solicitacao_id','uuid'::regtype),('objeto_path','text'::regtype),
      ('nome_arquivo','text'::regtype),('mime_type','text'::regtype),('tamanho_bytes','integer'::regtype),
      ('sha256','text'::regtype),('upload_token_expira_em','timestamp with time zone'::regtype),('estado','text'::regtype),
      ('criado_por','uuid'::regtype),('criado_em','timestamp with time zone'::regtype),('atualizado_em','timestamp with time zone'::regtype)
    ) expected(column_name,column_type)
    WHERE NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid='public.banco_horas_solicitacao_anexos'::regclass AND a.attname=expected.column_name AND a.atttypid=expected.column_type AND NOT a.attisdropped))
     OR NOT EXISTS(SELECT 1 FROM pg_index i WHERE i.indrelid='public.banco_horas_solicitacao_anexos'::regclass AND i.indisunique AND i.indpred IS NULL AND i.indnkeyatts=1 AND pg_get_indexdef(i.indexrelid,1,true)='solicitacao_id')
     OR NOT EXISTS(SELECT 1 FROM pg_index i WHERE i.indrelid='public.banco_horas_solicitacao_anexos'::regclass AND i.indisunique AND i.indpred IS NULL AND i.indnkeyatts=1 AND pg_get_indexdef(i.indexrelid,1,true)='objeto_path')
     OR NOT EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid='public.banco_horas_solicitacao_anexos'::regclass AND c.contype='p' AND c.conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.conrelid AND attname='id')]::smallint[])
     OR NOT EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid='public.banco_horas_solicitacao_anexos'::regclass AND c.contype='f' AND c.convalidated AND c.conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.conrelid AND attname='solicitacao_id')]::smallint[] AND c.confrelid='public.banco_horas_solicitacoes'::regclass AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id')]::smallint[])
     OR NOT EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid='public.banco_horas_solicitacao_anexos'::regclass AND c.contype='f' AND c.convalidated AND c.conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.conrelid AND attname='criado_por')]::smallint[] AND c.confrelid='public.policiais'::regclass AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id')]::smallint[])
     OR NOT EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid='public.banco_horas_solicitacao_anexos'::regclass AND c.contype='c' AND c.convalidated AND pg_get_constraintdef(c.oid) ILIKE '%length(nome_arquivo)%255%')
     OR NOT EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid='public.banco_horas_solicitacao_anexos'::regclass AND c.contype='c' AND c.convalidated AND pg_get_constraintdef(c.oid) ILIKE '%mime_type%application/pdf%image/jpeg%image/png%')
     OR NOT EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid='public.banco_horas_solicitacao_anexos'::regclass AND c.contype='c' AND c.convalidated AND pg_get_constraintdef(c.oid) ILIKE '%tamanho_bytes%5242880%')
     OR NOT EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid='public.banco_horas_solicitacao_anexos'::regclass AND c.contype='c' AND c.convalidated AND pg_get_constraintdef(c.oid) ILIKE '%sha256%64%')
     OR NOT EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid='public.banco_horas_solicitacao_anexos'::regclass AND c.contype='c' AND c.convalidated AND pg_get_constraintdef(c.oid) ILIKE '%estado%PENDENTE_UPLOAD%DISPONIVEL%REJEITADO%CANCELADO%') THEN
    RAISE EXCEPTION 'BH_PUBLISH_PREFLIGHT|legacy_table_contract_incompatible';
  END IF;
  SELECT attnum INTO a FROM pg_attribute WHERE attrelid=t AND attname='policial_id' AND atttypid='uuid'::regtype AND NOT attisdropped;
  SELECT attnum INTO b FROM pg_attribute WHERE attrelid=t AND attname='tipo' AND NOT attisdropped;
  IF a IS NULL OR b IS NULL OR NOT has_table_privilege('service_role',t,'SELECT')
     OR NOT has_any_column_privilege('service_role',t,'UPDATE') THEN
    RAISE EXCEPTION 'BH_PUBLISH_PREFLIGHT|request_columns_or_acl_mismatch';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid=t AND contype='f' AND convalidated
                 AND conkey=ARRAY[a]::smallint[] AND confrelid='public.policiais'::regclass) THEN
    RAISE EXCEPTION 'BH_PUBLISH_PREFLIGHT|policial_fk_missing';
  END IF;
  IF (EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=t AND attname='chave_idempotencia' AND NOT attisdropped))
       <> (EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=t AND attname='hash_idempotencia' AND NOT attisdropped)) THEN
    RAISE EXCEPTION 'BH_PUBLISH_PREFLIGHT|idempotency_columns_partial';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.banco_horas_solicitacoes'::regclass
                 AND conname='banco_horas_solicitacoes_turno_check' AND contype='c' AND convalidated) THEN
    RAISE EXCEPTION 'BH_PUBLISH_PREFLIGHT|pr27_turno_constraint_missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.banco_horas_movimentacoes'::regclass
                 AND conname='banco_horas_movimentacoes_turno_check' AND contype='c' AND convalidated) THEN
    RAISE EXCEPTION 'BH_PUBLISH_PREFLIGHT|pr27_movement_constraint_missing';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.banco_horas_solicitacoes'::regclass
             AND conname='banco_horas_solicitacoes_turno_check' AND pg_get_constraintdef(oid) NOT ILIKE '%A+B%')
     OR EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.banco_horas_movimentacoes'::regclass
             AND conname='banco_horas_movimentacoes_turno_check' AND pg_get_constraintdef(oid) NOT ILIKE '%A+B%') THEN
    RAISE EXCEPTION 'BH_PUBLISH_PREFLIGHT|pr27_flexible_turn_not_present';
  END IF;
END
$gate$;
SELECT 'BH_PUBLISH_PREFLIGHT|status=PASS|scope=base_schema,legacy_attachments,storage,rls,acl,constraints,rpcs,pr27' AS result;
ROLLBACK;
