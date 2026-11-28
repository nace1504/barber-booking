#!/usr/bin/env bash
# Thống kê nhanh bằng gh CLI (cần đã đăng nhập: gh auth login). Chạy từ thư mục repo.
set -e
echo "== PR đã merge: thời gian từ mở đến merge (giờ) =="
gh pr list --state merged --limit 30 --json number,title,createdAt,mergedAt \
  --jq '.[] | "\(.number)\t\((((.mergedAt|fromdateiso8601)-(.createdAt|fromdateiso8601))/3600)|floor)h\t\(.title)"'
echo
echo "== Kết quả CI gần đây =="
gh run list --limit 30 --json conclusion --jq 'group_by(.conclusion)[] | "\(.[0].conclusion): \(length)"'
