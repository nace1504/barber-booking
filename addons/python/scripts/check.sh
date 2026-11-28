#!/usr/bin/env bash
set -e
ruff check .
ruff format --check .
pytest -q
