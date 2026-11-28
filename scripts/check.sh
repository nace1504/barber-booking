#!/usr/bin/env bash
set -e
npm run lint --if-present
npm test --if-present
