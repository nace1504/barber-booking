# Kiến trúc

> Bản đồ để người và agent hiểu dự án nhanh. Cập nhật khi đổi module hoặc luồng dữ liệu.
> Trạng thái: **đề xuất ở P2 của F1 (2026-11-28), chờ duyệt G2.** Stack theo ADR-0001, nhất quán dữ liệu theo ADR-0002 (cả hai "Đề xuất"). Chưa có code.

## Tổng quan
Website đặt lịch cắt tóc cho một thương hiệu có 3 cơ sở. Khách (không đăng nhập) chọn cơ sở, dịch vụ, thợ, giờ rồi để lại tên + SĐT (F3). Nhân viên đăng nhập (F2) với một trong hai vai trò: chủ thương hiệu (toàn chuỗi) hoặc quản lý cơ sở (một cơ sở). Nhân viên quản lý danh mục và giờ làm (F1) và theo dõi lịch từng cơ sở (F4).

Hệ thống là một app Next.js (TypeScript, Node runtime) kèm một PostgreSQL được quản lý, cùng vùng Singapore. Vùng hosting chờ Câu hỏi mở Q1 trong `docs/features/6-catalog/plan.md`. Mọi ngày giờ theo giờ Việt Nam (UTC+7); chỉ tiếng Việt.

## Sơ đồ
```text
[Khách - trình duyệt] ----HTTPS---->+
                                    |   Next.js app (Render, Singapore)
[Nhân viên - trình duyệt] -HTTPS--->+   ├─ src/app/(public)   trang khách        -> catalog.publicCatalog, booking (F3)
     (cookie session F2)            |   ├─ src/app/(admin)    trang quản trị      -> Server Actions
                                    |   ├─ src/server/auth    getActor (F2), authorize (F1)
                                    |   ├─ src/server/catalog quy tắc F1, availability (hàm thuần)
                                    |   ├─ src/server/booking (F3)  src/server/appointments (F4)
                                    |   └─ src/server/db      Drizzle, withLocationLock, ánh xạ lỗi
                                    v
                         PostgreSQL 17+ (Neon, Singapore, TLS)
                         role app_runtime (DML) | role app_migrator (DDL, chỉ khi migrate)
```

## Module
| Module | Đường dẫn | Trách nhiệm | Phụ thuộc vào | Feature |
| --- | --- | --- | --- | --- |
| Trang khách | `src/app/(public)/` | Hiển thị danh sách dành cho khách, luồng đặt lịch | `server/catalog` (đọc công khai), `server/booking` | F1 (đọc), F3 |
| Trang quản trị | `src/app/(admin)/admin/` | Màn hình nhân viên; Server Actions mỏng: parse input, gọi lớp dịch vụ | `server/auth`, `server/catalog`, `server/appointments` | F1, F2, F4 |
| Xác thực, kiểm quyền | `src/server/auth/` | `getActor()` từ session (F2); `authorize(actor, action, locationId)` theo ma trận D1, mặc định từ chối (F1) | `server/db` | F1, F2 |
| Danh mục và giờ làm | `src/server/catalog/` | Cơ sở, dịch vụ (+ nhật ký), thợ, gán dịch vụ, giờ mở cửa, ca, ngoại lệ, ngày nghỉ, lịch tuần; `availability.ts` (hàm thuần: thời gian khả dụng, mốc khả dĩ), `schedule-data.ts` (`loadScheduleData`: nạp dữ liệu lịch một câu lệnh), `eligibility.ts` (`eligibleBarbers`: thợ đủ điều kiện); `index.ts` (barrel cho Server Action quản trị), `internal.ts` (entry riêng của bốn hàm nội bộ không actor cho F3/F4, Server Action không import); `public-read.ts` (DTO công khai) | `server/auth`, `server/db`, `lib` | F1 |
| Đặt lịch | `src/server/booking/` | Khung giờ trống, tạo lịch hẹn, chống đặt ảo | `server/catalog` (availability), `server/db` | F3 |
| Lịch cơ sở | `src/server/appointments/` | Xem, nhập, hủy, dời lịch hẹn | `server/auth`, `server/db` | F4 |
| Móc test | `src/server/test-hooks/` | Móc chỉ chạy khi `NODE_ENV=test` và `TEST_HOOKS=1` (độ trễ, bỏ kiểm version, đếm lần thử lại); ngoài điều kiện đó là no-op | - | F1 |
| Truy cập dữ liệu | `src/server/db/` | Schema, kết nối, giao dịch có khóa (`withLocationLock`, `withServiceLock`), thử lại khi deadlock/hết thời gian chờ khóa, ánh xạ lỗi ràng buộc ra thông báo tiếng Việt | PostgreSQL | F1 |
| Migration | `migrations/` | DDL, `CHECK`, `EXCLUDE`, trigger, role/GRANT | - | Mọi feature |
| Tiện ích | `src/lib/` | Định dạng VN (giá, giờ, ngày), chuyển HH:mm sang số phút, chuẩn hóa tên (NFC, trim) và SĐT; `service-audit.ts` (bảng khóa nhật ký dịch vụ → nhãn, dùng chung server và giao diện) | - | F1 |
| Test | `tests/unit`, `tests/integration`, `tests/e2e` | Vitest (unit, integration với Postgres thật), Playwright | - | Mọi feature |

