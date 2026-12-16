-- Log2CIA — preflight somente leitura para Licenças e Atestados.
-- Destinado exclusivamente a psql, após aprovação explícita de acesso ao alvo.
-- Não aplicar migrations a partir deste arquivo.
-- Todos os resultados são metadados ou contagens agregadas; não lista pessoas,
-- identificadores de registros, conteúdo clínico, paths de Storage ou segredos.

\set ON_ERROR_STOP on

BEGIN TRANSACTION READ ONLY;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '5s';

-- Identidade observável da conexão. O operador ainda deve comparar o hostname
-- conferido fora do psql com o project-ref aprovado; o catálogo não prova isso.
SELECT current_database() AS database_name,
       current_setting('server_version_num') AS server_version_num,
       current_setting('transaction_read_only') AS read_only,
       inet_server_addr()::text AS server_address,
       inet_server_port() AS server_port,
       (SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname = current_user) AS effective_role_is_superuser,
       (SELECT rolbypassrls FROM pg_catalog.pg_roles WHERE rolname = current_user) AS effective_role_bypasses_rls;

-- Ledger opcional do Supabase CLI; migrations manuais podem não aparecer nele.
SELECT pg_catalog.to_regclass('supabase_migrations.schema_migrations') IS NOT NULL AS supabase_migration_ledger_exists
\gset
SELECT EXISTS (
  SELECT 1 FROM pg_catalog.pg_attribute
  WHERE attrelid = pg_catalog.to_regclass('supabase_migrations.schema_migrations')
    AND attname = 'version' AND atttypid IN ('text'::regtype, 'varchar'::regtype)
    AND attnum > 0 AND NOT attisdropped
) AS supabase_ledger_has_version_column
\gset
SELECT EXISTS (
  SELECT 1 FROM pg_catalog.pg_attribute
  WHERE attrelid = pg_catalog.to_regclass('supabase_migrations.schema_migrations')
    AND attname = 'name' AND atttypid IN ('text'::regtype, 'varchar'::regtype)
    AND attnum > 0 AND NOT attisdropped
) AS supabase_ledger_has_name_column
\gset
\if :supabase_migration_ledger_exists
\if :supabase_ledger_has_version_column
\if :supabase_ledger_has_name_column
SELECT count(*) FILTER (WHERE name ILIKE '%licencas%' AND version LIKE '20261130%') AS base_ledger_entries,
       count(*) FILTER (WHERE name ILIKE '%licencas%' AND version LIKE '20261202%') AS december_2_ledger_entries,
       count(*) FILTER (WHERE name ILIKE '%licencas%' AND version LIKE '20261203%') AS december_3_ledger_entries,
       count(*) FILTER (WHERE name ILIKE '%licencas%' AND version LIKE '20261204%') AS december_4_ledger_entries,
       count(*) FILTER (WHERE name ILIKE '%licencas%' AND version LIKE '20261208%') AS december_8_ledger_entries
FROM supabase_migrations.schema_migrations;
\else
\echo 'Ledger sem coluna name textual; consultar apenas por procedimento aprovado, sem misturar migrations de outros módulos.'
\endif
\else
\echo 'Ledger encontrado sem coluna version conhecida; revisar seu schema antes de consultá-lo.'
\endif
\else
\echo 'Ledger padrão ausente; histórico de migrations manuais deve ser confirmado pelo catálogo e pelo registro operacional.'
\endif

-- Presença e segurança das relações médicas, central e Storage.
SELECT n.nspname AS schema_name, c.relname AS object_name,
       CASE c.relkind WHEN 'r' THEN 'table' WHEN 'p' THEN 'partitioned_table'
         WHEN 'v' THEN 'view' WHEN 'm' THEN 'materialized_view' ELSE c.relkind::text END AS object_kind,
       CASE WHEN owner_role.rolname IN ('postgres', 'supabase_admin', 'service_role', 'authenticator', 'authenticated', 'anon')
         THEN owner_role.rolname ELSE 'other_role' END AS owner_class,
       owner_role.rolsuper AS owner_is_superuser,
       owner_role.rolbypassrls AS owner_bypasses_rls,
       c.relrowsecurity AS rls_enabled,
       c.relforcerowsecurity AS force_rls
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_roles owner_role ON owner_role.oid = c.relowner
WHERE (n.nspname = 'public' AND (c.relname LIKE 'licencas_%' OR c.relname = 'notificacoes_internas'))
   OR (n.nspname = 'storage' AND c.relname IN ('buckets', 'objects'))
