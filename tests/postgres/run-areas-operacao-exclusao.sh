#!/usr/bin/env bash
set -euo pipefail

container="${1:?Informe um container PostgreSQL 17.6 descartável já iniciado}"
root="$(cd "$(dirname "$0")/../.." && pwd)"
image="$(podman inspect --format '{{.Config.Image}}' "$container")"
network="$(podman inspect --format '{{.HostConfig.NetworkMode}}' "$container")"
pgdata="$(podman inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$container" | sed -n 's/^PGDATA=//p')"
published="$(podman port "$container")"

[[ "$image" == "docker.io/library/postgres:17.6" ]] || { echo 'AREAS_DELETE_TEST_FAILED|condition=image_mismatch'; exit 1; }
[[ "$network" == "none" ]] || { echo 'AREAS_DELETE_TEST_FAILED|condition=network_enabled'; exit 1; }
[[ -z "$published" ]] || { echo 'AREAS_DELETE_TEST_FAILED|condition=published_port'; exit 1; }
[[ "$pgdata" == "/dev/shm/pgdata" ]] || { echo 'AREAS_DELETE_TEST_FAILED|condition=pgdata_not_tmpfs'; exit 1; }
filesystem="$(podman exec "$container" sh -c 'df -T "$PGDATA" | tail -n 1 | tr -s " " | cut -d " " -f2')"
[[ "$filesystem" == "tmpfs" ]] || { echo 'AREAS_DELETE_TEST_FAILED|condition=pgdata_not_tmpfs'; exit 1; }
version="$(podman exec "$container" psql -U postgres -d postgres -Atqc 'show server_version_num')"
[[ "$version" == "170006" ]] || { echo 'AREAS_DELETE_TEST_FAILED|condition=postgres_version'; exit 1; }
roles="$(podman exec "$container" psql -U postgres -d postgres -Atqc "SELECT count(*) FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role')")"
[[ "$roles" == "0" ]] || { echo 'AREAS_DELETE_TEST_FAILED|condition=roles_preexist'; exit 1; }

podman exec "$container" createdb -U postgres log2cia_areas_delete_test
podman exec -i "$container" psql -U postgres -d log2cia_areas_delete_test -v ON_ERROR_STOP=1 < "$root/tests/postgres/fixture-areas-operacao-exclusao.sql" >/dev/null
podman exec -i "$container" psql -U postgres -d log2cia_areas_delete_test -v ON_ERROR_STOP=1 < "$root/supabase/manual/20261217_eventos_areas_exclusao_preflight.sql"
podman exec -i "$container" psql -U postgres -d log2cia_areas_delete_test -v ON_ERROR_STOP=1 < "$root/supabase/manual/20261217_eventos_macroarea_responsavel.sql" >/dev/null
podman exec -i "$container" psql -U postgres -d log2cia_areas_delete_test -v ON_ERROR_STOP=1 < "$root/tests/postgres/seed-eventos-areas-exclusao.sql" >/dev/null
podman exec "$container" psql -U postgres -d log2cia_areas_delete_test -v ON_ERROR_STOP=1 -c "CREATE FUNCTION public.area_operacao_truncate_guard_v1() RETURNS trigger LANGUAGE plpgsql AS \$\$ BEGIN RETURN NULL; END \$\$;" >/dev/null
if conflict_output="$(podman exec -i "$container" psql -U postgres -d log2cia_areas_delete_test -v ON_ERROR_STOP=1 < "$root/supabase/manual/20261217_areas_operacao_exclusao_segura.sql" 2>&1)"; then
  echo 'AREAS_DELETE_TEST_FAILED|condition=preexisting_truncate_guard_not_rejected'
  exit 1
fi
if [[ "$conflict_output" != *'Objetos do guard de exclusão já existem'* ]]; then
  echo 'AREAS_DELETE_TEST_FAILED|condition=unexpected_conflict_guard_failure'
  exit 1
fi
podman exec "$container" psql -U postgres -d log2cia_areas_delete_test -v ON_ERROR_STOP=1 -c "DROP FUNCTION public.area_operacao_truncate_guard_v1()" >/dev/null
echo 'AREAS_DELETE_CONFLICT_GUARD|status=PASS|preexisting_truncate_function=rejected'
podman exec -i "$container" psql -U postgres -d log2cia_areas_delete_test -v ON_ERROR_STOP=1 < "$root/supabase/manual/20261217_areas_operacao_exclusao_segura.sql" >/dev/null

