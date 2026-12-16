#!/usr/bin/env bash
set -euo pipefail

container="${1:?Informe um container PostgreSQL 17.6 descartável já iniciado}"
root="$(cd "$(dirname "$0")/../.." && pwd)"
image="$(podman inspect --format '{{.Config.Image}}' "$container")"
network="$(podman inspect --format '{{.HostConfig.NetworkMode}}' "$container")"
pgdata="$(podman inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$container" | sed -n 's/^PGDATA=//p')"
published="$(podman port "$container")"

[[ "$image" == "docker.io/library/postgres:17.6" ]] || { echo 'AUDIT_TEST_FAILED|condition=image_mismatch'; exit 1; }
[[ "$network" == "none" ]] || { echo 'AUDIT_TEST_FAILED|condition=network_enabled'; exit 1; }
[[ -z "$published" ]] || { echo 'AUDIT_TEST_FAILED|condition=published_port'; exit 1; }
[[ "$pgdata" == "/dev/shm/pgdata" ]] || { echo 'AUDIT_TEST_FAILED|condition=pgdata_not_tmpfs'; exit 1; }
filesystem="$(podman exec "$container" sh -c 'df -T "$PGDATA" | tail -n 1 | tr -s " " | cut -d " " -f2')"
[[ "$filesystem" == "tmpfs" ]] || { echo 'AUDIT_TEST_FAILED|condition=pgdata_not_tmpfs'; exit 1; }
version="$(podman exec "$container" psql -U postgres -d postgres -Atqc 'show server_version_num')"
[[ "$version" == "170006" ]] || { echo 'AUDIT_TEST_FAILED|condition=postgres_version'; exit 1; }

podman exec "$container" createdb -U postgres log2cia_bh_audit_test
podman exec -i "$container" psql -U postgres -d log2cia_bh_audit_test -v ON_ERROR_STOP=1 < "$root/tests/postgres/fixture-banco-horas-auditoria.sql"
podman exec -i "$container" psql -U postgres -d log2cia_bh_audit_test -v ON_ERROR_STOP=1 < "$root/supabase/manual/20261211_banco_horas_movimentacoes_auditoria.sql"
podman exec -i "$container" psql -U postgres -d log2cia_bh_audit_test -v ON_ERROR_STOP=1 < "$root/supabase/manual/20261211_banco_horas_movimentacoes_auditoria.sql" >/dev/null

stderr_a="$(mktemp)"
stderr_b="$(mktemp)"
trap 'rm -f "$stderr_a" "$stderr_b"' EXIT
sql_a="INSERT INTO public.banco_horas_movimentacoes (policial_id,tipo,horas,descricao,solicitacao_id,registrado_por) VALUES ('20000000-0000-4000-8000-000000000002','credito',1,'concorrência sintética','30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001')"
sql_b="INSERT INTO public.banco_horas_movimentacoes (policial_id,tipo,horas,descricao,solicitacao_id,registrado_por) VALUES ('20000000-0000-4000-8000-000000000002','credito',1,'concorrência sintética','30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001')"
set +e
podman exec "$container" psql -U postgres -d log2cia_bh_audit_test -v ON_ERROR_STOP=1 -c "$sql_a" >/dev/null 2>"$stderr_a" &
pid_a=$!
podman exec "$container" psql -U postgres -d log2cia_bh_audit_test -v ON_ERROR_STOP=1 -c "$sql_b" >/dev/null 2>"$stderr_b" &
pid_b=$!
wait "$pid_a"; result_a=$?
wait "$pid_b"; result_b=$?
set -e
if ! { [[ "$result_a" == 0 && "$result_b" != 0 ]] || [[ "$result_b" == 0 && "$result_a" != 0 ]]; }; then
  echo 'AUDIT_TEST_FAILED|condition=concurrent_duplicate_guard'
  exit 1
fi

podman exec -i "$container" psql -U postgres -d log2cia_bh_audit_test -v ON_ERROR_STOP=1 < "$root/tests/postgres/assert-banco-horas-auditoria.sql"
