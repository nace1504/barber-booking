# Migration

File SQL viết tay, chạy bằng `scripts/migrate.mjs` (không dùng drizzle-kit, xem GT-3 trong `docs/features/6-catalog/tasks.md`).

- Tên file: `NNNN_tên.up.sql` và `NNNN_tên.down.sql` (bốn chữ số, chữ thường, `_`). Mỗi phiên bản phải có đủ cả hai file.
- Mỗi migration chạy trong một giao dịch riêng, có khóa advisory để hai lần chạy không chồng nhau; phiên bản đã áp ghi ở bảng `schema_migrations`.
- Lệnh: `node scripts/migrate.mjs up | down [--all] | status`, đọc `DATABASE_MIGRATOR_URL` (role `app_migrator`, không phải role runtime). Cờ `--local` cho phép dùng DB của `docker compose` khi chưa đặt biến (bị từ chối khi `NODE_ENV=production`). Ở local: `npm run db:up`, `npm run db:migrate`, `npm run db:migrate:down`.
- `0000_init` là migration rỗng mẫu, chỉ để kiểm bộ chạy up/down.
- `0001_catalog` (cơ sở, dịch vụ, thợ, gán dịch vụ), `0002_schedule` (giờ mở cửa, ca, ngoại lệ, ngày nghỉ), `0003_audit_roles` (nhật ký dịch vụ chỉ thêm, GRANT cho `app_runtime`).
- Mọi ràng buộc đặt tên rõ ràng; `src/server/db/errors.ts` ánh xạ lỗi theo tên ràng buộc, nên **không đổi tên ràng buộc** khi chưa sửa bảng ánh xạ.
- `src/server/db/schema.ts` (Drizzle) viết tay khớp SQL; test integration so cột, ràng buộc, index của hai bên. Mỗi migration có test up → down → up.

## Role
- Local: `docker compose` tạo `app_migrator`, `app_runtime` và DB `barber_dev` khi khởi tạo volume (`docker/initdb/`). Test integration: globalSetup tạo hai role nếu chưa có (GT-10).
- Môi trường thật: chủ dự án hoặc `release-engineer` tạo hai role và DB (P6), không dùng mật khẩu local. `app_migrator` sở hữu DB và chạy DDL; `app_runtime` chỉ có quyền DML do migration cấp (T007).
  - Tạo role **trước** khi chạy `0003_audit_roles` (GRANT tới role chưa có thì migration lỗi và rollback). Gợi ý: `CREATE ROLE app_migrator LOGIN PASSWORD '...'`, `CREATE ROLE app_runtime LOGIN PASSWORD '...'` (không SUPERUSER, CREATEDB, CREATEROLE), `CREATE DATABASE <tên> OWNER app_migrator`. Mật khẩu thật để trong kho secret của môi trường, không ghi vào repo.
  - `app_migrator` cần quyền tạo extension `btree_gist` (extension "trusted", chủ DB tạo được) cho `0001_catalog`.
  - `app_runtime` không được có quyền `CREATE` trên schema `public` hay trên DB. PostgreSQL 15 trở lên mặc định đã như vậy; test `TM-24` kiểm điều này trên DB test.
- Quyền của `app_runtime` (`0003_audit_roles`): `SELECT, INSERT, UPDATE, DELETE` trên các bảng danh mục và lịch; chỉ `SELECT, INSERT` trên `service_audit`; không sở hữu bảng nào, không DDL. Bảng mới ở migration sau phải tự `GRANT` cho `app_runtime` trong chính migration đó (không dùng `ALTER DEFAULT PRIVILEGES`).
- `service_audit` chỉ thêm: trigger chặn `UPDATE`/`DELETE`/`TRUNCATE` với mọi role, kể cả `app_migrator`.
