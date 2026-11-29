# Migration

File SQL viết tay, chạy bằng `scripts/migrate.mjs` (không dùng drizzle-kit, xem GT-3 trong `docs/features/6-catalog/tasks.md`).

- Tên file: `NNNN_tên.up.sql` và `NNNN_tên.down.sql` (bốn chữ số, chữ thường, `_`). Mỗi phiên bản phải có đủ cả hai file.
- Mỗi migration chạy trong một giao dịch riêng, có khóa advisory để hai lần chạy không chồng nhau; phiên bản đã áp ghi ở bảng `schema_migrations`.
- Lệnh: `node scripts/migrate.mjs up | down [--all] | status`, đọc `DATABASE_MIGRATOR_URL` (role `app_migrator`, không phải role runtime). Cờ `--local` cho phép dùng DB của `docker compose` khi chưa đặt biến, chỉ khi `NODE_ENV` đúng `development` hoặc `test` (không đặt, rỗng, `production`, giá trị khác: từ chối). `--node-env=development` là giá trị `NODE_ENV` giả định khi biến chưa đặt (npm script dùng cờ này); `NODE_ENV` đã đặt luôn thắng. Ở local: `npm run db:up`, `npm run db:migrate`, `npm run db:migrate:down`.
- Có `--local` mà `DATABASE_MIGRATOR_URL` đã đặt (khác rỗng) thì lệnh báo lỗi, chỉ nêu tên biến, thoát mã 1 và không chạy migration (R5-G1). `--node-env` không kèm `--local` là lỗi cú pháp, thoát mã 2 (R5-G5).
- Lưu ý (R5-G6): `npm run db:migrate` và `npm run db:migrate:down` luôn truyền `--local --node-env=development`, nên trên máy không đặt `NODE_ENV` lệnh vẫn được nhận như môi trường development (kể cả khi lỡ chạy trên một máy không phải máy dev). Hậu quả giới hạn: lệnh chỉ rơi về DB local mặc định `localhost:5432` (container `docker compose`); nếu `DATABASE_MIGRATOR_URL` đã đặt thì sau R5-G1 lệnh từ chối chạy thay vì dùng URL đó. Máy có `NODE_ENV` đã đặt khác `development`/`test` (ví dụ `production`) thì `--local` bị từ chối. Ở môi trường thật, chạy thẳng `node scripts/migrate.mjs up` với `DATABASE_MIGRATOR_URL`, không qua npm script.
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
- Quyền của `app_runtime` (`0003_audit_roles`): `SELECT, INSERT, UPDATE, DELETE` trên các bảng danh mục và lịch; chỉ `SELECT, INSERT` trên `service_audit`; không có quyền nào trên `schema_migrations` và trên sequence identity `service_audit_id_seq` (giá trị identity do server cấp, không cần GRANT); không sở hữu bảng nào, không DDL.
- `service_audit` chỉ thêm đối với `app_runtime` và mã ứng dụng: runtime không có quyền `UPDATE`/`DELETE`/`TRUNCATE`, và trigger chặn mọi lệnh `UPDATE`/`DELETE`/`TRUNCATE` thông thường của bất kỳ role nào (kể cả `app_migrator`). Owner của bảng (`app_migrator`) hoặc superuser vẫn có thể tắt hoặc xóa trigger; đó là thay đổi DDL, chỉ làm qua migration.

## Quy tắc GRANT cho bảng mới
- Mỗi migration tạo bảng (hoặc view, sequence dùng trực tiếp) phải tự `GRANT` cho `app_runtime` **quyền tối thiểu** mà ứng dụng cần, ngay trong chính migration đó; file down tương ứng `REVOKE` các quyền đó (hoặc `DROP` đối tượng). Không cần quyền nào thì không GRANT.
- **Không dùng `ALTER DEFAULT PRIVILEGES`**: quyền phải thấy được ngay trong migration tạo bảng.
- Ngoại lệ đã có: bảng của `0001_catalog` và `0002_schedule` được cấp quyền gộp ở `0003_audit_roles` (T007), trước khi có quy tắc này. Quy tắc áp cho mọi migration từ `0004` trở đi.
- Test `TM-24` trong `tests/integration/db/audit-roles.test.ts` so quyền thực tế của `app_runtime` trên **mọi** bảng và sequence của schema `public` với một bảng kỳ vọng viết tay, và kiểm `pg_default_acl` không có dòng nào cho `app_runtime`. Thêm bảng mới thì phải thêm dòng vào bảng kỳ vọng đó, nếu không test đỏ.
