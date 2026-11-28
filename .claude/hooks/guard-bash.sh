#!/usr/bin/env bash
# PreToolUse(Bash): chặn commit/push khi đang ở nhánh main/master.
# Exit 2 = chặn lệnh, stderr được gửi lại cho Claude.
input="$(cat)"
case "$input" in
  *"git commit"*|*"git push"*)
    branch="$(git rev-parse --abbrev-ref HEAD 2>/dev/null)"
    if [ "$branch" = "main" ] || [ "$branch" = "master" ]; then
      echo "CHẶN: không commit/push trực tiếp trên '$branch'. Tạo nhánh feat/<id>-<tên> hoặc fix/<id>-<tên> trước." >&2
      exit 2
    fi
    ;;
esac
exit 0
