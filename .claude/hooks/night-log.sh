#!/usr/bin/env bash
# PreToolUse (profile đêm): ghi mỗi lần gọi công cụ vào .night/commands.log để xem lại buổi sáng.
# Chỉ ghi tên công cụ, lệnh hoặc đường dẫn (cắt ngắn), không ghi nội dung file. Không bao giờ chặn (exit 0).
input="$(cat)"
mkdir -p .night 2>/dev/null
flat="$(printf '%s' "$input" | tr '\n' ' ')"
tool="$(printf '%s' "$flat" | grep -o '"tool_name":"[^"]*"' | head -n 1 | cut -d'"' -f4)"
cmd="$(printf '%s' "$flat" | grep -o '"command":"[^"]\{0,200\}' | head -n 1 | cut -d'"' -f4)"
path="$(printf '%s' "$flat" | grep -o '"file_path":"[^"]\{0,200\}' | head -n 1 | cut -d'"' -f4)"
printf '%s\t%s\t%s%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${tool:-?}" "$cmd" "$path" >> .night/commands.log 2>/dev/null
exit 0
