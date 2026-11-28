#!/usr/bin/env bash
# Cổng kiểm tra cục bộ: lint + test của dự án. Hook Stop và CI đều nên gọi file này.
# ĐIỀN lệnh theo stack, ví dụ: npm run lint && npm test   |   ruff check . && pytest
set -e
echo "scripts/check.sh chưa được cấu hình. Điền lệnh lint/test vào file này." >&2
exit 1