ORDER BY n.nspname, c.relname;

-- Colunas reais, tipo, nulabilidade e expressão de geração dos objetos relevantes.
SELECT n.nspname AS schema_name, c.relname AS table_name, a.attname AS column_name,
       pg_catalog.format_type(a.atttypid, a.atttypmod) AS data_type,
       a.attnotnull AS not_null,
       CASE a.attgenerated WHEN 's' THEN 'stored' WHEN 'v' THEN 'virtual' ELSE 'not_generated' END AS generated_kind,
       CASE WHEN a.attgenerated <> '' THEN md5(pg_catalog.pg_get_expr(d.adbin, d.adrelid)) END AS generated_expression_fingerprint
FROM pg_catalog.pg_attribute a
JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
WHERE a.attnum > 0 AND NOT a.attisdropped
  AND ((n.nspname = 'public' AND (c.relname LIKE 'licencas_%' OR c.relname = 'notificacoes_internas'))
    OR (n.nspname = 'storage' AND c.relname IN ('buckets', 'objects')))
ORDER BY n.nspname, c.relname, a.attnum;

-- Constraints: definição e validação; não consulta conteúdo médico.
SELECT n.nspname AS schema_name, c.relname AS table_name, con.conname AS constraint_name,
       con.contype AS constraint_type, con.convalidated AS validated,
       CASE WHEN con.contype = 'c' THEN position('ESTADO_ALTERADO' IN pg_catalog.pg_get_constraintdef(con.oid, true)) > 0 END AS includes_estado_alterado,
       md5(pg_catalog.pg_get_constraintdef(con.oid, true)) AS definition_fingerprint
FROM pg_catalog.pg_constraint con
JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND (c.relname LIKE 'licencas_%' OR c.relname = 'notificacoes_internas')
ORDER BY c.relname, con.conname;

