#!/usr/bin/env bash
# PreToolUse(Edit|Write): chặn ghi vào file bí mật (.env, .env.*, .pem, .key, id_rsa). Cho phép .env.example.
input="$(cat)"
path="$(printf '%s' "$input" | sed -n 's/.*"file_path"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)"
base="${path##*/}"
case "$base" in
  .env.example|.env.sample|.env.template) exit 0;;
  .env|.env.*|*.pem|*.key|id_rsa*)
    echo "CHẶN: không ghi vào file bí mật ($base)." >&2; exit 2;;
esac
exit 0
