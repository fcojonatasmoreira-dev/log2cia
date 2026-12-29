#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
readonly ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)"
readonly TESTS="$ROOT/tests/postgres"
readonly ENGINE="$(command -v podman || command -v docker || true)"
[[ -n "$ENGINE" ]] || { echo 'RUNNER_FAIL|reason=container_engine_missing' >&2; exit 2; }
"$ENGINE" image inspect postgres:17.6 >/dev/null 2>&1 || { echo 'RUNNER_FAIL|reason=postgres_17_6_image_not_cached' >&2; exit 2; }
readonly NAME="log2cia-drso-var-lifecycle-$(od -An -N6 -tx1 /dev/urandom | tr -d ' \n')"
started=0
cleanup(){ if ((started)); then "$ENGINE" rm -f -v "$NAME" >/dev/null 2>&1 || true; fi; }
trap cleanup EXIT INT TERM

"$ENGINE" run -d --pull=never --name "$NAME" --network none \
  --tmpfs /pgdata:rw,noexec,nosuid,nodev,size=512m \
  -e PGDATA=/pgdata -e POSTGRES_DB=drso_fixture -e POSTGRES_HOST_AUTH_METHOD=trust \
  postgres:17.6 >/dev/null
started=1
for _ in $(seq 1 60); do "$ENGINE" exec "$NAME" pg_isready -q -U postgres -d drso_fixture && break; sleep 1; done
version="$("$ENGINE" exec "$NAME" psql -X -U postgres -d drso_fixture -Atqc 'show server_version_num')"
[[ "$version" == 170006 ]] || { echo 'RUNNER_FAIL|reason=postgres_version_mismatch' >&2; exit 3; }

apply_sql(){ "$ENGINE" exec -i "$NAME" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -f - < "$1"; }
apply_sql "$TESTS/fixture-drso-disponibilidades.sql" >/dev/null
apply_sql "$ROOT/supabase/manual/20261224_drso_publicacao_preflight.sql" >/dev/null
apply_sql "$ROOT/supabase/manual/20261224_drso_disponibilidades.sql" >/dev/null
apply_sql "$ROOT/supabase/manual/20261229_drso_prevar_preflight.sql" >/dev/null
apply_sql "$ROOT/supabase/manual/20261229_drso_prevar_fechamento.sql" >/dev/null
"$ENGINE" exec "$NAME" psql -X -U postgres -d drso_fixture -v ON_ERROR_STOP=1 -c "INSERT INTO public.drso_voluntarios(escala_id,policial_id,status) VALUES ('20000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','selecionado'); UPDATE public.drso_escalas SET status='fechada',fechada_em='2026-12-01 09:15:00+00',fechada_por='10000000-0000-4000-8000-000000000001' WHERE id='20000000-0000-4000-8000-000000000004'; INSERT INTO public.drso_escalas(id,data_servico,horario_inicio,horario_fim,vagas) VALUES ('20000000-0000-4000-8000-000000000007',date '2042-01-10',time '06:00',time '12:00',1),('20000000-0000-4000-8000-000000000008',date '2043-01-10',time '06:00',time '12:00',1); INSERT INTO public.drso_voluntarios(escala_id,policial_id,status) VALUES ('20000000-0000-4000-8000-000000000007','10000000-0000-4000-8000-000000000002','selecionado'),('20000000-0000-4000-8000-000000000008','10000000-0000-4000-8000-000000000001','selecionado'); UPDATE public.drso_escalas SET status='fechada',fechada_em='2026-12-02 09:15:00+00',fechada_por='10000000-0000-4000-8000-000000000001' WHERE id='20000000-0000-4000-8000-000000000008'; UPDATE public.drso_escalas SET status='fechada' WHERE id='20000000-0000-4000-8000-000000000007';" >/dev/null
apply_sql "$ROOT/supabase/manual/20261229_drso_var_auditoria_preflight.sql"
apply_sql "$ROOT/supabase/manual/20261229_drso_var_auditoria.sql" >/dev/null
apply_sql "$ROOT/supabase/manual/20261229_drso_var_auditoria_postcheck.sql"
apply_sql "$TESTS/assert-drso-var-lifecycle.sql"
apply_sql "$TESTS/assert-drso-var-audit-atomicity.sql"
echo 'DRSO_VAR_LIFECYCLE_INTEGRATION|status=PASS|postgresql=17.6|network=none|pgdata=tmpfs'