-- RPCs v1/v2/v3, owner, SECURITY DEFINER, search_path e privilégios efetivos.
SELECT p.oid::regprocedure::text AS signature,
       CASE WHEN owner_role.rolname IN ('postgres', 'supabase_admin', 'service_role', 'authenticator', 'authenticated', 'anon')
         THEN owner_role.rolname ELSE 'other_role' END AS owner_class,
       owner_role.rolsuper AS owner_is_superuser,
       owner_role.rolbypassrls AS owner_bypasses_rls,
       p.prosecdef AS security_definer,
       coalesce(p.proconfig, ARRAY[]::text[]) @> ARRAY['search_path=pg_catalog, pg_temp']::text[] AS fixed_search_path_ok,
       cardinality(coalesce(p.proconfig, ARRAY[]::text[])) AS function_setting_count,
       (SELECT count(*) FROM unnest(coalesce(p.proconfig, ARRAY[]::text[])) AS setting(value)
        WHERE setting.value <> 'search_path=pg_catalog, pg_temp') AS other_function_setting_count,
       md5(coalesce(array_to_string(p.proconfig, E'\n'), '')) AS function_settings_fingerprint,
       CASE WHEN p.proname = 'licencas_operar_v1' THEN
         position('pericia_agendar_v2' IN pg_catalog.pg_get_functiondef(p.oid)) > 0
         AND position('pericia_evento_v2' IN pg_catalog.pg_get_functiondef(p.oid)) > 0 END AS v1_has_pericia_v2_actions,
       CASE WHEN p.proname = 'licencas_operar_v1' THEN
         position('v_master_admin_operation' IN pg_catalog.lower(pg_catalog.pg_get_functiondef(p.oid))) > 0 END AS v1_has_master_admin_guard,
       CASE WHEN p.proname = 'licencas_operar_v1' THEN
         position('anexo_url_emitida' IN pg_catalog.lower(pg_catalog.pg_get_functiondef(p.oid))) > 0 END AS v1_has_attachment_audit_action,
       CASE WHEN p.proname = 'licencas_operar_v2' THEN
         position('licencas_operar_v1' IN pg_catalog.pg_get_functiondef(p.oid)) > 0 END AS v2_delegates_to_v1,
       CASE WHEN p.proname = 'licencas_operar_v3' THEN
         position('licencas_operar_v2' IN pg_catalog.pg_get_functiondef(p.oid)) > 0 END AS v3_delegates_to_v2,
       CASE WHEN anon.oid IS NULL THEN NULL ELSE pg_catalog.has_function_privilege(anon.oid, p.oid, 'EXECUTE') END AS anon_execute,
       CASE WHEN authn.oid IS NULL THEN NULL ELSE pg_catalog.has_function_privilege(authn.oid, p.oid, 'EXECUTE') END AS authenticated_execute,
       CASE WHEN svc.oid IS NULL THEN NULL ELSE pg_catalog.has_function_privilege(svc.oid, p.oid, 'EXECUTE') END AS service_role_execute,
       bool_or(acl.grantee = 0 AND acl.privilege_type = 'EXECUTE') AS public_execute_grant,
       bool_or(acl.grantee = owner_role.oid AND acl.privilege_type = 'EXECUTE') AS owner_execute_grant,
       bool_or(acl.grantee <> 0 AND acl.grantee NOT IN (p.proowner, coalesce(svc.oid, 0))
         AND acl.privilege_type = 'EXECUTE') AS other_explicit_execute_grant
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
LEFT JOIN pg_catalog.pg_roles anon ON anon.rolname = 'anon'
LEFT JOIN pg_catalog.pg_roles authn ON authn.rolname = 'authenticated'
LEFT JOIN pg_catalog.pg_roles svc ON svc.rolname = 'service_role'
JOIN pg_catalog.pg_roles owner_role ON owner_role.oid = p.proowner
LEFT JOIN LATERAL pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) acl ON true
WHERE n.nspname = 'public' AND p.proname IN ('licencas_operar_v1', 'licencas_operar_v2', 'licencas_operar_v3', 'licencas_notificacoes_evento_v1')
GROUP BY p.oid, owner_role.oid, owner_role.rolname, owner_role.rolsuper,
         owner_role.rolbypassrls, anon.oid, authn.oid, svc.oid
ORDER BY p.proname;

-- Policies/RLS e triggers relevantes, incluindo ações e funções chamadas.
SELECT schemaname, tablename, policyname, permissive, cmd,
       cardinality(roles) AS policy_role_count,
       (SELECT bool_and(role_name IN ('anon', 'authenticated', 'service_role', 'public'))
        FROM unnest(roles) AS policy_role(role_name)) AS all_policy_roles_are_standard,
       qual IS NOT NULL AS has_using_expression,
       md5(coalesce(qual, '')) AS using_expression_fingerprint,
       CASE WHEN policyname = 'licencas_medicas_sem_acesso_direto'
         THEN coalesce(qual, '') ~* 'bucket_id.*<>.*licencas-medicas' END AS expected_storage_using_shape,
       with_check IS NOT NULL AS has_check_expression,
       md5(coalesce(with_check, '')) AS check_expression_fingerprint,
       CASE WHEN policyname = 'licencas_medicas_sem_acesso_direto'
         THEN coalesce(with_check, '') ~* 'bucket_id.*<>.*licencas-medicas' END AS expected_storage_check_shape
FROM pg_catalog.pg_policies
WHERE (schemaname = 'public' AND (tablename LIKE 'licencas_%' OR tablename = 'notificacoes_internas'))
   OR (schemaname = 'storage' AND tablename = 'objects')
ORDER BY schemaname, tablename, policyname;

SELECT n.nspname AS schema_name, c.relname AS table_name, t.tgname AS trigger_name,
       t.tgenabled AS enabled_state, p.proname AS trigger_function,
       md5(pg_catalog.pg_get_triggerdef(t.oid, true)) AS definition_fingerprint
FROM pg_catalog.pg_trigger t
JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
WHERE NOT t.tgisinternal
  AND ((n.nspname = 'public' AND (c.relname LIKE 'licencas_%' OR c.relname = 'notificacoes_internas'))
    OR (n.nspname = 'storage' AND c.relname = 'objects'))