podman exec --env PGAPPNAME=areas-delete-race-writer "$container" psql -U postgres -d log2cia_areas_delete_test -v ON_ERROR_STOP=1 -c "BEGIN; INSERT INTO public.viaturas (id,macroarea_id) VALUES ('30000000-0000-4000-8000-000000000007','10000000-0000-4000-8000-000000000007'); SELECT pg_sleep(5); COMMIT" >/dev/null 2>&1 &
insert_pid=$!
ready=0
for _ in $(seq 1 50); do
  if [[ "$(podman exec "$container" psql -U postgres -d postgres -Atqc "SELECT count(*) FROM pg_stat_activity WHERE application_name = 'areas-delete-race-writer' AND state = 'active' AND query LIKE '%pg_sleep%'")" == "1" ]]; then ready=1; break; fi
  sleep 0.1
done
[[ "$ready" == 1 ]] || { wait "$insert_pid" || true; echo 'AREAS_DELETE_TEST_FAILED|condition=concurrent_insert_not_ready'; exit 1; }
race_result="$(podman exec "$container" psql -U postgres -d log2cia_areas_delete_test -Atqc "SELECT (public.excluir_area_operacao_v1('macroarea','10000000-0000-4000-8000-000000000007',true)->>'motivo' = 'vinculada')")"
wait "$insert_pid"
[[ "$race_result" == "t" ]] || { echo 'AREAS_DELETE_TEST_FAILED|condition=concurrent_reference_not_blocked'; exit 1; }
preserved_vehicle="$(podman exec "$container" psql -U postgres -d log2cia_areas_delete_test -Atqc "SELECT macroarea_id = '10000000-0000-4000-8000-000000000007'::uuid FROM public.viaturas WHERE id='30000000-0000-4000-8000-000000000007'")"
[[ "$preserved_vehicle" == "t" ]] || { echo 'AREAS_DELETE_TEST_FAILED|condition=concurrent_vehicle_unlinked'; exit 1; }
echo 'AREAS_DELETE_CONCURRENCY|status=PASS|concurrent_reference=blocked'

podman exec --env PGAPPNAME=areas-delete-race-event-writer "$container" psql -U postgres -d log2cia_areas_delete_test -v ON_ERROR_STOP=1 -c "BEGIN; INSERT INTO public.solicitacoes_eventos (id,macroarea_responsavel_id) VALUES ('70000000-0000-4000-8000-000000000009','10000000-0000-4000-8000-000000000009'); SELECT pg_sleep(5); COMMIT" >/dev/null 2>&1 &
event_insert_pid=$!
ready=0
for _ in $(seq 1 50); do
  if [[ "$(podman exec "$container" psql -U postgres -d postgres -Atqc "SELECT count(*) FROM pg_stat_activity WHERE application_name = 'areas-delete-race-event-writer' AND state = 'active' AND query LIKE '%pg_sleep%'" )" == "1" ]]; then ready=1; break; fi
  sleep 0.1
done
[[ "$ready" == 1 ]] || { wait "$event_insert_pid" || true; echo 'AREAS_DELETE_TEST_FAILED|condition=concurrent_event_insert_not_ready'; exit 1; }
event_race_result="$(podman exec "$container" psql -U postgres -d log2cia_areas_delete_test -Atqc "SELECT (public.excluir_area_operacao_v1('macroarea','10000000-0000-4000-8000-000000000009',true)->>'motivo' = 'vinculada')")"
wait "$event_insert_pid"
[[ "$event_race_result" == "t" ]] || { echo 'AREAS_DELETE_TEST_FAILED|condition=concurrent_event_reference_not_blocked'; exit 1; }
event_link_preserved="$(podman exec "$container" psql -U postgres -d log2cia_areas_delete_test -Atqc "SELECT macroarea_responsavel_id = '10000000-0000-4000-8000-000000000009'::uuid FROM public.solicitacoes_eventos WHERE id='70000000-0000-4000-8000-000000000009'")"
[[ "$event_link_preserved" == "t" ]] || { echo 'AREAS_DELETE_TEST_FAILED|condition=concurrent_event_link_changed'; exit 1; }
echo 'AREAS_DELETE_EVENT_CONCURRENCY|status=PASS|concurrent_reference=blocked'

podman exec -i "$container" psql -U postgres -d log2cia_areas_delete_test -v ON_ERROR_STOP=1 < "$root/tests/postgres/assert-areas-operacao-exclusao.sql"
