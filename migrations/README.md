# Migration

File SQL viết tay, chạy bằng `scripts/migrate.mjs` (không dùng drizzle-kit, xem GT-3 trong `docs/features/6-catalog/tasks.md`).

- Tên file: `NNNN_tên.up.sql` và `NNNN_tên.down.sql` (bốn chữ số, chữ thường, `_`). Mỗi phiên bản phải có đủ cả hai file.
- Mỗi migration chạy trong một giao dịch riêng, có khóa advisory để hai lần chạy không chồng nhau; phiên bản đã áp ghi ở bảng `schema_migrations`.
- Lệnh: `node scripts/migrate.mjs up | down [--all] | status`, đọc `DATABASE_MIGRATOR_URL` (role `app_migrator`, không phải role runtime). Cờ `--local` cho phép dùng DB của `docker compose` khi chưa đặt biến (bị từ chối khi `NODE_ENV=production`). Ở local: `npm run db:up`, `npm run db:migrate`, `npm run db:migrate:down`.
- `0000_init` là migration rỗng mẫu, chỉ để kiểm bộ chạy up/down.

## Role
- Local: `docker compose` tạo `app_migrator`, `app_runtime` và DB `barber_dev` khi khởi tạo volume (`docker/initdb/`). Test integration: globalSetup tạo hai role nếu chưa có (GT-10).
- Môi trường thật: chủ dự án hoặc `release-engineer` tạo hai role và DB (P6), không dùng mật khẩu local. `app_migrator` sở hữu DB và chạy DDL; `app_runtime` chỉ có quyền DML do migration cấp (T007).
