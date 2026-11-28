#!/usr/bin/env bash
# Full project check: lint + typecheck + unit tests + integration tests (needs local Postgres:
# `docker compose up -d`). Each project runs on its own so that an empty project fails (P5, T004).
# Used by CI, the Stop hook and humans. See docs/features/6-catalog/tasks.md (T002, QT-3).
set -e

usage() {
  cat <<'USAGE'
Usage: bash scripts/check.sh [--full] [--print-config]
  (no args)       lint + typecheck + tests, concurrency tests repeat 5 times
  --full          same, concurrency tests repeat 50 times (CI uses this)
  --print-config  print the resolved configuration and exit without running checks
  -h, --help      show this help
USAGE
}

# Parses arguments into CONCURRENCY_RUNS and PRINT_CONFIG.
# Any value of CONCURRENCY_RUNS inherited from the environment is overridden.
parse_args() {
  CONCURRENCY_RUNS=5
  PRINT_CONFIG=0
  for arg in "$@"; do
    case "$arg" in
      --full) CONCURRENCY_RUNS=50 ;;
      --print-config) PRINT_CONFIG=1 ;;
      -h | --help)
        usage
        exit 0
        ;;
      *)
        echo "check.sh: unknown argument: $arg" >&2
        usage >&2
        exit 2
        ;;
    esac
  done
}

parse_args "$@"
export CONCURRENCY_RUNS

if [ "$PRINT_CONFIG" = 1 ]; then
  echo "CONCURRENCY_RUNS=$CONCURRENCY_RUNS"
  exit 0
fi

npm run lint
npm run typecheck
npm run test:unit
npm run test:integration
