-- Somente leitura. Exige o schema DRSO e a RPC de publicação já instalada;
-- recusa objetos-alvo preexistentes para evitar substituição acidental.
WITH checks AS (
  SELECT
    to_regclass('public.drso_escalas') IS NOT NULL AS escalas_present,
    to_regclass('public.drso_voluntarios') IS NOT NULL AS volunteers_present,
    to_regprocedure('public.publicar_drso_escala_v1(uuid,uuid)') IS NOT NULL AS publish_rpc_present,
    to_regrole('service_role') IS NOT NULL AS service_role_present,
    to_regrole('anon') IS NOT NULL AS anon_role_present,
    to_regrole('authenticated') IS NOT NULL AS authenticated_role_present,
    to_regclass('public.drso_escalas_auditoria') IS NULL AS audit_table_absent,
    to_regprocedure('public.reabrir_drso_escala_v1(uuid,uuid)') IS NULL AS reopen_rpc_absent,
    to_regprocedure('public.drso_auditar_transicao_escala_v1()') IS NULL AS audit_trigger_function_absent,
    (SELECT count(*) FROM pg_catalog.pg_attribute a
     WHERE a.attrelid=to_regclass('public.drso_escalas') AND a.attnum>0 AND NOT a.attisdropped
       AND ((a.attname='status' AND a.atttypid='text'::regtype)
         OR (a.attname='fechada_em' AND a.atttypid='timestamptz'::regtype)
         OR (a.attname='fechada_por' AND a.atttypid='uuid'::regtype)))=3 AS close_columns_match
)
SELECT CASE WHEN escalas_present AND volunteers_present AND publish_rpc_present AND service_role_present
                  AND anon_role_present AND authenticated_role_present
                  AND audit_table_absent AND reopen_rpc_absent AND audit_trigger_function_absent AND close_columns_match
            THEN 'DRSO_VAR_AUDIT_PREFLIGHT|status=PASS|mode=read_only'
            ELSE 'DRSO_VAR_AUDIT_PREFLIGHT|status=FAIL|mode=read_only' END AS result,
       escalas_present, volunteers_present, publish_rpc_present, service_role_present,
       anon_role_present, authenticated_role_present, audit_table_absent, reopen_rpc_absent,
       audit_trigger_function_absent, close_columns_match
FROM checks;