Mỗi module lớn nên có `CLAUDE.md` riêng (mẫu: `docs/templates/module-CLAUDE.md`).

## Dữ liệu
Chi tiết ở `docs/features/6-catalog/plan.md`, mục "Mô hình dữ liệu".
- **F1:** `location`, `service`, `service_audit` (chỉ thêm), `barber`, `barber_service`, `opening_hours`, `shift_template`, `shift_exception`, `location_closure`, `barber_time_off`. Extension `btree_gist`.
- **F2:** `staff_user`, `session`.
- **F3/F4:** `appointment`, có FK `RESTRICT` tới cơ sở/thợ/dịch vụ và `EXCLUDE` chống đặt trùng. Giá và thời lượng lưu lúc đặt. Ẩn danh tên/SĐT sau 12 tháng.

## Luồng dữ liệu chính
1. **Ghi danh mục (F1):**
   1. Nhân viên gửi Server Action.
   2. `getActor()`.
   3. Validate (zod).
   4. Lớp dịch vụ mở giao dịch, lấy `location_id` đích từ DB, `authorize`, khóa `location FOR UPDATE`, kiểm và tăng version của đơn vị (409 nếu bản đọc đã cũ).
   5. Kiểm quy tắc (ví dụ D19 liệt kê ca vướng), ghi (kèm `service_audit` nếu là dịch vụ), commit.
   6. Ràng buộc DB là tuyến chặn cuối (ADR-0002).
2. **Đọc công khai (F1 → F3):** `publicCatalog()` trả cơ sở/dịch vụ/thợ đang hoạt động, chỉ các cột công khai.
3. **Tính khả dụng (F1, F3 dùng; hàm nội bộ, không có actor):** `eligibleBarbers(locationId, serviceId)` lọc thợ đủ điều kiện (thợ, dịch vụ, cơ sở đang hoạt động, có gán dịch vụ; một câu lệnh); `loadScheduleData(locationId, from, to)` nạp dữ liệu lịch làm việc của cơ sở cho dải ≤ 31 ngày trong một câu lệnh và đánh chỉ mục sẵn; rồi hàm thuần `computeAvailability`/`possibleStarts`. Cả bốn hàm lấy từ `src/server/catalog/internal.ts`, không từ `index.ts`.
4. **Đặt lịch (F3, dự kiến):**
   1. Khách gửi form.
   2. Kiểm giới hạn chống đặt ảo.
   3. Giao dịch khóa `location FOR SHARE` + `service FOR SHARE`.
   4. Kiểm khả dụng và cửa sổ đặt.
   5. `INSERT appointment` (`EXCLUDE` chặn trùng).
   6. Trả `public_token`.
5. **Ẩn danh 12 tháng (F3, dự kiến):** job hằng ngày xóa tên/SĐT của lịch hẹn kết thúc quá 12 tháng.

