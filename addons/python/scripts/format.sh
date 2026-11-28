#!/usr/bin/env bash
ruff format . >/dev/null 2>&1 || true
exit 0
