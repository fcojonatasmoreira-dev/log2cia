#!/usr/bin/env bash
set -euo pipefail
umask 077

root="$(cd "$(dirname "$0")/../.." && pwd)"
container="log2cia-bh-folgas-test-$RANDOM-$$"
test_migration="$(mktemp /dev/shm/log2cia-bh-folgas-migration.XXXXXX.sql)"
race_a_err="$(mktemp /dev/shm/log2cia-bh-folgas-race-a.XXXXXX.log)"
race_b_err="$(mktemp /dev/shm/log2cia-bh-folgas-race-b.XXXXXX.log)"
cleanup() {
  podman rm -f "$container" >/dev/null 2>&1 || true
  rm -f "$test_migration" "$race_a_err" "$race_b_err"
}
trap cleanup EXIT

python3 - "$root/supabase/manual/20261221_banco_horas_folgas_individuais_reservas.sql" "$test_migration" <<'PY'
from pathlib import Path
import sys

source = Path(sys.argv[1]).read_text()
target = """  IF md5(pg_catalog.pg_get_functiondef(v_v3)) <> 'ec67a6fc6d08b9a29c6b563cc5698a88'
     OR md5(pg_catalog.pg_get_functiondef(v_v2)) <> 'f16208a015f3d33c2a1f43ff3f07c8ee' THEN
    RAISE EXCEPTION 'BH_FOLGAS_RPC_FINGERPRINT_MISMATCH';
  END IF;"""
replacement = """  IF pg_catalog.pg_get_functiondef(v_v3) IS NULL OR pg_catalog.pg_get_functiondef(v_v2) IS NULL THEN
    RAISE EXCEPTION 'BH_FOLGAS_TEST_RPC_MISSING';
  END IF;"""
if source.count(target) != 1:
    raise SystemExit('BH_FOLGAS_TEST_FAILED|condition=fingerprint_guard_not_found_once')
Path(sys.argv[2]).write_text(source.replace(target, replacement, 1))
PY

podman run --detach --name "$container" --network none \
  --tmpfs /dev/shm:rw,size=512m,mode=1777 \
  --env POSTGRES_PASSWORD=bh-folgas-synthetic-only \
  --env PGDATA=/dev/shm/pgdata \
  docker.io/library/postgres:17.6 >/dev/null

ready=0
for _ in $(seq 1 60); do
  if podman exec "$container" pg_isready -U postgres -d postgres >/dev/null 2>&1; then ready=1; break; fi
  sleep 1
done
[[ "$ready" == 1 ]] || { echo 'BH_FOLGAS_TEST_FAILED|condition=postgres_not_ready'; exit 1; }

version="$(podman exec "$container" psql -U postgres -d postgres -Atqc 'show server_version_num')"
network="$(podman inspect --format '{{.HostConfig.NetworkMode}}' "$container")"
pgdata="$(podman inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$container" | sed -n 's/^PGDATA=//p')"
published="$(podman port "$container")"
filesystem="$(podman exec "$container" sh -c 'df -T "$PGDATA" | tail -n 1 | tr -s " " | cut -d " " -f2')"
[[ "$version" == 170006 && "$network" == none && "$pgdata" == /dev/shm/pgdata && "$filesystem" == tmpfs && -z "$published" ]] || {
  echo 'BH_FOLGAS_TEST_FAILED|condition=isolation_or_postgres_version'; exit 1;
}

podman exec "$container" createdb -U postgres log2cia_bh_folgas_test
podman exec -i "$container" psql -U postgres -d log2cia_bh_folgas_test -v ON_ERROR_STOP=1 < "$root/tests/postgres/fixture-banco-horas-folgas-individuais.sql" >/dev/null
podman exec -i "$container" psql -U postgres -d log2cia_bh_folgas_test -v ON_ERROR_STOP=1 < "$root/supabase/manual/20261221_banco_horas_dispensa_aplicacao_escala.sql" >/dev/null
podman exec -i "$container" psql -U postgres -d log2cia_bh_folgas_test -v ON_ERROR_STOP=1 < "$test_migration" >/dev/null
podman exec -i "$container" psql -U postgres -d log2cia_bh_folgas_test -v ON_ERROR_STOP=1 < "$root/tests/postgres/assert-banco-horas-folgas-individuais.sql"

race_grant_id='30000000-0000-4000-8000-000000000099'
podman exec "$container" psql -U postgres -d log2cia_bh_folgas_test -v ON_ERROR_STOP=1 -c \
  "INSERT INTO public.banco_horas_movimentacoes(id,policial_id,tipo,horas,quantidade_folgas,descricao,registrado_por) VALUES ('$race_grant_id','10000000-0000-4000-8000-000000000003','concessao_folga',0,1,'Corrida sintética','10000000-0000-4000-8000-000000000002')" >/dev/null
race_unit_id="$(podman exec "$container" psql -U postgres -d log2cia_bh_folgas_test -Atqc \
  "SELECT id FROM public.banco_horas_folgas_unidades WHERE origem_movimentacao_uuid='$race_grant_id'")"
[[ -n "$race_unit_id" ]] || { echo 'BH_FOLGAS_TEST_FAILED|condition=race_unit_missing'; exit 1; }

race_sql_a="BEGIN; SELECT public.solicitar_dispensa_folga_banco_horas_v1('10000000-0000-4000-8000-000000000003','$race_unit_id',12,'2026-12-28','A',NULL,'corrida sintética A',NULL); SELECT pg_catalog.pg_sleep(1); COMMIT"
race_sql_b="SELECT public.solicitar_dispensa_folga_banco_horas_v1('10000000-0000-4000-8000-000000000003','$race_unit_id',12,'2026-12-29','B',NULL,'corrida sintética B',NULL)"
set +e
podman exec "$container" psql -U postgres -d log2cia_bh_folgas_test -v ON_ERROR_STOP=1 -c "$race_sql_a" >/dev/null 2>"$race_a_err" &
race_a_pid=$!
sleep 0.2
podman exec "$container" psql -U postgres -d log2cia_bh_folgas_test -v ON_ERROR_STOP=1 -c "$race_sql_b" >/dev/null 2>"$race_b_err" &
race_b_pid=$!
wait "$race_a_pid"; race_a_status=$?
wait "$race_b_pid"; race_b_status=$?
set -e
if [[ "$race_a_status" != 0 || "$race_b_status" == 0 ]] || ! rg -q 'FOLGA_INDISPONIVEL' "$race_b_err"; then
  echo 'BH_FOLGAS_TEST_FAILED|condition=concurrent_single_unit_reservation'; exit 1
fi

echo 'BH_FOLGAS_POSTGRES17|status=PASS|sequence=dispensa_aplicacao+folgas_individuais|legacy_balance=preserved|concurrency=one_reservation|network=none|pgdata=tmpfs'
