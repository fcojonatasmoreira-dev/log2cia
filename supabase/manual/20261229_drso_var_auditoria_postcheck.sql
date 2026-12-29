-- Somente leitura. Confirma atomic audit schema, RLS e RPC ACLs.
WITH audit_object AS (
  SELECT c.oid, c.relrowsecurity, pg_catalog.pg_get_userbyid(c.relowner) AS owner
  FROM pg_catalog.pg_class c
  WHERE c.oid=to_regclass('public.drso_escalas_auditoria')
), rpc_objects AS (
  SELECT p.oid, p.proname, p.prosecdef, pg_catalog.pg_get_userbyid(p.proowner) AS owner
  FROM pg_catalog.pg_proc p
  WHERE p.oid IN (
    to_regprocedure('public.publicar_drso_escala_v1(uuid,uuid)'),
    to_regprocedure('public.reabrir_drso_escala_v1(uuid,uuid)')
  )
), checks AS (
  SELECT
    (SELECT count(*) FROM audit_object)=1 AS table_present,
    (SELECT relrowsecurity FROM audit_object) IS TRUE AS rls_enabled,
    (SELECT owner FROM audit_object)='postgres' AS table_owner_ok,
    NOT has_table_privilege('anon','public.drso_escalas_auditoria','SELECT')
      AND NOT has_table_privilege('authenticated','public.drso_escalas_auditoria','SELECT')
      AND NOT has_table_privilege('service_role','public.drso_escalas_auditoria','SELECT') AS table_reads_revoked,
    NOT has_table_privilege('anon','public.drso_escalas_auditoria','INSERT')
      AND NOT has_table_privilege('anon','public.drso_escalas_auditoria','UPDATE')
      AND NOT has_table_privilege('anon','public.drso_escalas_auditoria','DELETE')
      AND NOT has_table_privilege('authenticated','public.drso_escalas_auditoria','INSERT')
      AND NOT has_table_privilege('authenticated','public.drso_escalas_auditoria','UPDATE')
      AND NOT has_table_privilege('authenticated','public.drso_escalas_auditoria','DELETE')
      AND NOT has_table_privilege('service_role','public.drso_escalas_auditoria','INSERT')
      AND NOT has_table_privilege('service_role','public.drso_escalas_auditoria','UPDATE')
      AND NOT has_table_privilege('service_role','public.drso_escalas_auditoria','DELETE') AS table_writes_revoked,
    NOT has_sequence_privilege('anon','public.drso_escalas_auditoria_id_seq','USAGE')
      AND NOT has_sequence_privilege('authenticated','public.drso_escalas_auditoria_id_seq','USAGE')
      AND NOT has_sequence_privilege('service_role','public.drso_escalas_auditoria_id_seq','USAGE')
      AND NOT has_sequence_privilege('anon','public.drso_escalas_auditoria_id_seq','SELECT')
      AND NOT has_sequence_privilege('authenticated','public.drso_escalas_auditoria_id_seq','SELECT')
      AND NOT has_sequence_privilege('service_role','public.drso_escalas_auditoria_id_seq','SELECT')
      AND NOT has_sequence_privilege('anon','public.drso_escalas_auditoria_id_seq','UPDATE')
      AND NOT has_sequence_privilege('authenticated','public.drso_escalas_auditoria_id_seq','UPDATE')
      AND NOT has_sequence_privilege('service_role','public.drso_escalas_auditoria_id_seq','UPDATE') AS sequence_usage_revoked,
    (SELECT count(*) FROM rpc_objects)=2 AS both_rpcs_present,
    (SELECT count(*) FROM rpc_objects WHERE prosecdef AND owner='postgres')=2 AS rpc_definer_owner_ok,
    (SELECT count(*) FROM pg_catalog.pg_proc p
      WHERE p.oid=to_regprocedure('public.drso_auditar_transicao_escala_v1()')
        AND p.prosecdef AND pg_catalog.pg_get_userbyid(p.proowner)='postgres')=1 AS trigger_function_owner_ok,
    EXISTS (SELECT 1 FROM pg_catalog.pg_trigger t
            WHERE t.tgrelid=to_regclass('public.drso_escalas')
              AND t.tgname='drso_escalas_auditoria_estado_trg'
              AND t.tgenabled='O' AND NOT t.tgisinternal) AS transition_trigger_enabled,
    has_function_privilege('service_role','public.publicar_drso_escala_v1(uuid,uuid)','EXECUTE')
      AND has_function_privilege('service_role','public.reabrir_drso_escala_v1(uuid,uuid)','EXECUTE') AS service_role_exec_ok,
    NOT has_function_privilege('anon','public.publicar_drso_escala_v1(uuid,uuid)','EXECUTE')
      AND NOT has_function_privilege('authenticated','public.publicar_drso_escala_v1(uuid,uuid)','EXECUTE')
      AND NOT has_function_privilege('anon','public.reabrir_drso_escala_v1(uuid,uuid)','EXECUTE')
      AND NOT has_function_privilege('authenticated','public.reabrir_drso_escala_v1(uuid,uuid)','EXECUTE') AS client_exec_revoked,
    EXISTS (SELECT 1 FROM pg_catalog.pg_constraint c
            WHERE c.conrelid=to_regclass('public.drso_escalas_auditoria')
              AND c.conname='drso_escalas_auditoria_transicao_ck') AS transition_check_present
)
SELECT CASE WHEN table_present AND rls_enabled AND table_owner_ok AND table_reads_revoked
                  AND table_writes_revoked AND sequence_usage_revoked
                  AND both_rpcs_present AND rpc_definer_owner_ok AND trigger_function_owner_ok
                  AND transition_trigger_enabled AND service_role_exec_ok
                  AND client_exec_revoked AND transition_check_present
            THEN 'DRSO_VAR_AUDIT_POSTCHECK|status=PASS|mode=read_only'
            ELSE 'DRSO_VAR_AUDIT_POSTCHECK|status=FAIL|mode=read_only' END AS result,
       table_present, rls_enabled, table_owner_ok, table_reads_revoked, table_writes_revoked, sequence_usage_revoked,
       both_rpcs_present, rpc_definer_owner_ok, trigger_function_owner_ok, transition_trigger_enabled, service_role_exec_ok,
       client_exec_revoked, transition_check_present
FROM checks;
