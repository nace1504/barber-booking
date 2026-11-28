# Môi trường và triển khai

| Môi trường | Mục đích | Ai/cái gì triển khai | Duyệt |
| --- | --- | --- | --- |
| local | phát triển | agent + bạn | không |
| staging | kiểm thử gần thật | workflow `deploy.yml` khi có tag | tự động |
| production | người dùng thật | workflow `deploy.yml` job `production` | **bạn duyệt trên GitHub** |

## Thiết lập một lần (GitHub)
1. Settings → Environments → New: `staging` (không cần duyệt) và `production`.
2. `production`: bật **Required reviewers** = tài khoản của bạn; bật "Prevent self-review" nếu có người khác; giới hạn chạy từ tag/nhánh `main`.
3. Secret của từng môi trường đặt trong Environment, không đặt ở repo. Agent không có quyền đọc.
4. Điền lệnh triển khai thật vào `deploy.yml` (hiện là `TODO`).

## Quy tắc
- Agent không chạy workflow triển khai (`gh workflow run` bị chặn); chỉ bạn tạo tag/release.
- Triển khai production chỉ sau cổng G5 và khi staging đã xanh.
- Mỗi lần triển khai ghi vào `docs/reports/deployments.md`: ngày, phiên bản, người duyệt, kết quả.