ORDER BY n.nspname, c.relname, t.tgname;

-- Grants de tabela, em forma efetiva, para as roles de aplicação existentes.
SELECT n.nspname AS schema_name, c.relname AS table_name, r.rolname AS role_name,
       has_table_privilege(r.oid, c.oid, 'SELECT') AS can_select,
       has_table_privilege(r.oid, c.oid, 'INSERT') AS can_insert,
       has_table_privilege(r.oid, c.oid, 'UPDATE') AS can_update,
       has_table_privilege(r.oid, c.oid, 'DELETE') AS can_delete,
       has_table_privilege(r.oid, c.oid, 'TRUNCATE') AS can_truncate
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN pg_catalog.pg_roles r
WHERE r.rolname IN ('anon', 'authenticated', 'service_role')
  AND ((n.nspname = 'public' AND (c.relname LIKE 'licencas_%' OR c.relname = 'notificacoes_internas'))
    OR (n.nspname = 'storage' AND c.relname = 'objects'))
ORDER BY n.nspname, c.relname, r.rolname;

-- Pré-condições da migration-base: service_role e estado do bucket/policy.
SELECT rolname, rolsuper, rolbypassrls FROM pg_catalog.pg_roles
WHERE rolname IN ('anon', 'authenticated', 'service_role') ORDER BY rolname;

SELECT pg_catalog.to_regclass('storage.buckets') IS NOT NULL AS storage_buckets_exists,
       pg_catalog.to_regclass('storage.objects') IS NOT NULL AS storage_objects_exists,
       pg_catalog.to_regclass('public.notificacoes_internas') IS NOT NULL AS notification_center_exists,
       pg_catalog.to_regclass('public.licencas_registros') IS NOT NULL AS medical_schema_exists
\gset

SELECT count(*) = 5 AS has_bucket_columns
FROM pg_catalog.pg_attribute a
WHERE a.attrelid = pg_catalog.to_regclass('storage.buckets')
  AND a.attname IN ('id', 'name', 'public', 'file_size_limit', 'allowed_mime_types')
  AND a.attnum > 0 AND NOT a.attisdropped
\gset
\if :storage_buckets_exists
\if :has_bucket_columns
SELECT count(*) AS medical_bucket_count,
       count(*) FILTER (WHERE public IS TRUE) AS public_bucket_count,
       count(*) FILTER (WHERE file_size_limit IS DISTINCT FROM 5242880) AS other_size_limit_count,
       count(*) FILTER (WHERE name IS DISTINCT FROM 'licencas-medicas'
         OR allowed_mime_types IS DISTINCT FROM ARRAY['application/pdf', 'image/jpeg', 'image/png']::text[]) AS bucket_metadata_mismatch_count
FROM storage.buckets WHERE id = 'licencas-medicas';
\else
\echo 'storage.buckets sem as colunas esperadas; revisar versão/compatibilidade do Storage.'
\endif
\else
\echo 'storage.buckets ausente; precondição da migration-base não atendida.'
\endif

SELECT count(*) = 1 AS has_storage_bucket_id
FROM pg_catalog.pg_attribute a
WHERE a.attrelid = pg_catalog.to_regclass('storage.objects')
  AND a.attname = 'bucket_id' AND a.attnum > 0 AND NOT a.attisdropped
\gset
\if :storage_objects_exists
\if :has_storage_bucket_id
SELECT count(*) AS medical_storage_object_count
FROM storage.objects WHERE bucket_id = 'licencas-medicas';
\else
\echo 'storage.objects sem bucket_id; revisar versão/compatibilidade do Storage.'
\endif
\else
\echo 'storage.objects ausente; precondição da migration-base não atendida.'
\endif

-- Dados agregados para a v2 de 08/12. Executar somente se as três colunas
-- antigas estiverem presentes; compara a informação que será descartada e
-- recriada como generated com a fórmula aprovada. Nenhum valor individual sai.
SELECT count(*) = 6 AS has_legacy_medical_data_columns
FROM pg_catalog.pg_attribute a
WHERE a.attrelid = pg_catalog.to_regclass('public.licencas_registros')
  AND a.attname IN ('data_emissao', 'data_inicio', 'dias_prescritos', 'data_fim', 'retorno_previsto', 'categoria')
  AND a.attnum > 0 AND NOT a.attisdropped
