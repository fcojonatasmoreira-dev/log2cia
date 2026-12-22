#!/usr/bin/env bash
set -uo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
export PGSERVICEFILE="${PGSERVICEFILE:-$HOME/.config/log2cia-prod-backup/pg_service.conf}"
export PGPASSFILE="${PGPASSFILE:-$HOME/.config/log2cia-prod-backup/pgpass}"

if psql "service=log2cia_prod_backup" -X -q -v ON_ERROR_STOP=1 \
  -f "$root/supabase/manual/20261221_banco_horas_folgas_preflight.sql"; then
  rc=0
else
  rc=$?
fi
printf 'PREFLIGHT_EXIT_CODE=%s\n' "$rc"
read -r -p 'Preflight encerrado. Pressione Enter para fechar esta janela...' </dev/tty || true
exit "$rc"
