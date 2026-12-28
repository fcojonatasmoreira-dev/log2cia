\set ON_ERROR_STOP on
BEGIN READ ONLY;
SELECT current_database() AS database,
       current_user AS role,
       current_setting('server_version_num')::integer AS server_version_num,
       ssl AS tls
  FROM pg_catalog.pg_stat_ssl
 WHERE pid=pg_catalog.pg_backend_pid();
SELECT status::text AS status, count(*)::bigint AS total
  FROM public.banco_horas_solicitacoes
 GROUP BY status::text ORDER BY status::text;
DO $cutover$
BEGIN
  IF current_setting('server_version_num')::integer<>170006 THEN
    RAISE EXCEPTION 'BH_SUBMISSION_CUTOVER|postgresql_17_6_required';
  END IF;
  IF EXISTS (SELECT 1 FROM public.banco_horas_solicitacoes
      WHERE status::text IN ('pendente','em_analise','em análise')) THEN
    RAISE EXCEPTION 'BH_SUBMISSION_CUTOVER|active_requests_must_be_drained';
  END IF;
END
$cutover$;
ROLLBACK;