\gset
SELECT (
  EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid = pg_catalog.to_regclass('public.licencas_registros') AND attname = 'tipo_documental' AND attnum > 0 AND NOT attisdropped)
  OR pg_catalog.to_regprocedure('public.licencas_operar_v2(text,uuid,jsonb)') IS NOT NULL
  OR pg_catalog.to_regclass('public.licencas_exclusoes') IS NOT NULL
) AS medical_v2_present_or_partial
\gset
\if :has_legacy_medical_data_columns
\if :medical_v2_present_or_partial
\echo 'Schema v2 presente/parcial; agregado legado omitido para não sinalizar como incompatíveis os comparecimentos sem período médico.'
\else
SELECT count(*) AS row_count,
       count(*) FILTER (WHERE data_fim IS DISTINCT FROM data_inicio + (dias_prescritos - 1)) AS end_date_mismatch_count,
       count(*) FILTER (WHERE retorno_previsto IS DISTINCT FROM data_inicio + dias_prescritos) AS return_date_mismatch_count,
       count(*) FILTER (WHERE categoria IS DISTINCT FROM CASE WHEN dias_prescritos <= 3 THEN 'ATESTADO' ELSE 'LTS' END) AS category_mismatch_count,
       count(*) FILTER (WHERE data_emissao IS NULL OR data_inicio IS NULL OR dias_prescritos NOT BETWEEN 1 AND 365) AS invalid_medical_period_count
FROM public.licencas_registros;
\endif
\else
\echo 'Colunas legadas ausentes ou schema não confirmado; não executar o agregado da v2.'
\endif

-- Integridade agregada dos campos restritos. Só executar se a relação e as
-- colunas existirem; não seleciona, imprime ou agrupa conteúdo clínico.
SELECT count(*) = 3 AS has_restricted_medical_columns
FROM pg_catalog.pg_attribute a
WHERE a.attrelid = pg_catalog.to_regclass('public.licencas_dados_restritos')
  AND a.attname IN ('medico_nome', 'crm_uf', 'registro_id')
  AND a.attnum > 0 AND NOT a.attisdropped
\gset
\if :has_restricted_medical_columns
SELECT count(*) AS restricted_rows,
       count(*) FILTER (WHERE (medico_nome IS NULL) <> (crm_uf IS NULL)) AS professional_pair_issue_count,
       count(*) FILTER (WHERE medico_nome IS NOT NULL AND (char_length(btrim(medico_nome)) NOT BETWEEN 1 AND 180 OR crm_uf !~ '^[0-9]{1,12}/[A-Z]{2}$')) AS professional_format_issue_count
FROM public.licencas_dados_restritos;
\else
\echo 'Tabela/colunas de dados restritos não encontradas; validar estado do schema antes de continuar.'
\endif

-- Alterações relevantes desde o snapshot PostgreSQL de 10/12/2026 13:47:35 UTC.
-- Emite somente contagens; não retorna valores, IDs ou timestamps individuais.
SELECT count(*) = 8 AS has_snapshot_audit_columns
FROM (VALUES
  (pg_catalog.to_regclass('public.licencas_registros'), 'criado_em'),
  (pg_catalog.to_regclass('public.licencas_registros'), 'atualizado_em'),
  (pg_catalog.to_regclass('public.licencas_dados_restritos'), 'atualizado_em'),
  (pg_catalog.to_regclass('public.licencas_periodos'), 'criado_em'),
  (pg_catalog.to_regclass('public.licencas_pericias'), 'criado_em'),
  (pg_catalog.to_regclass('public.licencas_eventos'), 'criado_em'),
  (pg_catalog.to_regclass('public.licencas_anexos'), 'criado_em'),
  (pg_catalog.to_regclass('public.licencas_anexos'), 'validado_em')
) expected(relid, attname)
JOIN pg_catalog.pg_attribute a ON a.attrelid = expected.relid
  AND a.attname = expected.attname AND a.attnum > 0 AND NOT a.attisdropped
