#!/usr/bin/env python3
from pathlib import Path
import re
import sys

STAGES = {
    "estorno_preflight",
    "estorno_migration",
    "estorno_poscheck",
    "estorno_functional",
    "estorno_concurrency",
}


def read_file(name: str) -> str:
    try:
        path = Path(name)
        if not path.is_file() or path.is_symlink():
            return ""
        return path.read_text(errors="replace")[:1_000_000]
    except OSError:
        return ""


def main() -> int:
    if len(sys.argv) < 3 or sys.argv[1] not in STAGES:
        print("RESTORE_FAILED|stage=estorno_diagnostic|condition=invalid_arguments")
        return 2
    stage, condition, *files = sys.argv[1:]
    raw = "\n".join(read_file(name) for name in files)
    match = re.search(
        r"\b(?:ERROR|FATAL):\s+(?:(?P<state>[0-9A-Z]{5}):\s*)?(?P<message>[^\r\n]*)",
        raw,
    )
    if match:
        state = match.group("state") or "unavailable"
        message = match.group("message").strip()
        message = re.sub(r"(?i)(?:postgres(?:ql)?://)[^\s]+", "<redacted-uri>", message)
        message = re.sub(r"(?<!\w)[0-9a-fA-F-]{36}(?!\w)", "<redacted-id>", message)
        message = re.sub(r'"([A-Za-z_][A-Za-z0-9_$]*)"', r"\1", message)
        message = re.sub(r"'[^']*'", "<redacted>", message)
        message = re.sub(r"(?:/[A-Za-z0-9_.-]+)+", "<path>", message)
        message = re.sub(r"[^A-Za-z0-9_ .,:()<>|?-]", "?", message).strip()[:180]
        if not message:
            message = "redacted"
        print(f"RESTORE_FAILED|stage={stage}|sqlstate={state}|message={message}")
        return 0

    nested = re.search(
        r"RESTORE_FAILED\|stage=estorno_concurrency\|(?:condition=([A-Za-z0-9_]+)"
        r"(?:\|sqlstate=([0-9A-Z]{5}|unavailable)\|message=([A-Za-z0-9_ .,:()<>|?-]{1,180}))?"
        r"|sqlstate=([0-9A-Z]{5}|unavailable)\|message=([A-Za-z0-9_ .,:()<>|?-]{1,180}))",
        raw,
    )
    if nested:
        nested_condition, state, message, direct_state, direct_message = nested.groups()
        state = state or direct_state
        message = message or direct_message
        nested_condition = nested_condition or "concurrency_sql_failed"
        if state:
            print(f"RESTORE_FAILED|stage={stage}|condition={nested_condition}|sqlstate={state}|message={message}")
        else:
            print(f"RESTORE_FAILED|stage={stage}|condition={nested_condition}|sqlstate=unavailable|message_code=unclassified")
        return 0

    marker = re.search(
        r"BH_FOLGA_ESTORNO_CONCURRENCY\|status=FAIL\|condition=([A-Za-z0-9_]+)",
        raw,
    )
    if marker:
        condition = marker.group(1)
    shell_failure = re.search(
        r"BH_ESTORNO_SHELL_FAILURE\|line=([0-9]+)\|exit=([0-9]+)", raw
    )
    if shell_failure:
        line, exit_code = shell_failure.groups()
        print(
            f"RESTORE_FAILED|stage={stage}|condition=command_failed|"
            f"sqlstate=unavailable|message=command_failed_at_line_{line}_exit_{exit_code}"
        )
        return 0
    safe_condition = condition if re.fullmatch(r"[A-Za-z0-9_]{1,80}", condition) else "unclassified"
    print(f"RESTORE_FAILED|stage={stage}|condition={safe_condition}|sqlstate=unavailable|message_code=unclassified")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
