-- Checagem curta de locks para M6, a executar na sessão aprovada imediatamente
-- antes da migration. Não revela PID, usuário, query ou dado médico.
-- Um lock novo pode surgir após esta consulta; M6 conserva lock_timeout=5s.

\set ON_ERROR_STOP on

BEGIN TRANSACTION READ ONLY;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '5s';

WITH targets(schema_name, relation_name) AS (
  VALUES
    ('public', 'licencas_registros'),
    ('public', 'licencas_dados_restritos'),
    ('public', 'licencas_eventos'),
    ('public', 'licencas_periodos'),
    ('public', 'licencas_pericias'),
    ('public', 'licencas_anexos'),
    ('public', 'notificacoes_internas'),
    ('public', 'policiais')
), resolved AS (
  SELECT t.schema_name, t.relation_name, c.oid AS relation_oid
  FROM targets t
  LEFT JOIN pg_catalog.pg_namespace n ON n.nspname = t.schema_name
  LEFT JOIN pg_catalog.pg_class c ON c.relnamespace = n.oid AND c.relname = t.relation_name
)
SELECT r.schema_name,
       r.relation_name,
       r.relation_oid IS NOT NULL AS relation_exists,
       l.mode AS lock_mode,
       coalesce(l.granted, false) AS lock_granted,
       count(l.locktype) AS lock_count
FROM resolved r
LEFT JOIN pg_catalog.pg_locks l
  ON l.relation = r.relation_oid
 AND l.pid IS DISTINCT FROM pg_catalog.pg_backend_pid()
GROUP BY r.schema_name, r.relation_name, r.relation_oid, l.mode, l.granted
ORDER BY r.schema_name, r.relation_name, l.mode NULLS FIRST, l.granted;

ROLLBACK;