\gset
\if :has_snapshot_audit_columns
SELECT
  (SELECT count(*) FROM public.licencas_registros
    WHERE criado_em > timestamptz '2026-12-10 13:47:35+00') AS records_created_after_snapshot,
  (SELECT count(*) FROM public.licencas_registros
    WHERE atualizado_em > timestamptz '2026-12-10 13:47:35+00') AS records_updated_after_snapshot,
  (SELECT count(*) FROM public.licencas_dados_restritos
    WHERE atualizado_em > timestamptz '2026-12-10 13:47:35+00') AS restricted_rows_updated_after_snapshot,
  (SELECT count(*) FROM public.licencas_periodos
    WHERE criado_em > timestamptz '2026-12-10 13:47:35+00') AS periods_created_after_snapshot,
  (SELECT count(*) FROM public.licencas_pericias
    WHERE criado_em > timestamptz '2026-12-10 13:47:35+00') AS exams_created_after_snapshot,
  (SELECT count(*) FROM public.licencas_eventos
    WHERE criado_em > timestamptz '2026-12-10 13:47:35+00') AS events_created_after_snapshot,
  (SELECT count(*) FROM public.licencas_anexos
    WHERE criado_em > timestamptz '2026-12-10 13:47:35+00'
       OR validado_em > timestamptz '2026-12-10 13:47:35+00') AS attachments_created_or_validated_after_snapshot;
\else
\echo 'Colunas de auditoria para comparação temporal ausentes; mudança desde snapshot não confirmada.'
\endif

SELECT count(*) = 2 AS has_license_notification_columns
FROM (VALUES
  (pg_catalog.to_regclass('public.notificacoes_internas'), 'licenca_registro_id'),
  (pg_catalog.to_regclass('public.notificacoes_internas'), 'criado_em')
) expected(relid, attname)
JOIN pg_catalog.pg_attribute a ON a.attrelid = expected.relid
  AND a.attname = expected.attname AND a.attnum > 0 AND NOT a.attisdropped
\gset
\if :has_license_notification_columns
SELECT count(*) AS license_notifications_created_after_snapshot
FROM public.notificacoes_internas
WHERE licenca_registro_id IS NOT NULL
  AND criado_em > timestamptz '2026-12-10 13:47:35+00';
\else
\echo 'Colunas de notificações médicas ausentes; notificações desde snapshot não confirmadas.'
\endif

-- Tipos legados fora da whitelist da migration 04/12. Executar somente se a
-- integração ainda NÃO existir (colunas/triggers/índice ausentes); se já existir,
-- a migration está aplicada ou parcial e a contagem não é critério de reaplicação.
SELECT count(*) = 3 AS has_legacy_notification_columns
FROM pg_catalog.pg_attribute a
WHERE a.attrelid = pg_catalog.to_regclass('public.notificacoes_internas')
  AND a.attname IN ('tipo', 'permuta_id', 'banco_horas_solicitacao_id')
  AND a.attnum > 0 AND NOT a.attisdropped
\gset
\if :has_legacy_notification_columns
SELECT (
  EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid = pg_catalog.to_regclass('public.notificacoes_internas') AND attname IN ('licenca_registro_id', 'licenca_evento_id') AND attnum > 0 AND NOT attisdropped)
  OR pg_catalog.to_regprocedure('public.licencas_notificacoes_evento_v1()') IS NOT NULL
  OR pg_catalog.to_regclass('public.notificacoes_internas_licenca_evento_idx') IS NOT NULL
  OR EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = pg_catalog.to_regclass('public.notificacoes_internas') AND conname IN ('notificacoes_internas_referencia_licenca_consistente_check', 'notificacoes_internas_referencia_tipo_check'))
  OR EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid = pg_catalog.to_regclass('public.licencas_eventos') AND tgname = 'licencas_notificacoes_evento_v1' AND NOT tgisinternal)
) AS notification_integration_present_or_partial
\gset
\if :notification_integration_present_or_partial
\echo 'Integração de notificações presente/parcial; agregado legado omitido. Inspecionar estado e não reaplicar.'
\else
SELECT count(*) AS total_notification_rows,
       count(*) FILTER (WHERE tipo IS NULL OR tipo NOT IN (
         'PERMUTA_RECEBIDA','PERMUTA_AGUARDANDO_ANALISE','PERMUTA_DEFERIDA','PERMUTA_INDEFERIDA','PERMUTA_CANCELADA',
         'BANCO_HORAS_NOVA','BANCO_HORAS_DEFERIDA','BANCO_HORAS_INDEFERIDA',
         'PERMUTA_ESCALA_APLICADA','PERMUTA_ESCALA_REABERTA','PERMUTA_ESCALA_REVISAO_CONCLUIDA'
       )) AS type_outside_migration_whitelist_count,
       count(*) FILTER (WHERE num_nonnulls(permuta_id, banco_horas_solicitacao_id) <> 1) AS invalid_legacy_reference_count