## Ràng buộc và quy ước xuyên suốt
- **Kiểm quyền chỉ ở lớp dịch vụ (`src/server/*`)**, không ở middleware hay giao diện. `location_id` đích luôn lấy từ DB, không tin client.
- **Mọi giao dịch ghi đi qua `withLocationLock` / `withServiceLock`**. Thứ tự khóa: `location` → `service` → hàng con (ADR-0002).
- Ràng buộc dữ liệu khai báo ở DB (`UNIQUE`, `CHECK`, `EXCLUDE`, FK); ứng dụng kiểm trước chỉ để có thông báo rõ.
- **Kiểm phiên bản (ADR-0002 Q5):**
  - Mọi thao tác ghi trừ tạo mới gửi `expectedVersion` của đơn vị phiên bản: `location.version`, `location.schedule_version`, `service.version`, `barber.version`, `barber.services_version`, `barber.schedule_version`.
  - Máy chủ ghi kèm `WHERE id = ? AND version = ?`. Lệch thì 409 `VERSION_CONFLICT` "Dữ liệu đã bị người khác thay đổi, vui lòng tải lại"; thiếu thì 400 `VERSION_REQUIRED`.
  - Thứ tự kiểm: xác thực → validate → tồn tại (404, QĐ-G2-2: 404 trước 403) → quyền → khóa (0 hàng: 404) → version (0 hàng: 404; lệch: 409) → không đổi gì thì không ghi → quy tắc nghiệp vụ → ghi.
  - Hết lượt thử lại do khóa/deadlock thì 503 `BUSY`.
  - Khóa giữ ràng buộc nhiều bảng; version chặn mất cập nhật.
  - Test: VC-1..VC-14 trong plan F1.
- **Cờ chỉ dành cho dev/test:** `AUTH_DEV_STUB` và `TEST_HOOKS` (móc test trong `src/server/test-hooks/`). App từ chối khởi động ở production nếu có cờ (`assertSafeRuntimeConfig`): `register()` trong `src/instrumentation.ts` (mọi runtime trừ `edge`) gọi `src/server/startup-check.ts`, chạy `assertSafeRuntimeConfig` và thoát mã 1 khi bị từ chối; ngoài allowlist `NODE_ENV ∈ {development, test}` còn chặn theo chế độ build: bản `next build` luôn từ chối cờ bất kể `NODE_ENV` lúc chạy (`next start` giữ `NODE_ENV` có sẵn), và trong bản đó bản giả đăng nhập lẫn móc test không bao giờ bật (`src/server/build-mode.ts`). Sau đó `startup-check.ts` gọi `readDbConfig()` (chỉ đọc biến, không kết nối DB): bản build thiếu `DATABASE_URL` (hoặc cấu hình DB sai) ghi `startup.invalid_db_config` (chỉ tên biến) và thoát mã 1 ngay lúc khởi động (R4-G3).
- Giờ trong ngày lưu bằng số phút (`smallint`, bội số 30); ngày lưu bằng `date`; thứ theo ISO 1-7. "Hôm nay" tính ở DB theo `Asia/Ho_Chi_Minh`. Hiển thị luôn đặt `timeZone: 'Asia/Ho_Chi_Minh'`.
- Dữ liệu công khai đi qua DTO allowlist; không trả nguyên hàng DB ra ngoài.
- Không cache dữ liệu danh mục (NFR-004).
- Log có cấu trúc, che `password`, `cookie`, `phone`, `customer_*`; không log body request.
- Truy vấn tham số hóa; không `dangerouslySetInnerHTML`.
- Test integration chạy trên PostgreSQL thật (Docker local, service container ở CI).
- CI và local đều dùng PostgreSQL 17 (`docker-compose.yml`, service container trong `ci.yml`); mỗi file test integration có DB riêng nhân bản từ DB mẫu đã migrate (`CREATE DATABASE ... TEMPLATE`, `tests/integration/helpers/db.ts`).
- Code và comment tiếng Anh; giao diện và tài liệu tiếng Việt.

## Quyết định thiết kế
Xem `docs/adr/`:
- ADR-0001: stack (Next.js + PostgreSQL, Render + Neon), Đề xuất.
- ADR-0002: nhất quán khi ghi đồng thời (ràng buộc DB + khóa hàng cơ sở + kiểm phiên bản), Đề xuất.

Threat model: `docs/reports/6-catalog/threat-model.md`.
