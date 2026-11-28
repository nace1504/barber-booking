#!/usr/bin/env bash
# Stop: trước khi Claude kết thúc lượt, chạy kiểm tra của dự án (scripts/check.sh).
# Fail thì exit 2 để Claude phải sửa tiếp thay vì báo "xong".
input="$(cat)"
# Tránh vòng lặp vô hạn: nếu đã bị chặn một lần trong lượt này thì cho dừng.
case "$input" in *'"stop_hook_active":true'*|*'"stop_hook_active": true'*) exit 0;; esac
[ -f scripts/check.sh ] || exit 0
# Chỉ kiểm tra khi có thay đổi chưa commit hoặc commit chưa đẩy.
[ -n "$(git status --porcelain 2>/dev/null)" ] || exit 0
out="$(bash scripts/check.sh 2>&1)"
rc=$?
if [ $rc -ne 0 ]; then
  { echo "Kiểm tra (scripts/check.sh) FAIL. Sửa trước khi báo hoàn thành:"; echo "$out" | tail -40; } >&2
  exit 2
fi
exit 0
