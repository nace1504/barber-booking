---
description: "Lập kế hoạch cho chế độ đêm: chọn task đủ điều kiện chạy không người giám sát (không chạy gì cả)"
---
Dùng skill `plan-night` để quét danh sách task của tính năng đang làm và lập kế hoạch đêm.

Chỉ lập kế hoạch: tạo `.night/NIGHT-PLAN.json` và `.night/NIGHT-PLAN.md`. Không sửa code, không commit, không chạy `scripts/night.ps1`.

Xong thì in cho chủ dự án: số task được chọn, số task bị loại kèm lý do ngắn, và hai lệnh chạy (chạy khô trước, chạy thật sau):

```
powershell -ExecutionPolicy Bypass -File scripts/night.ps1 -DryRun
powershell -ExecutionPolicy Bypass -File scripts/night.ps1
```