FROM public.notificacoes_internas;
\endif
\else
\echo 'Colunas da central ausentes; validar pré-condições e não aplicar migration de notificações.'
\endif

-- Relação dos índices da central para validar nome, unicidade, predicado e
-- definição do índice de idempotência exigido pela migration de notificações.
SELECT idx.relname AS index_name, i.indisunique AS is_unique, i.indisvalid AS is_valid,
       i.indisready AS is_ready, md5(pg_catalog.pg_get_indexdef(i.indexrelid)) AS definition_fingerprint,
       CASE WHEN i.indpred IS NOT NULL THEN md5(pg_catalog.pg_get_expr(i.indpred, i.indrelid)) END AS predicate_fingerprint
FROM pg_catalog.pg_index i
JOIN pg_catalog.pg_class tbl ON tbl.oid = i.indrelid
JOIN pg_catalog.pg_namespace n ON n.oid = tbl.relnamespace
JOIN pg_catalog.pg_class idx ON idx.oid = i.indexrelid
WHERE n.nspname = 'public' AND tbl.relname = 'notificacoes_internas'
ORDER BY idx.relname;

-- Dependências externas das três colunas que a v2 remove/recria.
-- Qualquer dependência de view, índice, expressão ou função requer análise
-- antes de executar DROP COLUMN; não executar com resultado inesperado.
SELECT source_att.attname AS source_column,
       CASE WHEN dependent_class.oid IS NOT NULL THEN 'relation'
            WHEN dependent_proc.oid IS NOT NULL THEN 'function'
            ELSE 'other_catalog_object' END AS dependent_kind,
       dep.deptype AS dependency_type,
       count(*) AS dependency_count
FROM pg_catalog.pg_depend dep
JOIN pg_catalog.pg_class src ON src.oid = dep.refobjid
JOIN pg_catalog.pg_namespace src_ns ON src_ns.oid = src.relnamespace
JOIN pg_catalog.pg_attribute source_att ON source_att.attrelid = src.oid AND source_att.attnum = dep.refobjsubid
LEFT JOIN pg_catalog.pg_class dependent_class ON dependent_class.oid = dep.objid
LEFT JOIN pg_catalog.pg_proc dependent_proc ON dependent_proc.oid = dep.objid
WHERE src_ns.nspname = 'public' AND src.relname = 'licencas_registros'
  AND source_att.attname IN ('data_fim', 'retorno_previsto', 'categoria')
  AND dep.deptype <> 'i'
GROUP BY source_att.attname, dependent_kind, dep.deptype
ORDER BY source_att.attname, dependent_kind, dep.deptype;

-- Locks externos: modo/concessão e contagens por relação, sem PID, query ou
-- usuário. A transação não bloqueia as tabelas-alvo; exclui seu próprio PID.
SELECT n.nspname AS schema_name,
       c.relname AS relation_name,
       l.mode AS lock_mode,
       coalesce(l.granted, false) AS lock_granted,
       count(l.locktype) AS lock_count
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
LEFT JOIN pg_catalog.pg_locks l
  ON l.relation = c.oid
 AND l.pid IS DISTINCT FROM pg_catalog.pg_backend_pid()
WHERE ((n.nspname = 'public' AND (c.relname LIKE 'licencas_%' OR c.relname = 'notificacoes_internas'))
    OR (n.nspname = 'storage' AND c.relname IN ('buckets', 'objects')))
GROUP BY n.nspname, c.relname, l.mode, l.granted
ORDER BY n.nspname, c.relname, l.mode NULLS FIRST, l.granted;

ROLLBACK;
