#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

# Sem argumentos, gera um novo archive. Com --reuse-existing, reutiliza um
# archive cifrado já existente. Ambos restauram/testam apenas no container
# descartável; os arquivos de preparo ficam em tmpfs e são removidos.
root="$(cd "$(dirname "$0")/../.." && pwd)"
backup_executor=/home/jonn/bin/log2cia-prod-pg-backup.sh
backup_executor_sha=d71f7fbd7ebb2c38dfeadf0502fadc38a97e54f625b6b648b6e8d0c5cf7bb70a
restore_source=/tmp/log2cia-restore-pre-permutas-retification-20261222/restore-postgres-supabase-isolated.sh
restore_source_sha=b23bcc87085e0cc8132308732b0e6640708c81b36ee26029342c7d9f6a42fa99
restore_wrapper=/tmp/log2cia-restore-pre-permutas-retification-20261222/restore-existing-with-migration-check.sh
restore_wrapper_sha=fd89dad73ca3b4d01727aa61dd585a8252cccff740a76c5b8f1ea37c3f87c4d4
work=
mode=fresh
reuse_archive=
reuse_sha=

if (($# == 0)); then
  :
elif (($# == 3)) && [[ "$1" == --reuse-existing ]]; then
  mode=reuse
  reuse_archive=$2
  reuse_sha=$3
else
  printf '%s\n' 'BH_FOLGA_HOMOLOGATION_ABORT|condition=usage' >&2
  exit 2
fi

fail() { printf 'BH_FOLGA_HOMOLOGATION_ABORT|condition=%s\n' "$1" >&2; exit 1; }
cleanup() {
  local rc=$?
  trap - EXIT
  [[ -z "$work" || ! -d "$work" ]] || rm -rf -- "$work"
  exit "$rc"
}
trap cleanup EXIT HUP INT TERM

[[ -t 0 && -t 1 && -r /dev/tty && -w /dev/tty ]] || fail interactive_terminal_required
[[ "$(findmnt -n -o FSTYPE -T /dev/shm 2>/dev/null || true)" == tmpfs ]] || fail tmpfs_required
for item in "$backup_executor:$backup_executor_sha" "$restore_source:$restore_source_sha" "$restore_wrapper:$restore_wrapper_sha"; do
  file=${item%:*}; expected=${item##*:}
  [[ -f "$file" && ! -L "$file" && "$(sha256sum "$file" | awk '{print $1}')" == "$expected" ]] || fail pinned_executor_missing_or_changed
done

# Não iniciar backup nem preparo de restauração se a margem de memória já
# impediria o executor de desativar a swap com segurança.
mem_available_kb=$(awk '/^MemAvailable:/ {print $2}' /proc/meminfo)
swap_used_kb=$(awk 'NR > 1 {used += $4} END {print used + 0}' /proc/swaps)
[[ "$mem_available_kb" =~ ^[0-9]+$ && "$swap_used_kb" =~ ^[0-9]+$ ]] || fail memory_stats_unavailable
required_mem_kb=$((swap_used_kb + 1048576))
(( mem_available_kb >= required_mem_kb )) || {
  printf 'BH_FOLGA_HOMOLOGATION_ABORT|condition=memory_margin_insufficient|available_kb=%s|required_kb=%s\n' \
    "$mem_available_kb" "$required_mem_kb" >&2
  exit 1
}

work="$(mktemp -d /dev/shm/log2cia-bh-estorno-homologation.XXXXXX)"
chmod 700 "$work"
[[ "$(findmnt -n -o FSTYPE -T "$work" 2>/dev/null || true)" == tmpfs ]] || fail work_not_tmpfs

if [[ "$mode" == fresh ]]; then
  # O executor oficial valida identidade read-only, cifra e valida o archive
  # novo, grava num diretório novo e mantém intactos archives anteriores.
  bash "$backup_executor" >"$work/backup.stdout" 2>"$work/backup.stderr" || fail fresh_backup_failed
  cat "$work/backup.stdout"
  archive="$(sed -n 's/^Backup: //p' "$work/backup.stdout")"
  [[ "$archive" == /home/jonn/Backups/log2cia-prod/*/log2cia-prod-*.dump.enc && -f "$archive" && ! -L "$archive" ]] || fail backup_path_invalid
  [[ "$(realpath -e -- "$archive" 2>/dev/null || true)" == "$archive" && "$(stat -c %a "$archive")" == 400 && "$(stat -c %a "$(dirname "$archive")")" == 700 ]] || fail backup_permissions_or_path
  base=$(basename "$archive")
  stamp=${base#log2cia-prod-}
  stamp=${stamp%.dump.enc}
  [[ "$stamp" =~ ^[0-9]{8}T[0-9]{6}Z$ ]] || fail backup_stamp_invalid
  sha_file="$archive.sha256"
  expected_sha=$(awk -v name="$base" '$2==name {print $1}' "$sha_file")
  [[ "$expected_sha" =~ ^[0-9a-f]{64}$ ]] || fail backup_sha_sidecar_invalid
  printf 'HOMOLOGATION_INPUT|source=fresh_backup|stamp=%s|archive_sha256=%s|prior_archives=untouched\n' "$stamp" "$expected_sha"
else
  archive=$reuse_archive
  expected_sha=$reuse_sha
  [[ "$archive" == /home/jonn/Backups/log2cia-prod/*/log2cia-prod-*.dump.enc && -f "$archive" && ! -L "$archive" ]] || fail reuse_archive_path_invalid
  [[ "$(realpath -e -- "$archive" 2>/dev/null || true)" == "$archive" && "$(stat -c %a "$archive")" == 400 && "$(stat -c %a "$(dirname "$archive")")" == 700 ]] || fail reuse_archive_permissions_or_path
  [[ "$expected_sha" =~ ^[0-9a-f]{64}$ ]] || fail reuse_archive_sha_invalid
  base=$(basename "$archive")
  stamp=${base#log2cia-prod-}
  stamp=${stamp%.dump.enc}
  [[ "$stamp" =~ ^[0-9]{8}T[0-9]{6}Z$ ]] || fail reuse_archive_stamp_invalid
  sha_file="$archive.sha256"
  hmac_file="$archive.hmac"
  [[ -f "$sha_file" && ! -L "$sha_file" && "$(stat -c %a "$sha_file")" == 400 ]] || fail reuse_sha_sidecar_invalid
  [[ -f "$hmac_file" && ! -L "$hmac_file" && "$(stat -c %a "$hmac_file")" == 400 ]] || fail reuse_hmac_sidecar_invalid
  [[ "$(awk -v name="$base" '$2==name {print $1}' "$sha_file")" == "$expected_sha" ]] || fail reuse_sha_sidecar_mismatch
  (cd "$(dirname "$archive")" && sha256sum --check "$(basename "$sha_file")") >/dev/null || fail reuse_sha_check_failed
  printf 'HOMOLOGATION_INPUT|source=reused_archive|stamp=%s|archive_sha256=%s|archive_original=untouched\n' "$stamp" "$expected_sha"
fi

source_copy="$work/restore-postgres-supabase-isolated.sh"
wrapper_copy="$work/restore-existing-with-migration-check.sh"
cp -- "$restore_source" "$source_copy"
cp -- "$restore_wrapper" "$wrapper_copy"
chmod 700 "$source_copy" "$wrapper_copy"

# Adapta somente a asserção de estado da Permutas (ausente -> presente) e
# acrescenta o hook de estorno dentro da restauração descartável.
python3 - "$source_copy" "$restore_source_sha" "$root" <<'PY'
from pathlib import Path
import hashlib, sys
p=Path(sys.argv[1]); expected_sha=sys.argv[2]; root=Path(sys.argv[3])
s=p.read_text()
if hashlib.sha256(s.encode()).hexdigest()!=expected_sha: raise SystemExit('source_hash_mismatch')
repls=[
 ('IF v_retif<>0 THEN','IF v_retif<>5 THEN'),
 ("expected=0|found=%s',v_retif)","expected=5|found=%s',v_retif)"),
 ('retificacao=absent|retificacao_objects=0/5','retificacao=present|retificacao_objects=5/5'),
 ('retificacao:0/5','retificacao:5/5'),
]
for old,new in repls:
    if old not in s: raise SystemExit('migration_state_anchor_missing')
    s=s.replace(old,new)
container_cleanup='  if [[ -n "$CONTAINER" ]] && podman container exists "$CONTAINER"; then'
container_preserve='  if [[ -n "$CONTAINER" && ( "$rc" == 0 || "$STAGE" != estorno_preflight && "$STAGE" != estorno_migration && "$STAGE" != estorno_poscheck && "$STAGE" != estorno_functional && "$STAGE" != estorno_functional_protocol && "$STAGE" != estorno_concurrency && "$STAGE" != estorno_concurrency_protocol ) ]] && podman container exists "$CONTAINER"; then'
if s.count(container_cleanup)!=1: raise SystemExit('cleanup_container_anchor_mismatch')
s=s.replace(container_cleanup,container_preserve,1)
work_cleanup='  if [[ -n "$WORK" && -d "$WORK" ]]; then\n    rm -rf -- "$WORK" || { report=\'CLEANUP_FAILED|volatile_work_removal\'; rc=1; }'
work_preserve='  if [[ -n "$WORK" && -d "$WORK" && ( "$rc" == 0 || "$STAGE" != estorno_preflight && "$STAGE" != estorno_migration && "$STAGE" != estorno_poscheck && "$STAGE" != estorno_functional && "$STAGE" != estorno_functional_protocol && "$STAGE" != estorno_concurrency && "$STAGE" != estorno_concurrency_protocol ) ]]; then\n    rm -rf -- "$WORK" || { report=\'CLEANUP_FAILED|volatile_work_removal\'; rc=1; }'
if s.count(work_cleanup)!=1: raise SystemExit('cleanup_work_anchor_mismatch')
s=s.replace(work_cleanup,work_preserve,1)
cleanup_failure="  if (( rc != 0 )); then\n    report=\"$(sanitize_failure \"$rc\")\"\n  fi"
cleanup_failure_preserve="  if (( rc != 0 )) && [[ \"$STAGE\" == estorno_preflight || \"$STAGE\" == estorno_migration || \"$STAGE\" == estorno_poscheck || \"$STAGE\" == estorno_functional || \"$STAGE\" == estorno_functional_protocol || \"$STAGE\" == estorno_concurrency || \"$STAGE\" == estorno_concurrency_protocol ]]; then\n    printf 'ESTORNO_HOMOLOGATION_HELD|container=%s|database=%s|work=%s\\n' \"$CONTAINER\" \"$RESTORE_DB\" \"$WORK\"\n  fi\n"+cleanup_failure
if s.count(cleanup_failure)!=1: raise SystemExit('cleanup_failure_anchor_mismatch')
s=s.replace(cleanup_failure,cleanup_failure_preserve,1)
state="SUCCESS_MIGRATION_STATE='RESTORE_MIGRATION_STATE|m1=complete|m1_objects=7/7|m2=complete|m2_objects=23/23|m3=complete|m3_objects=13/13|m4=complete|m4_objects=3/3|retificacao=present|retificacao_objects=5/5|acl=ok|fingerprints=ok|legacy_balance=consistent'"
if s.count(state)!=1: raise SystemExit('success_state_anchor_mismatch')
s=s.replace(state,state+"\nSUCCESS_ESTORNO_STATE=",1)
hook=f'''\nSTAGE=estorno_homologation\nif ! podman exec -i "$CONTAINER" psql -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -U "$ADMIN_ROLE" -d "$RESTORE_DB" < "{root}/supabase/manual/20261223_banco_horas_estorno_preflight.sql" >"$WORK/estorno-preflight.stdout" 2>"$WORK/estorno-preflight.stderr"; then
  VALIDATION_FAILURE_REPORT=$(python3 "{root}/tests/postgres/diagnose-banco-horas-estorno-failure.py" estorno_preflight assertion_failed "$WORK/estorno-preflight.stderr")
  die estorno_preflight "$VALIDATION_FAILURE_REPORT"
fi\nif ! podman exec -i "$CONTAINER" psql -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -U "$ADMIN_ROLE" -d "$RESTORE_DB" < "{root}/supabase/manual/20261223_banco_horas_estorno_utilizacao_folga.sql" >"$WORK/estorno-migration.stdout" 2>"$WORK/estorno-migration.stderr"; then
  migration_diag=$(python3 - "$WORK/estorno-migration.stderr" <<'PY_DIAG'
from pathlib import Path
import re, sys
raw=Path(sys.argv[1]).read_text(errors='replace')
match=re.search(r'ERROR:\\s+([0-9A-Z]{{5}}):\\s*([^\\r\\n]*)', raw)
if not match:
    print('sqlstate=unavailable|message_code=unclassified')
else:
    state, message=match.groups()
    message=re.sub(r"'[^']*'|\\\"[^\\\"]*\\\"", '<redacted>', message)
    message=re.sub(r'(?i)(?:/[^ ]+)+', '<path>', message)
    message=re.sub(r'[^A-Za-z0-9_ .,:()<>-]', '?', message).strip()[:160] or 'redacted'
    print('sqlstate='+state+'|message='+message)
PY_DIAG
  )
  VALIDATION_FAILURE_REPORT="RESTORE_FAILED|stage=estorno_migration|$migration_diag"
  die estorno_migration "$VALIDATION_FAILURE_REPORT"
fi\nif ! podman exec -i "$CONTAINER" psql -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -U "$ADMIN_ROLE" -d "$RESTORE_DB" < "{root}/supabase/manual/20261223_banco_horas_estorno_poscheck.sql" >"$WORK/estorno-poscheck.stdout" 2>"$WORK/estorno-poscheck.stderr"; then
  poscheck_diag=$(python3 - "$WORK/estorno-poscheck.stderr" <<'PY_DIAG'
from pathlib import Path
import re, sys
raw=Path(sys.argv[1]).read_text(errors='replace')
match=re.search(r'ERROR:\\s+([0-9A-Z]{{5}}):\\s*([^\\r\\n]*)', raw)
if not match:
    print('sqlstate=unavailable|message_code=unclassified')
else:
    state, message=match.groups()
    message=re.sub(r"'[^']*'|\\\"[^\\\"]*\\\"", '<redacted>', message)
    message=re.sub(r'(?i)(?:/[^ ]+)+', '<path>', message)
    message=re.sub(r'[^A-Za-z0-9_ .,:()<>|?-]', '?', message).strip()[:160] or 'redacted'
    print('sqlstate='+state+'|message='+message)
PY_DIAG
  )
  VALIDATION_FAILURE_REPORT="RESTORE_FAILED|stage=estorno_poscheck|$poscheck_diag"
  die estorno_poscheck "$VALIDATION_FAILURE_REPORT"
fi\nif ! podman exec -i "$CONTAINER" psql -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -U "$ADMIN_ROLE" -d "$RESTORE_DB" < "{root}/tests/postgres/assert-banco-horas-estorno-folga-restaurado.sql" >"$WORK/estorno-functional.stdout" 2>"$WORK/estorno-functional.stderr"; then
  VALIDATION_FAILURE_REPORT=$(python3 "{root}/tests/postgres/diagnose-banco-horas-estorno-failure.py" estorno_functional assertion_failed "$WORK/estorno-functional.stderr")
  die estorno_functional "$VALIDATION_FAILURE_REPORT"
fi
if ! grep -Fq 'BH_FOLGA_ESTORNO_TEST|status=PASS|master=ok|oficial=ok|unit_reuse=ok|original_preserved=ok|hours=unchanged|ledger_units=consistent|duplicate_estorno=blocked|duplicate_consumption=blocked|reserved=blocked|consumed=blocked|deferred_consumption=ok|m3_reassignment=ok|m3_ledger_units=consistent|deferred_estorno=blocked|unauthorized=blocked' "$WORK/estorno-functional.stdout" "$WORK/estorno-functional.stderr"; then
  VALIDATION_FAILURE_REPORT=$(python3 "{root}/tests/postgres/diagnose-banco-horas-estorno-failure.py" estorno_functional success_marker_missing "$WORK/estorno-functional.stdout" "$WORK/estorno-functional.stderr")
  die estorno_functional_protocol "$VALIDATION_FAILURE_REPORT"
fi
if ! bash "{root}/tests/postgres/run-banco-horas-estorno-concorrencia-restaurado.sh" "$CONTAINER" "$ADMIN_ROLE" "$RESTORE_DB" >"$WORK/estorno-concurrency.stdout" 2>"$WORK/estorno-concurrency.stderr"; then
  VALIDATION_FAILURE_REPORT=$(python3 "{root}/tests/postgres/diagnose-banco-horas-estorno-failure.py" estorno_concurrency runner_failed "$WORK/estorno-concurrency.stdout" "$WORK/estorno-concurrency.stderr")
  die estorno_concurrency "$VALIDATION_FAILURE_REPORT"
fi\nif ! grep -Fxq 'BH_FOLGA_ESTORNO_CONCURRENCY|status=PASS|duplicate_estorno_race=blocked|duplicate_use_race=blocked|reservation_race=serialized|no_partial_state=ok' "$WORK/estorno-concurrency.stdout"; then
  VALIDATION_FAILURE_REPORT=$(python3 "{root}/tests/postgres/diagnose-banco-horas-estorno-failure.py" estorno_concurrency marker_mismatch "$WORK/estorno-concurrency.stdout" "$WORK/estorno-concurrency.stderr")
  die estorno_concurrency_protocol "$VALIDATION_FAILURE_REPORT"
fi\nSUCCESS_ESTORNO_STATE='ESTORNO_HOMOLOGATION|preflight=ok|migration=applied|postcheck=ok|functional=passed|concurrency=passed'\n'''
needle='\nSTAGE=cleanup\nif podman container exists "$CONTAINER"; then'
if s.count(needle)!=1: raise SystemExit('cleanup_hook_anchor_mismatch')
s=s.replace(needle,hook+needle,1)
s=s.replace('printf \'%s\\n%s\\n%s\\n%s\\n\' "$SUCCESS_REPORT" "$SUCCESS_PRIVILEGES" "$SUCCESS_SUMMARY" "$SUCCESS_MIGRATION_STATE"',
            'printf \'%s\\n%s\\n%s\\n%s\\n%s\\n\' "$SUCCESS_REPORT" "$SUCCESS_PRIVILEGES" "$SUCCESS_SUMMARY" "$SUCCESS_MIGRATION_STATE" "$SUCCESS_ESTORNO_STATE"')
p.write_text(s)
PY
bash -n "$source_copy" || fail adapted_restore_syntax
source_copy_sha=$(sha256sum "$source_copy" | awk '{print $1}')

# Usa o wrapper aprovado, mantendo validação de memória, sudo interativo,
# swapoff e restauração exata do conjunto original de swap no EXIT trap.
python3 - "$wrapper_copy" "$restore_wrapper_sha" "$source_copy" "$source_copy_sha" <<'PY'
from pathlib import Path
import hashlib, sys
p=Path(sys.argv[1]); expected_sha=sys.argv[2]; source=Path(sys.argv[3]); source_sha=sys.argv[4]
s=p.read_text()
if hashlib.sha256(s.encode()).hexdigest()!=expected_sha: raise SystemExit('wrapper_hash_mismatch')
s=s.replace('readonly RESTORE_SOURCE=/tmp/log2cia-restore-pre-permutas-retification-20261222/restore-postgres-supabase-isolated.sh',f'readonly RESTORE_SOURCE={source}')
s=s.replace('readonly RESTORE_SOURCE_SHA256=b23bcc87085e0cc8132308732b0e6640708c81b36ee26029342c7d9f6a42fa99',f'readonly RESTORE_SOURCE_SHA256={source_sha}')
s=s.replace('retificacao=absent|retificacao_objects=0/5','retificacao=present|retificacao_objects=5/5')
s=s.replace('retificacao:0/5','retificacao:5/5')
old="migration=[x for x in lines if x == 'RESTORE_MIGRATION_STATE|m1=complete|m1_objects=7/7|m2=complete|m2_objects=23/23|m3=complete|m3_objects=13/13|m4=complete|m4_objects=3/3|retificacao=present|retificacao_objects=5/5|acl=ok|fingerprints=ok|legacy_balance=consistent']"
new=old+"\nestorno=[x for x in lines if x == 'ESTORNO_HOMOLOGATION|preflight=ok|migration=applied|postcheck=ok|functional=passed|concurrency=passed']"
if s.count(old)!=1: raise SystemExit('wrapper_migration_marker_anchor_mismatch')
s=s.replace(old,new,1)
s=s.replace('(1,1,1,1,1,1,1,1,8):','(1,1,1,1,1,1,1,1,1,9):')
s=s.replace("(cipher[0],role[0],deps[0],target[0],success[0],priv[0],summary[0],migration[0]))", "(cipher[0],role[0],deps[0],target[0],success[0],priv[0],summary[0],migration[0],estorno[0]))")
s=s.replace('MIGRATION_MARKER=\nFAILURE_MARKER=', 'MIGRATION_MARKER=\nESTORNO_MARKER=\nFAILURE_MARKER=')
s=s.replace('"$PRIVILEGE_MARKER" "$SUMMARY_MARKER" "$MIGRATION_MARKER"', '"$PRIVILEGE_MARKER" "$SUMMARY_MARKER" "$MIGRATION_MARKER" "$ESTORNO_MARKER"')
s=s.replace('MIGRATION_MARKER=${validated_lines[7]}', 'MIGRATION_MARKER=${validated_lines[7]}\nESTORNO_MARKER=${validated_lines[8]}')
preamble='  trap - EXIT HUP INT TERM\n  set +e\n\n  if [[ -n "$WORK" && -d "$WORK" ]]; then'
preamble_with_held='''  trap - EXIT HUP INT TERM
  set +e

  if [[ -n "$WORK" && -f "$WORK/restore.stdout" ]]; then
    HELD_MARKER="$(grep -E '^ESTORNO_HOMOLOGATION_HELD\\|container=log2cia-restore-[A-Za-z0-9_.-]+\\|database=log2cia_restore_[A-Za-z0-9T_]+\\|work=/dev/shm/log2cia-restore\\.[A-Za-z0-9]+' "$WORK/restore.stdout" | tail -n 1 || true)"
  fi

  if [[ -n "$WORK" && -d "$WORK" ]]; then'''
if s.count(preamble)!=1: raise SystemExit('wrapper_cleanup_anchor_mismatch')
s=s.replace(preamble,preamble_with_held,1)
failure_output='    printf \'%s\\n\' "$safe_failure" >&2\n    [[ "$SWAP_RESULT" == failed ]] || printf \'SWAP_RESTORED|status=%s\\n\' "$SWAP_RESULT" >&2'
failure_output_with_held='    printf \'%s\\n\' "$safe_failure" >&2\n    [[ -z "$HELD_MARKER" ]] || printf \'%s\\n\' "$HELD_MARKER" >&2\n    [[ "$SWAP_RESULT" == failed ]] || printf \'SWAP_RESTORED|status=%s\\n\' "$SWAP_RESULT" >&2'
if s.count(failure_output)!=1: raise SystemExit('wrapper_failure_output_anchor_mismatch')
s=s.replace(failure_output,failure_output_with_held,1)
p.write_text(s)
PY
bash -n "$wrapper_copy" || fail adapted_wrapper_syntax

printf 'HOMOLOGATION_INPUT|stamp=%s|archive_sha256=%s|archive_original=untouched\n' "$stamp" "$expected_sha"
bash "$wrapper_copy" "$archive" "$stamp" "$expected_sha"
