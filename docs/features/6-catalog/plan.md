# Thiết kế: F1 Danh mục và giờ làm
Spec: `spec.md` (đã duyệt G1 2026-11-28) · Trạng thái: Đã duyệt G2 2026-11-28 (chọn a, kèm QĐ-G2-1, QĐ-G2-2) · Ngày: 2026-11-28
Issue: #6 · Nhánh: `feat/6-catalog`
ADR: `docs/adr/0001-tech-stack.md`, `docs/adr/0002-concurrent-write-consistency.md` (cả hai "Đã duyệt" ở G2)
Threat model: `docs/reports/6-catalog/threat-model.md`

## Phương án

### 1. Stack cho toàn dự án (chi tiết ở ADR-0001)
| | A: Next.js (TypeScript) + PostgreSQL được quản lý | B: Supabase (Postgres + Auth + RLS) + SPA | C: Laravel + MySQL shared hosting |
| --- | --- | --- | --- |
| Mô tả | Một app Next.js (Node runtime) chứa giao diện và lớp dịch vụ; Postgres (Neon, Singapore); app trên Render Starter (Singapore) | SPA tĩnh gọi thẳng API của Supabase; quyền bằng RLS; logic ghi bằng hàm RPC | App PHP truyền thống trên hosting trong nước |
| Ưu | `EXCLUDE`/khoảng/FK/khóa hàng; một ngôn ngữ; test dễ; khóa nhà cung cấp thấp; khớp template Node | Đăng nhập có sẵn; free tier rộng; vẫn là Postgres | Rẻ nhất; dữ liệu ở Việt Nam |
| Nhược | Tự làm đăng nhập (F2); hai nhà cung cấp; Neon Free có cold start | Logic rải ở RLS/RPC, khó test và review; bề mặt API lớn cho khách ẩn danh; prod cần Pro | Không có `EXCLUDE`; CI/CD kém; lệch template |
| Chi phí prod/tháng | khoảng 8 USD (F1+F2); khoảng 13-33 USD (từ F3) | khoảng 26 USD | khoảng 3-6 USD |

### 2. Cơ chế nhất quán khi ghi đồng thời (NFR-007; chi tiết ở ADR-0002)
| | A: Ràng buộc DB + khóa hàng cơ sở (READ COMMITTED) | B: SERIALIZABLE + thử lại |
| --- | --- | --- |
| Mô tả | `UNIQUE`/`CHECK`/`EXCLUDE`/FK cho ràng buộc trong bảng. Mọi ghi thuộc cơ sở B khóa `location` B `FOR UPDATE` trước khi kiểm và ghi | Mọi giao dịch ghi chạy SERIALIZABLE. Postgres tự hủy giao dịch xung đột (`40001`), ứng dụng thử lại |
| Ưu | Xác định, dễ test, thông báo lỗi rõ (D19 liệt kê ca), DB là tuyến cuối | Không phải nhớ khóa |
| Nhược | Phải đi qua helper khóa ở mọi đường ghi | Dương tính giả khi quét theo dải; vòng thử lại khắp nơi; khó test xác định |

### 3. Tính thời gian khả dụng (FR-014)
| | A: Hàm thuần TypeScript trên dữ liệu nạp một lần | B: Truy vấn SQL (range, `generate_series`) |
| --- | --- | --- |
| Mô tả | Một truy vấn nạp giờ mở cửa, ngày nghỉ, mẫu tuần, ngoại lệ của cơ sở cho dải ngày; hàm thuần `computeAvailability()` tính | Tính trực tiếp bằng SQL |
| Ưu | Unit test bằng đúng ví dụ số của spec (R1); F3 dùng lại; không phụ thuộc DB khi test | Ít dữ liệu truyền |
| Nhược | Truyền nhiều dòng hơn (vẫn chỉ vài trăm dòng ở quy mô A1) | SQL khó đọc, khó test theo ví dụ, khó bảo trì |

### 4. Xung đột "mất cập nhật" khi hai người sửa cùng dữ liệu (quyết định của chủ dự án trước G2; chi tiết ở ADR-0002 Q5)
| | A: Kiểm phiên bản (optimistic concurrency, cột `version`) | B: Người lưu sau thắng (last-write-wins) |
| --- | --- | --- |
| Mô tả | Client gửi `version` đã đọc; máy chủ ghi kèm `WHERE id = ? AND version = ?` và tăng `version`; 0 hàng bị ảnh hưởng thì từ chối với lỗi xung đột, không ghi gì | Lần lưu sau ghi đè lần trước, không báo |
| Ưu | Không ai vô tình ghi đè thay đổi của người khác; người dùng biết phải tải lại; rẻ (một cột, một điều kiện) | Đơn giản nhất; không có lỗi mới cho người dùng |
| Nhược | Thêm một loại lỗi người dùng phải xử lý (tải lại rồi làm lại); mọi form phải mang `version`; đơn vị phiên bản thô thì có xung đột "giả" | Mất thay đổi trong im lặng (ví dụ quản lý và chủ thương hiệu cùng sửa ca của một thợ) |

**Khuyến nghị:** chọn A ở cả bốn mục. Lý do:
- Stack A cho ràng buộc DB mạnh nhất với chi phí thấp nhất trong các phương án phù hợp template.
- Cơ chế A đáp ứng NFR-007 một cách xác định và dùng lại được cho F3.
- Cách tính A giảm rủi ro R1 nhờ test theo ví dụ.
- Kiểm phiên bản A do chủ dự án yêu cầu: tránh mất cập nhật trong im lặng.

ADR: `docs/adr/0001-tech-stack.md`, `docs/adr/0002-concurrent-write-consistency.md`.

## Thiết kế được chọn

### Thành phần/module bị ảnh hưởng
F1 là tính năng đầu tiên, nên tạo khung dự án. Bảng module đầy đủ ở `docs/architecture.md`.

| Module | Đường dẫn | F1 làm gì |
| --- | --- | --- |
| Giao diện quản trị | `src/app/(admin)/admin/...` | Màn hình cơ sở, dịch vụ, nhật ký, thợ, giờ mở cửa, ca, ngày nghỉ, lịch tuần. Server Actions mỏng: parse input, gọi lớp dịch vụ, trả kết quả/thông báo |
| Trang khách | `src/app/(public)/...` | Chỉ đọc "danh sách dành cho khách" (FR-015) để F3 dựng tiếp. F1 có thể chỉ cung cấp hàm đọc, chưa cần trang |
| Lớp dịch vụ danh mục | `src/server/catalog/` | Toàn bộ quy tắc FR-001..FR-016: validate (zod), kiểm quyền, giao thức khóa, ghi nhật ký. `availability.ts` là hàm thuần (FR-014). `public-read.ts` trả DTO công khai (FR-015, FR-016(5)) |
| Kiểm quyền | `src/server/auth/` | F1 định nghĩa giao diện `Actor` và `authorize()`. F2 cài đặt phần lấy `Actor` từ session |
| Truy cập dữ liệu | `src/server/db/` | Schema Drizzle, kết nối, `withLocationLock`/`withServiceLock`, thử lại khi gặp `40P01`/`55P03`/`40001`, ánh xạ lỗi ràng buộc ra thông báo (ADR-0002 Q3) |
| Migration | `migrations/` | SQL: bảng, `CHECK`, `EXCLUDE`, trigger, role/GRANT |
| Tiện ích dùng chung | `src/lib/` | Định dạng VN (giá "1.500.000 đ", "HH:mm", "dd/mm/yyyy"), chuyển `HH:mm` sang số phút, chuẩn hóa tên (NFC, trim), chuẩn hóa SĐT |
| Test | `tests/unit`, `tests/integration`, `tests/e2e` | Xem Chiến lược kiểm thử |

### Giao diện với F2 (G-1)
```text
type Role = 'owner' | 'manager'
type Actor = { userId: string; displayName: string; role: Role; locationId: string | null } // manager: locationId bắt buộc
getActor(): Promise<Actor | null>   // F2 cài đặt từ session; null = chưa đăng nhập
authorize(actor, action, targetLocationId | null): void  // ném lỗi Forbidden; F1 cài đặt theo ma trận D1
```
- Trước khi có F2, `getActor()` dùng một bản giả **chỉ bật khi `NODE_ENV` đúng chính xác `development` hoặc `test` và có cờ `AUTH_DEV_STUB=1`, và không bao giờ bật trong bản build production**. App từ chối khởi động nếu cờ này có khai báo khi `NODE_ENV` ngoài allowlist, hoặc trong bản build production bất kể `NODE_ENV` lúc chạy (sửa sau G2, xem "Thay đổi sau G2" TĐ-1, TĐ-2). F2 thay bản giả này. Không triển khai công khai trước F2 (NFR-008, threat TM-06).
- Mặc định là từ chối: action nào không có trong ma trận thì bị từ chối.

### Cờ chỉ dành cho dev/test và chặn khởi động ở production
Hai loại cờ chỉ được tồn tại khi `NODE_ENV` là `development` hoặc `test`, ngoài bản build production (sửa sau G2, TĐ-1, TĐ-2):
- **`AUTH_DEV_STUB=1`:** bật bản giả `getActor()` (ở trên).
- **`TEST_HOOKS=1`:** bật các móc chỉ dùng trong test. Gồm: chèn độ trễ giữa "kiểm" và "ghi" (ADR-0002 test (d)); bỏ qua kiểm phiên bản (biến thể NFR-007 (c)); chèn độ trễ giữa bước tìm thực thể và bước khóa (VC-8 (4)); đếm số lần thử lại (VC-11).
  - Mã móc nằm trong một module duy nhất `src/server/test-hooks/`. Mọi điểm gọi đi qua `testHooks.run(name)`, và hàm này là no-op trừ khi `NODE_ENV === 'test'` **và** `TEST_HOOKS=1`; trong bản build production luôn là no-op, bất kể `NODE_ENV` lúc chạy (sửa sau G2, TĐ-2).

Chặn khởi động:
- Hàm `assertSafeRuntimeConfig(env)` chạy đầu tiên khi app khởi động (instrumentation hook của Next.js, `register()`; chỉ bỏ qua khi `NEXT_RUNTIME === 'edge'`). Next mở cổng khoảng 150 ms trước `register()` nhưng giữ mọi request tới khi `register()` xong, nên không request nào được trả lời khi kiểm thất bại (đã chấp nhận; sửa sau G2, TĐ-2).
- Nếu `AUTH_DEV_STUB` hoặc `TEST_HOOKS` có khai báo (giá trị bất kỳ, kể cả `0`/rỗng) mà `NODE_ENV` không đúng chính xác `development` hoặc `test` (allowlist; ví dụ `production`, `Production`, `staging`, rỗng, không đặt), **hoặc** mã đang chạy là bản build production (`isProductionBuild()`, bất kể `NODE_ENV` lúc chạy), thì app ghi một dòng lỗi (không in giá trị biến nào) rồi thoát với mã khác 0. Nền tảng hosting thấy app không khỏe và giữ bản cũ (sửa sau G2, TĐ-1, TĐ-2).
- `isProductionBuild()` (`src/server/build-mode.ts`) là hằng build: `next build` thay biểu thức `process.env.NODE_ENV` bằng `'production'`. Cần vì `next start` không ép `NODE_ENV=production` mà giữ giá trị có sẵn. Cũng vì vậy chuỗi kết nối DB local mặc định không bao giờ dùng trong bản build production (sửa sau G2, TĐ-2).
- Staging chạy bản build production, nên móc và bản giả không chạy được ở staging. Test có móc chỉ chạy ở local/CI với `NODE_ENV=test`, ngoài bản build production.

Test (dòng TH-1 ở Chiến lược kiểm thử):
- Unit test `assertSafeRuntimeConfig` theo bảng: `NODE_ENV` ngoài allowlist (`production` và các giá trị khác) + `TEST_HOOKS=1` ném lỗi; + `AUTH_DEV_STUB=1` ném lỗi; + cả hai đã khai báo nhưng rỗng ném lỗi; không có cờ thì qua; `NODE_ENV=test` + `TEST_HOOKS=1` thì qua (sửa sau G2, TĐ-1).
- Unit test `testHooks.run` là no-op khi `NODE_ENV` khác `test` dù có cờ.
- Một smoke test khởi động bản build production với `TEST_HOOKS` có khai báo và kiểm tiến trình thoát với mã khác 0 và không trả lời request nào (sửa sau G2, TĐ-2).

### Luồng dữ liệu
**Ghi (mọi thao tác trong ma trận D1):**
```text
Trình duyệt nhân viên --(Server Action, cookie session)--> Next.js
  -> getActor() (F2) ; null => 401
  -> parse + validate input (zod; NFC, trim; độ dài; định dạng; có expectedVersion)   -> 400 VERSION_REQUIRED / 422
  -> catalogService.<op>(actor, input)
       BEGIN (READ COMMITTED); SET LOCAL lock_timeout, statement_timeout
       resolve targetLocationId từ DB (không tin client)   -> 404 nếu không tồn tại
       authorize(actor, op, targetLocationId)            -> 403
       SELECT location FOR UPDATE   [service FOR SHARE/UPDATE nếu cần]   -> 0 hàng: 404 (bị xóa giữa chừng)
       SELECT <hàng đơn vị> ... FOR UPDATE                -> 0 hàng: 404 ; version lệch: 409 VERSION_CONFLICT
       so input đã chuẩn hóa với dữ liệu hiện tại          -> không đổi gì: trả ok, newVersion = version hiện tại, không ghi
       kiểm quy tắc nghiệp vụ (dữ liệu mới nhất)          -> 409 RULE_VIOLATION / 422 + thông báo tiếng Việt
       UPDATE <đơn vị> SET ..., version = version + 1 WHERE id = ? AND version = ?   (0 hàng: không thể xảy ra khi đã khóa; nếu có thì 409)
       INSERT/UPDATE/DELETE dữ liệu con ; [INSERT service_audit cho dịch vụ]
       COMMIT ; lỗi ràng buộc DB -> ánh xạ thông báo ; 40P01/55P03/40001 -> thử lại tối đa 2 lần, rồi 503 BUSY
  -> revalidate trang liên quan (NFR-004: không cache dữ liệu danh mục)
```

**Đọc quản trị:** `getActor()`, rồi `authorize(read)`. Quản lý chỉ đọc cơ sở mình (ma trận D1). Riêng danh sách dịch vụ toàn chuỗi thì quản lý đọc được (G-11).

**Đọc công khai (khách):** hàm `publicCatalog()`, truy vấn chỉ chọn các cột công khai (allowlist) và chỉ lấy thực thể đang hoạt động (FR-015, FR-016(5)). Không bao giờ trả trạng thái ngừng, lý do nghỉ, nhật ký.

**Tính khả dụng (F1 cung cấp, F3/F4 dùng):**
```text
loadScheduleData(locationId, fromDate, toDate)  -- 1 lần đọc: location, opening_hours, location_closure,
                                                   barber (+active), shift_template, shift_exception, barber_time_off
computeAvailability(data, barberId, date) -> Interval[]          (hàm thuần)
possibleStarts(availability, durationMin) -> minute[]            (hàm thuần; FR-014 (4)-(6))
eligibleBarbers(locationId, serviceId) -> barberId[]             (FR-015)
```

### Các luồng chính
1. **Lưu ca mẫu tuần của một thứ (FR-009, FR-010, NFR-007):**
   - Input là toàn bộ danh sách ca của (thợ, thứ X), có thể rỗng (thứ đó không có ca), kèm `barber.schedule_version` đã đọc.
   - Khóa cơ sở của thợ, rồi kiểm và tăng `schedule_version` (sai thì 409).
   - Kiểm định dạng.
   - Kiểm từng ca nằm trong `opening_hours` của thứ đó (D5). Thứ đóng cửa thì từ chối, thông báo nêu giờ mở cửa.
   - Kiểm các ca trong danh sách không chồng nhau để có thông báo rõ.
   - `DELETE` các ca mẫu của (thợ, X) rồi `INSERT` danh sách mới, trong cùng giao dịch. `EXCLUDE` là tuyến cuối.
   - Kiểu "thay toàn bộ một thứ" khớp với form chỉnh mẫu tuần và cùng kiểu với ngoại lệ.
2. **Lưu ngoại lệ ngày D (FR-009, D21):**
   - Input là danh sách ca, không được rỗng, kèm `barber.schedule_version`.
   - D ≥ hôm nay (giờ VN, tính ở DB).
   - D ≤ hôm nay + 365 (cận trên ngày). Hôm nay + 365 được nhận, hôm nay + 366 bị từ chối với 409 `RULE_VIOLATION` "Chỉ được chọn ngày trong vòng 365 ngày tới (đến {dd/mm/yyyy}). Hãy chọn lại ngày", trong đó {dd/mm/yyyy} là hôm nay + 365. Kiểm ở tầng ứng dụng, trong giao dịch, "hôm nay" lấy từ DB (CHECK ở DB không dùng được `now()`). Chạy ngay sau kiểm ngày đã qua, trước bước "không đổi gì". Dùng chung một hằng số (365) và một helper với luồng 4. Không áp cho xóa ngoại lệ (sửa sau G2, TĐ-3).
   - Khóa cơ sở, kiểm và tăng `schedule_version`.
   - Kiểm từng ca theo giờ mở cửa của thứ ứng với D, kiểm các ca trong danh sách không chồng nhau.
   - `DELETE` mọi ca ngoại lệ của (thợ, D) rồi `INSERT` danh sách mới, trong cùng giao dịch.
   - Xóa ngoại lệ = `DELETE` các dòng của (thợ, D), cũng kiểm và tăng `schedule_version`.
3. **Đổi giờ mở cửa thứ X (FR-008, D19, G-6):**
   - Khóa cơ sở, kiểm và tăng `location.schedule_version`.
   - Truy vấn mọi ca mẫu tuần thứ X của thợ thuộc cơ sở, cùng mọi ca ngoại lệ có `work_date ≥ hôm nay` và `isodow(work_date) = X`, nằm ngoài khoảng mới. Đổi sang "đóng cửa" thì mọi ca đó đều vướng.
   - Có ca vướng thì rollback, trả một thông báo liệt kê tất cả, sắp theo tên thợ rồi theo ngày/giờ.
   - Không có ca vướng thì upsert/xóa dòng `opening_hours`.
4. **Ngày nghỉ (FR-011):**
   - Khoảng ngày có `start ≥ hôm nay`. Ngoại lệ khi sửa: `start` bằng đúng ngày bắt đầu đang lưu thì được nhận kể cả khi ngày đó đã qua (khoảng đang diễn ra), nhưng khi đó ngày cuối phải ≥ hôm nay, nếu không thì 409 `RULE_VIOLATION` "Ngày kết thúc nghỉ không thể trước hôm nay ({dd/mm/yyyy}). Muốn bỏ các ngày nghỉ từ hôm nay trở đi, hãy xóa ngày nghỉ này (các ngày đã qua được giữ lại)" (sửa sau G2, TĐ-4).
   - Thứ tự kiểm khi sửa: khoảng đang lưu đã kết thúc → ngày đã qua (kèm ngoại lệ trên) / ngày cuối trước hôm nay → cận trên 365 → không đổi gì → trùng (sửa sau G2, TĐ-4).
   - Ngày cuối khoảng ≤ hôm nay + 365: cùng hằng số, cùng helper, cùng thông báo và cùng vị trí kiểm như luồng 2. Áp cho thêm và sửa (kiểm khoảng mới), cho cả ngày nghỉ cơ sở và ngày nghỉ thợ; không áp cho xóa (sửa sau G2, TĐ-3).
   - Khóa cơ sở, kiểm và tăng `location.schedule_version` (ngày nghỉ cơ sở) hoặc `barber.schedule_version` (ngày nghỉ thợ).
   - `INSERT` (khoảng `daterange` đóng hai đầu). `EXCLUDE` chặn chồng nhau.
   - Xóa/sửa theo giả định GA-6. Sửa có hai nhánh (sửa sau G2, TĐ-4):
     - Giữ ngày bắt đầu đang lưu: `UPDATE` tại chỗ (giữ id, không tách hàng). Áp cho cả khoảng chưa bắt đầu và khoảng đang diễn ra; chỉ đổi lý do hoặc chỉ đổi ngày cuối đều đi nhánh này. Đổi lý do áp cho cả hàng, kể cả các ngày đã qua (ngày và lịch đã qua không đổi, chỉ đổi ghi chú).
     - Đổi ngày bắt đầu (ngày mới ≥ hôm nay): xóa + thêm trong một giao dịch (id mới); khoảng đang diễn ra giữ phần đã qua ở hàng cũ.
     - Gửi lại y như cũ (cùng khoảng, cùng lý do), kể cả với khoảng đang diễn ra: không đổi gì, không ghi, không tăng version (VC-13 (b)).
5. **Xóa cơ sở (FR-007, D20):**
   - Chỉ chủ thương hiệu.
   - Khóa cơ sở, kiểm `location.version` (sai thì 409), đếm thợ. Còn thợ thì từ chối "phải xóa thợ trước".
   - `DELETE`: giờ mở cửa và ngày nghỉ bị xóa theo nhờ `CASCADE`. FK `RESTRICT` từ `barber` là tuyến cuối khi có người thêm thợ song song.
6. **Xóa thợ / dịch vụ (FR-007):** kiểm `barber.version` / `service.version` (sai thì 409), rồi `DELETE ... WHERE id = ? AND version = ?`; `CASCADE` xóa phần gán, ca, ngoại lệ, ngày nghỉ. Từ F3, FK `RESTRICT` từ `appointment` làm lệnh xóa thất bại, và lỗi được ánh xạ thành "chỉ có thể ngừng hoạt động" (D8, F3-5).
7. **Sửa dịch vụ (FR-002, FR-003):**
   - Khóa `service FOR UPDATE`, đọc giá trị cũ và `version`.
   - `version` khác giá trị client gửi thì rollback, 409.
   - `UPDATE ... SET ..., version = version + 1 WHERE id = ? AND version = ?`.
   - `INSERT service_audit` gồm các trường thực sự đổi, trong cùng giao dịch. Không đổi gì thì không ghi mục nào và không tăng `version`.

### Kiểm phiên bản (optimistic concurrency; thay GA-5 cũ, quyết định của chủ dự án)
**Đơn vị phiên bản.** Mỗi đơn vị là một cột `integer NOT NULL DEFAULT 1` trên một hàng. Cột tăng 1 ở mỗi lần ghi thành công vào đơn vị đó.

| Đơn vị (cột) | Bao phủ bảng/thao tác | Lý do chọn |
| --- | --- | --- |
| `location.version` | Sửa tên/địa chỉ/SĐT, ngừng, kích hoạt lại, xóa cơ sở | Hàng tự sửa trực tiếp |
| `location.schedule_version` | `opening_hours` (đặt giờ từng thứ), `location_closure` (thêm, sửa, xóa ngày nghỉ cơ sở) | `opening_hours` không có hàng cho thứ đóng cửa, nên không đặt version ở hàng con được. Ngày nghỉ là tập hàng thêm/xóa. Cả hai hiện trên cùng màn hình "giờ mở cửa và ngày nghỉ" của cơ sở. Tách khỏi `location.version` để sửa địa chỉ không làm hỏng form giờ mở cửa |
| `service.version` | Sửa (gồm giá, thời lượng), ngừng, kích hoạt lại, xóa dịch vụ | Hàng tự sửa trực tiếp; nhật ký ghi trong cùng giao dịch |
| `barber.version` | Đổi tên, ngừng, kích hoạt lại, xóa thợ | Hàng tự sửa trực tiếp |
| `barber.services_version` | `barber_service` (lưu toàn bộ tập dịch vụ của thợ: `setBarberServices(barberId, serviceIds[])`) | Form gán dịch vụ là danh sách ô chọn, lưu theo kiểu thay toàn bộ; không có hàng nào đại diện cho "tập rỗng" |
| `barber.schedule_version` | `shift_template` (lưu một thứ), `shift_exception` (lưu, xóa ngoại lệ một ngày), `barber_time_off` (thêm, sửa, xóa ngày nghỉ thợ) | Ba bảng cùng quyết định thời gian khả dụng của thợ và cùng hiện ở màn hình lịch của thợ. Người dùng quyết định dựa trên toàn bộ lịch đang thấy, nên đổi bất kỳ phần nào thì phần đang xem đã cũ. Dùng một đơn vị thì không cần thêm bảng cha cho ngoại lệ/ngày nghỉ. Xung đột "giả" (hai người sửa hai ngày khác nhau của cùng thợ) hiếm, vì mỗi cơ sở chỉ có một quản lý và chủ thương hiệu; cách xử lý chỉ là tải lại |

Không có version:
- **Tạo mới** cơ sở, dịch vụ, thợ: chưa có gì để ghi đè. Trùng tên do `UNIQUE` chặn.
- **`service_audit`**: chỉ thêm.

Thêm hàng con (ca, ngày nghỉ, gán dịch vụ) vẫn kiểm version của đơn vị cha, để mọi thao tác ghi vào một đơn vị theo cùng một quy tắc.

**Thao tác ngừng/kích hoạt lại và xóa có kiểm version không: có, mọi thao tác.**
- Người dùng ngừng hay xóa dựa trên trạng thái đang thấy. Nếu thực thể vừa bị đổi (ví dụ đổi tên, hoặc người khác vừa kích hoạt lại), phải tải lại trước.
- Xóa thợ chỉ kiểm `barber.version`, không kiểm `schedule_version`/`services_version`: xóa thợ là bỏ cả dữ liệu con, nên thay đổi lịch vừa xảy ra không đổi quyết định xóa.
- Xóa cơ sở chỉ kiểm `location.version`.

**Giao thức trên máy chủ (thứ tự kiểm cố định):**
1. Chưa đăng nhập → 401 `UNAUTHENTICATED`.
2. Validate input. Thiếu `expectedVersion`, hoặc không phải số nguyên dương → 400 `VERSION_REQUIRED` ("Thiếu thông tin phiên bản dữ liệu, vui lòng tải lại trang"). Input sai khác → 422 `VALIDATION_ERROR`.
   - "Số nguyên dương" nghĩa là số nguyên từ 1 đến 2.147.483.647 (giới hạn kiểu `integer` của cột). Giá trị 2.147.483.648 trở lên → 400.
3. Mở giao dịch; tìm thực thể và `location_id` đích. Không có → 404 `NOT_FOUND` ("Dữ liệu không còn tồn tại, vui lòng tải lại").
4. `authorize` → 403 `FORBIDDEN`. Kiểm quyền đứng trước kiểm phiên bản, để người không có quyền không dò được thực thể có đổi hay chưa. Thứ tự 404 trước 403 là quyết định QĐ-G2-2 (ở dưới).
5. Khóa `location FOR UPDATE` (và `service` nếu cần), theo ADR-0002 Q2. Lệnh khóa ra 0 hàng (cơ sở/dịch vụ bị xóa sau bước 3) → ROLLBACK, 404 `NOT_FOUND`.
6. Khóa và đọc hàng mang đơn vị phiên bản: `SELECT <cột version>, <các trường> FROM <bảng> WHERE id = $id FOR UPDATE`.
   - 0 hàng (thực thể bị xóa giữa chừng, ví dụ `deleteBarber` chạy xong trước khi ta lấy khóa) → ROLLBACK, 404 `NOT_FOUND`, **không phải** 409.
   - Version khác `expectedVersion`, dù nhỏ hơn hay lớn hơn → ROLLBACK, 409 `VERSION_CONFLICT` ("Dữ liệu đã bị người khác thay đổi, vui lòng tải lại"). Không ghi gì, kể cả nhật ký.
7. **Không đổi gì** (định nghĩa bên dưới) → COMMIT mà không ghi gì. Trả `ok`, `newVersion` = version hiện tại, không tăng version, không ghi nhật ký.
8. Kiểm quy tắc nghiệp vụ (D5, D19, D20...) → 409 `RULE_VIOLATION` hoặc 422 kèm danh sách/thông báo. ROLLBACK, version không tăng.
9. Ghi: `UPDATE <bảng đơn vị> SET <cột> = <cột> + 1 [, các trường sửa] WHERE id = $id AND <cột> = $expectedVersion`, hoặc `DELETE ... WHERE id = $id AND version = $expectedVersion` khi xóa. Ghi dữ liệu con, nhật ký (nếu là dịch vụ), commit, trả `newVersion` để client dùng cho lần sửa sau mà không cần tải lại.
   - Điều kiện version ở bước này là phòng thủ chiều sâu: đã khóa ở bước 6 nên 0 hàng không thể xảy ra. Nếu vẫn xảy ra thì ROLLBACK, 409.
10. Lỗi `55P03` (hết thời gian chờ khóa), `40P01` (deadlock), `40001` ở bất kỳ bước nào: ROLLBACK toàn bộ giao dịch và chạy lại từ bước 3, tối đa 2 lần thử lại (tổng 3 lần). Vẫn lỗi → 503 `BUSY`. Không ghi gì, version không tăng.

**Định nghĩa "không đổi gì" (áp cho mọi hàm sửa, không chỉ dịch vụ):**
- So **sau khi chuẩn hóa** input theo cùng quy tắc lúc lưu: tên NFC + bỏ khoảng trắng đầu cuối; SĐT chuẩn hóa (GA-1); mô tả/lý do bỏ khoảng trắng đầu cuối, chuỗi rỗng coi là `NULL`; giờ HH:mm đổi ra số phút.
- Hàm sửa trường (`updateLocation`, `updateService`, `renameBarber`): mọi trường sau chuẩn hóa bằng giá trị đang lưu. So tên theo đúng chuỗi đã chuẩn hóa, không theo `name_key`. Ví dụ đổi "minh" thành "Minh" **là** thay đổi.
- `setLocationActive`, `setServiceActive`, `setBarberActive`: trạng thái yêu cầu bằng trạng thái hiện tại.
- Hàm thay toàn bộ (`saveTemplateDay`, `saveException`, `setBarberServices`): tập mới (sắp xếp chuẩn, ca theo `start_min`, dịch vụ theo id) bằng tập đang lưu. Riêng `saveException` cho ngày chưa có ngoại lệ thì luôn là thay đổi.
- `setOpeningHours`: trạng thái đóng/khoảng giờ bằng hiện tại.
- Các hàm xóa và thêm (xóa thực thể, thêm/xóa ngày nghỉ, xóa ngoại lệ) luôn là thay đổi. Nếu đối tượng cần xóa không còn thì trả 404.
- Sửa ngày nghỉ: cùng khoảng và cùng lý do (sau chuẩn hóa) với hàng đang lưu, kể cả khoảng đang diễn ra (sửa sau G2, TĐ-4).
- Lý do áp cho mọi hàm: một quy tắc thống nhất dễ test (VC-13 tham số hóa) và tránh xung đột giả. Người A bấm "Lưu" mà không sửa gì sẽ không làm người B nhận 409.
- Không ghi gì nhưng vẫn qua bước 6, nên gửi version cũ vẫn bị 409 (người dùng đang nhìn bản cũ).

**Bảng mã lỗi.** Server Actions trả `{ ok: false, code, status, message }`; route handler (nếu có) dùng cùng mã và HTTP status.

| HTTP | `code` | Khi nào | Thông báo (tiếng Việt) |
| --- | --- | --- | --- |
| 400 | `VERSION_REQUIRED` | Thiếu version, hoặc không phải số nguyên 1..2.147.483.647 | "Thiếu thông tin phiên bản dữ liệu, vui lòng tải lại trang" |
| 401 | `UNAUTHENTICATED` | Chưa đăng nhập | "Vui lòng đăng nhập" |
| 403 | `FORBIDDEN` | Không có quyền theo ma trận D1 | "Bạn không có quyền thực hiện thao tác này" |
| 404 | `NOT_FOUND` | Thực thể không có, hoặc bị xóa giữa chừng (bước 3, 5, 6) | "Dữ liệu không còn tồn tại, vui lòng tải lại" |
| 409 | `VERSION_CONFLICT` | Version lệch | "Dữ liệu đã bị người khác thay đổi, vui lòng tải lại" |
| 409 | `RULE_VIOLATION` | Vi phạm quy tắc nghiệp vụ hoặc ràng buộc DB (trùng tên, trùng ca, D19, D20, ngày quá 365 ngày tới (sửa sau G2, TĐ-3)...) | Thông báo cụ thể, có thể kèm danh sách |
| 422 | `VALIDATION_ERROR` | Input sai định dạng | Nêu đúng trường sai |
| 503 | `BUSY` | Hết lượt thử lại do khóa/deadlock/tuần tự hóa | "Hệ thống đang bận, vui lòng thử lại" |

Giao diện hiện nút "Tải lại" cho `VERSION_CONFLICT` và `NOT_FOUND`, nút "Thử lại" cho `BUSY`.

Lưu ý về thời gian khi `BUSY`: tối đa 3 lần × `lock_timeout` 3 giây cộng chi phí, khoảng 10 giây. Trường hợp này vượt ngưỡng p95 1 giây, nhưng chỉ xảy ra khi có khóa bị giữ bất thường. Ở quy mô A1, khóa thường chỉ giữ vài mili giây, nên p95 (NFR-005) không bị ảnh hưởng.

**QĐ-G2-2. Trả 404 trước 403 (giữ thứ tự hiện tại):**
- **Quyết định:** bước 3 (thực thể tồn tại) chạy trước bước 4 (kiểm quyền). Id không tồn tại → 404; id tồn tại nhưng thuộc cơ sở khác → 403.
- **Lý do:**
  - (1) Mọi khóa chính trong thiết kế là UUID v4 ngẫu nhiên (`gen_random_uuid()`, 122 bit ngẫu nhiên; mục "Quy ước" của mô hình dữ liệu). Riêng `service_audit.id` là số tăng dần, nhưng không có thao tác nào nhận id này từ client; đọc nhật ký theo `service_id` và chỉ chủ thương hiệu được đọc. Vì vậy dò id gần như không khả thi.
  - (2) Phân biệt 404 với 403 giúp chẩn đoán: giao diện gửi sai id (lỗi code) khác với kiểm quyền đúng chặn.
  - (3) Quyết định: không dùng UUID v7 hay số tăng dần cho id lộ ra client, vì chúng lộ thứ tự/thời điểm tạo và dễ đoán hơn.
- **Rủi ro tồn dư (thấp):** quản lý cơ sở B1 biết một UUID có tồn tại ở cơ sở khác (nhận 403 thay vì 404) nếu đã có UUID đó.
  - UUID của cơ sở, dịch vụ, thợ đang hoạt động vốn đã công khai qua `publicCatalog` (khách cần id để đặt lịch), nên không lộ thêm gì.
  - Với id không công khai (ca, ngoại lệ, ngày nghỉ, thợ đang ngừng), người đó phải lấy được UUID từ nguồn khác. Kể cả khi biết, 403 không lộ nội dung.
  - Ghi ở TM-03 của threat model.
- **Phương án đã cân nhắc, không chọn:** "404 cho cả hai" (không có quyền thì cũng 404, như GitHub với repo private). Ưu: không lộ việc id có tồn tại. Nhược: khó chẩn đoán lỗi quyền, và lợi ích nhỏ vì id khó đoán và id của thực thể đang hoạt động vốn đã công khai. Không tốt hơn rõ rệt nên giữ thứ tự hiện tại.

Quan hệ với `withLocationLock` (chi tiết ở ADR-0002 Q5):
- **Khóa** bảo đảm **ràng buộc nhiều bảng** đúng khi ghi đồng thời, ví dụ đổi giờ mở cửa (đơn vị `location.schedule_version`) song song thêm ca (đơn vị `barber.schedule_version`). Đây là hai đơn vị khác nhau nên version không bảo vệ được ràng buộc này; khóa thì có.
- **Version** chặn **mất cập nhật**: lần ghi dựa trên bản đọc đã cũ, dù không vi phạm ràng buộc nào. Ví dụ hai người cùng sửa ca Thứ Hai của thợ T, ca không chồng nhau, người sau vô tình xóa ca người trước vừa thêm.
- Hai cơ chế độc lập, cùng chạy trong một giao dịch. Kiểm version đứng sau khi lấy khóa: so sánh version trên dữ liệu đã khóa, và nếu xung đột thì trả 409 trước khi tốn công kiểm quy tắc.

### Thay đổi dữ liệu: mô hình dữ liệu
Quy ước:
- Khóa chính là `uuid` v4 ngẫu nhiên (`gen_random_uuid()`), trừ `service_audit.id`: số tăng dần, không bao giờ nhận từ client. Xem QĐ-G2-2.
- Giờ trong ngày là `smallint` số phút từ 00:00, với `CHECK (x % 30 = 0)` (D4).
- Ngày là `date`. Thứ trong tuần là `smallint` 1-7 theo ISO (1 = Thứ Hai, 7 = Chủ Nhật), khớp `extract(isodow ...)`.
- `created_at`/`updated_at timestamptz` ở mọi bảng danh mục.
- F1 không có cột thời điểm cần đổi múi giờ.

#### Phần F1 tạo
```text
EXTENSION btree_gist

location
  id uuid PK
  name varchar(100) NOT NULL  CHECK (name = btrim(name) AND name <> '')
  name_key text GENERATED ALWAYS AS (lower(name)) STORED  UNIQUE        -- G-5
  address varchar(200) NOT NULL
  phone varchar(11) NOT NULL  CHECK (phone ~ '^0[0-9]{9,10}$')          -- đã chuẩn hóa, xem GA-1
  active boolean NOT NULL DEFAULT true
  version integer NOT NULL DEFAULT 1 CHECK (version > 0)                 -- thông tin, trạng thái, xóa
  schedule_version integer NOT NULL DEFAULT 1 CHECK (schedule_version > 0)   -- opening_hours + location_closure

service
  id uuid PK
  name varchar(100) NOT NULL, name_key ... UNIQUE                        -- G-5
  description varchar(500) NULL
  duration_min smallint NOT NULL CHECK (duration_min BETWEEN 30 AND 240 AND duration_min % 30 = 0)   -- D3
  price_vnd integer NOT NULL CHECK (price_vnd > 0)                       -- D14
  active boolean NOT NULL DEFAULT true
  version integer NOT NULL DEFAULT 1 CHECK (version > 0)

service_audit                                -- FR-003, D12; append-only
  id bigint GENERATED ALWAYS AS IDENTITY PK
  service_id uuid NOT NULL                   -- KHÔNG có FK: nhật ký còn sau khi xóa dịch vụ (FR-003 (2))
  service_name varchar(100) NOT NULL         -- tên tại thời điểm ghi
  action text NOT NULL CHECK (action IN ('create','update','deactivate','reactivate','delete'))
  changes jsonb NOT NULL                     -- [{field, before, after}], một mục mỗi thao tác
  actor_user_id uuid NOT NULL                -- không FK tới bảng user của F2 (nhật ký giữ khi tài khoản bị xóa)
  actor_name varchar(100) NOT NULL
  occurred_at timestamptz NOT NULL DEFAULT now()
  + trigger chặn UPDATE/DELETE/TRUNCATE ; role runtime chỉ GRANT INSERT, SELECT

barber
  id uuid PK
  location_id uuid NOT NULL REFERENCES location ON DELETE RESTRICT       -- D20
  display_name varchar(50) NOT NULL, name_key ...                        -- D11: không trường cá nhân nào khác (NFR-006)
  active boolean NOT NULL DEFAULT true
  version integer NOT NULL DEFAULT 1 CHECK (version > 0)                 -- tên, trạng thái, xóa
  services_version integer NOT NULL DEFAULT 1 CHECK (services_version > 0)   -- barber_service
  schedule_version integer NOT NULL DEFAULT 1 CHECK (schedule_version > 0)   -- shift_template + shift_exception + barber_time_off
  UNIQUE (location_id, name_key)                                         -- FR-004 (4)-(5)
  UNIQUE (id, location_id)                                               -- CHỪA CHO F3: FK kép appointment(barber_id, location_id)
  + trigger chặn UPDATE location_id                                      -- A5, FR-004 (3)

barber_service
  barber_id uuid REFERENCES barber ON DELETE CASCADE
  service_id uuid REFERENCES service ON DELETE CASCADE
  PK (barber_id, service_id)

opening_hours                                -- không có dòng = đóng cửa thứ đó (FR-008 (5))
  location_id uuid REFERENCES location ON DELETE CASCADE
  weekday smallint CHECK (weekday BETWEEN 1 AND 7)
  open_min smallint, close_min smallint
  CHECK (open_min >= 0 AND close_min <= 1410 AND open_min < close_min AND open_min % 30 = 0 AND close_min % 30 = 0)
  PK (location_id, weekday)                  -- một khoảng mỗi thứ (D6)

shift_template
  id uuid PK, barber_id uuid REFERENCES barber ON DELETE CASCADE
  weekday smallint, start_min smallint, end_min smallint  + CHECK như trên
  EXCLUDE USING gist (barber_id WITH =, weekday WITH =, int4range(start_min, end_min) WITH &&)

shift_exception                              -- có ≥1 dòng cho (thợ, ngày) = ngày đó có ngoại lệ (D21)
  id uuid PK, barber_id uuid REFERENCES barber ON DELETE CASCADE
  work_date date, start_min smallint, end_min smallint  + CHECK
  EXCLUDE USING gist (barber_id WITH =, work_date WITH =, int4range(start_min, end_min) WITH &&)
  INDEX (barber_id, work_date)

location_closure
  id uuid PK, location_id uuid REFERENCES location ON DELETE CASCADE
  days daterange NOT NULL CHECK (NOT isempty(days) AND NOT lower_inf(days) AND NOT upper_inf(days))
  reason varchar(200) NULL                   -- G-9; không bao giờ ra DTO công khai
  EXCLUDE USING gist (location_id WITH =, days WITH &&)

barber_time_off
  id uuid PK, barber_id uuid REFERENCES barber ON DELETE CASCADE
  days daterange NOT NULL  + CHECK như trên
  EXCLUDE USING gist (barber_id WITH =, days WITH &&)
```

Các bảng con (`opening_hours`, `shift_template`, `shift_exception`, `location_closure`, `barber_time_off`, `barber_service`) không có cột version riêng. Phiên bản nằm ở hàng cha, xem bảng "Đơn vị phiên bản" ở mục Kiểm phiên bản.

Role DB:
- `app_migrator` sở hữu schema, chỉ dùng khi chạy migration.
- `app_runtime` có `SELECT, INSERT, UPDATE, DELETE` trên bảng danh mục, chỉ `SELECT, INSERT` trên `service_audit`, không có DDL.

#### Phần để F3/F4 tạo (phác thảo, không tạo ở F1)
F1 không tạo bảng này vì nó chứa dữ liệu khách (NFR-006).

```text
appointment                                  -- F3 tạo bằng migration riêng; F1 không phải đổi schema
  id uuid PK
  public_token text UNIQUE NOT NULL          -- ngẫu nhiên ≥128 bit, cho trang xác nhận (TM-13); không lộ id
  location_id uuid NOT NULL REFERENCES location ON DELETE RESTRICT            -- D8 "từng có lịch hẹn"
  barber_id uuid NOT NULL                                                       -- D18: luôn có thợ
  FOREIGN KEY (barber_id, location_id) REFERENCES barber (id, location_id) ON DELETE RESTRICT   -- thợ thuộc đúng cơ sở
  service_id uuid NOT NULL REFERENCES service ON DELETE RESTRICT              -- D8
  start_at timestamptz NOT NULL
  end_at timestamptz NOT NULL  CHECK (end_at > start_at)                       -- = start_at + duration_min
  duration_min smallint NOT NULL             -- thời lượng lúc đặt (D9)
  price_vnd integer NOT NULL                 -- giá lúc đặt (D9)
  service_name varchar(100) NOT NULL         -- tên lúc đặt (hiển thị lịch sử)
  status text NOT NULL                       -- F4 định nghĩa tập giá trị; tối thiểu có 'cancelled' (F3-1)
  customer_name varchar(100) NULL            -- NULL sau khi ẩn danh (12 tháng, A9)
  customer_phone varchar(11) NULL            -- như trên; không log, không ra trang công khai
  anonymized_at timestamptz NULL
  source text NOT NULL                       -- 'online' (F3) | 'staff' (F4)
  created_by_user_id uuid NULL               -- F4
  created_at, cancelled_at timestamptz
  EXCLUDE USING gist (barber_id WITH =, tstzrange(start_at, end_at) WITH &&) WHERE (status <> 'cancelled')   -- chống đặt trùng
  INDEX (location_id, start_at), (barber_id, start_at), (service_id, start_at)   -- quy tắc chặn F3-2
```

Vì sao đủ cho FR-007/D8 và F3-2 mà không đổi schema F1:
- "Từng có lịch hẹn" = có dòng `appointment` bất kỳ trạng thái. FK `RESTRICT` làm `DELETE` của F1 thất bại. Lỗi `23503` được ánh xạ chung (ADR-0002 Q3) thành "chỉ có thể ngừng hoạt động".
- Để giữ được tính chất này sau 12 tháng, F3 **ẩn danh** (xóa tên, SĐT) chứ không xóa dòng lịch hẹn (GA-9).
- F3-2 cần đủ B, S, T, t, d, trạng thái: có đủ cả sáu. F1 đã có `UNIQUE (id, location_id)` trên `barber` để F3 tạo FK kép.
- F3-6: F3 theo giao thức khóa ADR-0002 Q4, dùng `location FOR SHARE` khi đặt lịch.

#### Phần để F2 tạo (ghi chú)
- `staff_user` (vai trò, `location_id` cho quản lý) và `session`.
- **Lưu ý cho F2:** nếu `staff_user.location_id` tham chiếu `location` với `RESTRICT`, thì xóa cơ sở có quản lý sẽ bị ánh xạ sai thành "chỉ có thể ngừng hoạt động". F2 phải chọn cách xử lý (chặn với thông báo riêng, hoặc gỡ quản lý trước) và bổ sung ánh xạ lỗi theo tên ràng buộc. FR-007 (1) chỉ nói tới thợ.

### Giao diện (API mức lớp dịch vụ)
Server Actions gọi đúng các hàm sau. Mọi hàm nhận `actor` làm tham số đầu, kiểm quyền bên trong, chạy trong giao dịch có khóa theo ADR-0002.

Cột "Version" là đơn vị phiên bản client phải gửi (`expectedVersion`). Hàm ghi thành công trả `newVersion`. Hàm đọc trả kèm các version để giao diện giữ lại.

| Hàm | Quyền (D1) | Khóa | Version | FR |
| --- | --- | --- | --- | --- |
| `createLocation` | owner | - | - | FR-001 |
| `updateLocation`, `setLocationActive`, `deleteLocation` | owner | location | `location.version` | FR-001, 006, 007 |
| `createService` | owner | - | - | FR-002, 003 |
| `updateService`, `setServiceActive`, `deleteService` (+ ghi nhật ký) | owner | service | `service.version` | FR-002, 003, 006, 007 |
| `listServiceAudit(serviceId)` | owner | - | - | FR-003 |
| `listServices()` (toàn chuỗi) | owner, manager | - | - | G-11 |
| `createBarber` | owner; manager (cơ sở mình) | location | - | FR-004 |
| `renameBarber`, `setBarberActive`, `deleteBarber` | owner; manager (cơ sở mình) | location | `barber.version` | FR-004, 006, 007 |
| `setBarberServices(barberId, serviceIds[])` (thay toàn bộ tập) | owner; manager (cơ sở mình) | location + service FOR SHARE (các dịch vụ mới thêm, tăng dần theo id) | `barber.services_version` | FR-005 |
| `setOpeningHours(locationId, weekday, closed \| {open, close})` | owner; manager (cơ sở mình) | location | `location.schedule_version` | FR-008 |
| `saveTemplateDay(barberId, weekday, shifts[])` (thay toàn bộ ca của thứ đó) | owner; manager (cơ sở mình) | location | `barber.schedule_version` | FR-009, 010 |
| `saveException(barberId, date, shifts[])`, `deleteException` | owner; manager (cơ sở mình) | location | `barber.schedule_version` | FR-009, 010, 011 |
| `addLocationClosure`, `deleteLocationClosure` | owner; manager (cơ sở mình) | location | `location.schedule_version` | FR-011 |
| `addBarberTimeOff`, `deleteBarberTimeOff` | owner; manager (cơ sở mình) | location | `barber.schedule_version` | FR-011 |

Hàm thêm/sửa ngày nghỉ (`add*`, `update*` của GT-2 trong tasks) trả thêm `id` của khoảng đang giữ [from, to] ngoài `newVersion`: thêm → id mới; sửa giữ ngày bắt đầu hoặc không đổi gì → id cũ; sửa đổi ngày bắt đầu → id mới (sửa sau G2, TĐ-4).
| `getWeekSchedule(locationId \| barberId, weekStart)` | owner; manager (cơ sở mình) | - | trả version | FR-012 |
| `computeAvailability`, `possibleStarts`, `eligibleBarbers` | nội bộ (F3/F4) | - | - | FR-014, 015 |
| `publicCatalog(locationId?)` | công khai | - | không trả version | FR-015, 016 (5) |

Giao diện màn hình (Ghi chú P2):
- Lịch tuần đánh dấu ngày có ngoại lệ bằng nhãn "Ngoại lệ" và kiểu hiển thị khác.
- Danh sách ca vướng khi đổi giờ mở cửa sắp theo tên thợ, rồi theo ngày/giờ. Mẫu tuần ghi "Mẫu tuần, Thứ Hai", ngoại lệ ghi "14/12/2026".

### Trả lời "Ghi chú chuyển cho P2" của spec
| Ghi chú | Quyết định |
| --- | --- |
| Định dạng SĐT Việt Nam | GA-1 |
| Độ dài tối đa | GA-2 |
| Cơ chế NFR-007 | ADR-0002 |
| "Từng có lịch hẹn" mà không sửa F1 | FK `RESTRICT` từ `appointment` (F3) + ánh xạ lỗi chung; mục "Phần để F3/F4 tạo" |
| Thời gian lưu nhật ký (G-3) | GA-8 |
| Giao diện lịch tuần, danh sách ca vướng | Mục "Giao diện" ở trên |

## Bảo mật
Tóm tắt từ `docs/reports/6-catalog/threat-model.md`. Phần thuộc F1:
- **Kiểm quyền ở lớp dịch vụ, mặc định từ chối** (TM-03, TM-04, TM-05).
  - `location_id` đích luôn lấy từ DB theo id thực thể, không lấy từ client.
  - Không dựa vào middleware của Next.js.
  - Có test cho mọi hàm ghi với quản lý của cơ sở khác (FR-016, NFR-002).
- **DTO công khai theo allowlist** (TM-11): không trả lý do nghỉ, trạng thái ngừng, nhật ký.
- **Nhật ký append-only** ở DB (TM-10, TM-24); người thao tác lấy từ session.
- **Bản giả `getActor()` và móc chỉ có trong test (`TEST_HOOKS`) không chạy được ngoài `development`/`test` và trong bản build production** (TM-06): `assertSafeRuntimeConfig` chặn khởi động, test TH-1 (sửa sau G2, TĐ-1, TĐ-2).
- **404 trước 403** (QĐ-G2-2): an toàn vì id là UUID v4 ngẫu nhiên; tồn dư ghi ở TM-03.
- **Cận trên 365 ngày** cho ngày ngoại lệ ca và ngày cuối khoảng nghỉ (TM-31): chặn người nội bộ ghi hàng triệu dòng ở ngày rất xa làm câu quét D19 chạm `statement_timeout` (sửa sau G2, TĐ-3).
- Truy vấn tham số hóa qua ORM. React escape mặc định, cấm `dangerouslySetInnerHTML`. Validate bằng zod (TM-08).
- Log có cấu trúc, không ghi body request (TM-14). Secret qua biến môi trường (TM-15).
- Đăng nhập (F2), dữ liệu khách và chống spam (F3) có trong threat model. F1 không làm, nhưng thiết kế dữ liệu đã chừa chỗ.

## Chiến lược kiểm thử
Tầng test:
- **unit:** Vitest, hàm thuần, không DB.
- **integration:** Vitest + PostgreSQL thật. Local chạy trong Docker; CI dùng service container, cần sửa `.github/workflows/ci.yml` ở P4 và chủ dự án phải cho phép rõ.
- **e2e:** Playwright qua giao diện.
- "Gửi thẳng tới máy chủ" (NFR-002) được kiểm ở integration bằng cách gọi lớp dịch vụ với input vi phạm (không qua validate của giao diện). Thêm vài ca e2e gọi trực tiếp endpoint Server Action.

| Yêu cầu | Cách kiểm thử |
| --- | --- |
| FR-001 (1)-(7) | integration: tạo/sửa, trùng tên sau chuẩn hóa (có chữ "Đ"/"đ" và chuỗi NFD để kiểm locale DB và NFC), thiếu trường, SĐT đúng/sai; unit: chuẩn hóa SĐT |
| FR-002 (1)-(8) | unit: zod cho thời lượng/giá (mọi giá trị nêu ở (4), (6)); unit: định dạng "100.000 đ"; integration: đổi giá hiện ngay ở `publicCatalog`; đổi thời lượng làm `possibleStarts` đổi |
| FR-003 (1)-(4) | integration: một mục mỗi thao tác với đúng người/thời điểm/trường/trước/sau; mục còn sau khi xóa; quản lý bị 403; `UPDATE`/`DELETE` bằng role runtime bị DB từ chối (test DB trực tiếp) |
| FR-004 (1)-(6) | integration: tạo ở cơ sở ngừng bị từ chối; đổi `location_id` qua lớp dịch vụ bị từ chối và qua SQL trực tiếp bị trigger chặn; trùng tên trong cơ sở / khác cơ sở |
| FR-005 (1)-(3) | integration + unit `eligibleBarbers` |
| FR-006 (1)-(6) | integration: ngừng/kích hoạt giữ nguyên dữ liệu con; `publicCatalog` và `eligibleBarbers` phản ánh đúng |
| FR-007 (1)-(4) | integration: xóa theo cascade; cơ sở còn thợ (đang hoạt động và đang ngừng) bị từ chối; tên dùng lại được; nhánh "chỉ có thể ngừng hoạt động" kiểm bằng một bảng tham chiếu chỉ có trong test (để F3 chỉ cần thêm bảng thật) |
| FR-008 (1)-(9) | unit: validate khoảng; integration: chặn khi có ca vướng (mẫu tuần, ngoại lệ hôm nay trở đi), một thông báo liệt kê đủ ca của nhiều thợ, thứ tự sắp xếp; ngoại lệ đã qua không bị tính |
| FR-009 (1)-(5) | unit `computeAvailability` cho mẫu tuần/ngoại lệ; integration: thay toàn bộ ca ngày đó, xóa thì quay về mẫu tuần, ngoại lệ rỗng bị từ chối; cận trên: hôm nay + 365 nhận, hôm nay + 366 bị 409 `RULE_VIOLATION` đúng câu thông báo (ngày trong câu là hôm nay + 365), kiểm cả lúc 23:30 UTC (hôm nay giờ VN là ngày hôm sau); bị từ chối thì DB và version không đổi; xóa ngoại lệ không bị cận này chặn (sửa sau G2, TĐ-3) |
| FR-010 (1)-(5) | unit validate; integration: chồng lấn bị chặn, nối đuôi được, ngoài giờ mở cửa / ngày đóng cửa bị chặn; test DB trực tiếp cho `EXCLUDE` |
| FR-011 (1)-(4) | integration: ưu tiên ngày nghỉ; quy tắc hôm nay trở đi dùng "hôm nay" do DB tính, giả lập giờ bằng cách truyền `now` vào hàm SQL/tham số trong test; cận trên cho thêm/sửa ngày nghỉ cơ sở và thợ: ngày cuối khoảng = hôm nay + 365 nhận, = hôm nay + 366 bị 409 `RULE_VIOLATION` cùng câu với ngoại lệ (sửa sau G2, TĐ-3); sửa ngày nghỉ theo hai nhánh: giữ ngày bắt đầu (kể cả đã qua) thì `UPDATE` tại chỗ, cùng id, một hàng, ngày đã qua không đổi; đổi ngày bắt đầu thì xóa + thêm, id mới, lỗi giữa chừng để nguyên khoảng gốc; gửi lại y như cũ với khoảng đang diễn ra là không đổi gì; giữ ngày bắt đầu đã qua mà ngày cuối < hôm nay bị 409 đúng câu endBeforeToday; đổi ngày bắt đầu sang ngày đã qua bị từ chối (sửa sau G2, TĐ-4) |
| FR-012 (1)-(2) | integration `getWeekSchedule`; e2e: chuyển tuần tới hết ngày thứ 30 |
| FR-014 (1)-(6) | unit: đúng từng ví dụ số của spec (R1), thêm ca biên (nối đuôi, khoảng cuối ngày, thời lượng 240) |
| FR-015 (1)-(2) | integration: đúng tập {T1}; dịch vụ không có thợ đủ điều kiện không hiện |
| FR-016 (1)-(5) | integration: bảng tham số hóa mọi hàm ghi × {owner, manager cơ sở mình, manager cơ sở khác, chưa đăng nhập}, đối chiếu ma trận D1; dữ liệu cơ sở khác không đổi; (5) quét toàn bộ JSON/HTML công khai không có chuỗi lý do nghỉ |
| NFR-001 | unit: định dạng; rà chuỗi giao diện (thủ công ở G4); e2e chụp màn hình chính |
| NFR-002 | Gộp trong các dòng trên: mỗi ràng buộc có ít nhất một ca gọi thẳng lớp dịch vụ với dữ liệu vi phạm, kiểm lại DB không đổi |
| NFR-003 | e2e chạy trình duyệt ở `timezoneId: 'UTC'` và `'Asia/Ho_Chi_Minh'`; integration "hôm nay" lúc 23:30 UTC = ngày hôm sau giờ VN |
| NFR-004 | integration: ghi rồi đọc ngay qua cả đường quản trị và công khai; không dùng cache dữ liệu |
| NFR-005 | script đo trên staging với dữ liệu mẫu A1, 100 lần mỗi loại yêu cầu, báo p95; ghi kết quả ở `docs/reports/6-catalog/` |
| NFR-006 | Rà schema ở G2 (mục mô hình dữ liệu: `barber` chỉ có `display_name`; F1 không có bảng dữ liệu khách); rà dữ liệu thật ở G4 |
| NFR-007 (1) | integration (ADR-0002): (a) DB trực tiếp: hai `INSERT` chồng lấn, cái thứ hai lỗi `23P01`; (b) tuần tự hóa xác định với hai kết nối; (c) 50 lần `Promise.all` hai lần `saveTemplateDay` cùng (T, Thứ Hai), biến thể (c1) và (c2) mô tả dưới bảng; cũng làm cho tên thợ trùng, đổi giờ mở cửa ↔ thêm ca (VC-9), xóa cơ sở ↔ thêm thợ, gán dịch vụ ↔ ngừng dịch vụ, hai lần lưu ngoại lệ cùng ngày (dùng hai danh sách không chồng nhau như c2); (d) móc chèn độ trễ (chỉ khi `TEST_HOOKS=1`). Sau mỗi test chạy truy vấn kiểm bất biến: không ca nào ngoài giờ mở cửa, không có thợ thuộc cơ sở đã xóa, không có gán dịch vụ đang ngừng được tạo sau khi ngừng |
| NFR-008 | Kiểm ở G5: kế hoạch phát hành gộp F2; TH-1 |
| TH-1 (TM-06; NFR-008) | unit `assertSafeRuntimeConfig`: `NODE_ENV` ngoài allowlist {`development`, `test`} + `AUTH_DEV_STUB` hoặc `TEST_HOOKS` (có giá trị hoặc chỉ khai báo) thì ném lỗi; không cờ thì qua; `NODE_ENV=test` + `TEST_HOOKS=1` thì qua. Unit `testHooks.run` là no-op khi `NODE_ENV` khác `test`. Smoke test: chạy bản build production với `TEST_HOOKS` có khai báo, tiến trình thoát mã khác 0 và không trả lời request nào (sửa sau G2, TĐ-1, TĐ-2) |
| QĐ-G2-1 (kiểm phiên bản; truy vết tới NFR-007), QĐ-G2-2 (404 trước 403) | integration, ca VC-1..VC-14 ở bảng dưới |

**Hai biến thể của NFR-007 (1)(c):**
- **(c1) đúng tiêu chí spec:**
  - Hai danh sách [09:00-12:00] và [11:00-14:00], cùng `expectedVersion`.
  - Kiểm không lần nào cả hai được lưu. Người thua nhận 409 `VERSION_CONFLICT`, hoặc 409 `RULE_VIOLATION` nếu `EXCLUDE` chặn.
- **(c2) chứng minh khóa:**
  - Bật móc `skipVersionCheck` và móc chèn độ trễ giữa "xóa ca cũ" và "chèn ca mới"; cả hai chỉ có khi `NODE_ENV=test` và `TEST_HOOKS=1`.
  - Dùng hai danh sách **không chồng nhau** [09:00-12:00] và [13:00-15:00], để `EXCLUDE` không can thiệp và chỉ còn khóa bảo vệ ngữ nghĩa "thay toàn bộ".
  - Kỳ vọng: sau mỗi lần, tập ca của (T, Thứ Hai) bằng **đúng một** trong hai danh sách, không bao giờ là trạng thái trộn {09:00-12:00, 13:00-15:00}.
  - Chứng minh thủ công một lần: tạm bỏ `withLocationLock` trên nhánh cục bộ (không commit) thì (c2) đỏ vì xuất hiện trạng thái trộn. Ghi kết quả vào `docs/reports/6-catalog/`.
- Cặp ca chồng nhau không chứng minh được khóa, vì `EXCLUDE` luôn chặn bằng `23P01` dù có khóa hay không.

**Ca kiểm thử kiểm phiên bản (VC-1..VC-14).** Chạy integration trên Postgres thật. Mỗi ca kiểm cả phản hồi lẫn trạng thái DB sau đó. Ca nào cần móc thì chạy với `NODE_ENV=test` và `TEST_HOOKS=1`.

| ID | Ca kiểm thử | Kết quả mong đợi |
| --- | --- | --- |
| VC-1 | **Hai người đọc cùng version.** Chủ thương hiệu U1 và quản lý U2 cùng đọc thợ T (`version = 3`). U1 đổi tên thành "Minh A" với `expectedVersion = 3`. Sau đó U2 đổi tên thành "Minh B" với `expectedVersion = 3` | U1: thành công, `newVersion = 4`. U2: 409 `VERSION_CONFLICT`, thông báo "Dữ liệu đã bị người khác thay đổi, vui lòng tải lại". DB: tên "Minh A", `version = 4` (bản của U1) |
| VC-2 | Như VC-1 cho `updateService` (đổi giá 100000 → 120000 rồi 100000 → 150000) | Người thứ hai 409. Giá 120000. Nhật ký có **đúng một** mục mới (của người thứ nhất), không có mục nào cho lần bị từ chối |
| VC-3 | **Gửi version lệch.** Với từng hàm có version ở bảng API (tham số hóa theo danh mục hàm của VC-14), khi DB có `version = 5`: (a) gửi `expectedVersion = 1` (cũ); (b) gửi `6` (lớn hơn hiện tại); (c) gửi `2147483647` (biên hợp lệ của kiểu nhưng lệch) | Cả ba: 409 `VERSION_CONFLICT`. Dữ liệu và version không đổi. Với hàm thay toàn bộ (`saveTemplateDay`, `saveException`, `setBarberServices`) thì các hàng con không đổi. Không có mục nhật ký mới |
| VC-4 | **Gửi thiếu version** hoặc sai kiểu: thiếu trường, `null`, `0`, `-1`, `"abc"`, `"5"`, `1.5`, `2147483648` (vượt kiểu `integer`), cho từng hàm có version (tham số hóa theo VC-14, gọi thẳng lớp dịch vụ, bỏ qua giao diện) | 400 `VERSION_REQUIRED`. Dữ liệu không đổi. Không mở giao dịch ghi (kiểm ở bước 2) |
| VC-5 | **Song song.** 50 lần: hai yêu cầu cùng `expectedVersion` gửi bằng `Promise.all` trên hai kết nối, cho các cặp: (a) `renameBarber` × 2; (b) `setOpeningHours` × 2; (c) `saveTemplateDay` × 2 với [09:00-12:00] và [13:00-15:00] (không chồng nhau, để cô lập tác dụng của version); (d) `deleteBarber` và `renameBarber` trên cùng thợ | (a)-(c): mỗi lần đúng một thành công, một 409; version tăng đúng 1; dữ liệu cuối bằng đúng bản của yêu cầu thành công, không trộn. (d): đúng một thành công. Nếu xóa thắng thì đổi tên nhận 404 `NOT_FOUND` (thợ đã mất ở bước 6) hoặc 409, và thợ không còn trong DB. Nếu đổi tên thắng thì xóa nhận 409 và thợ còn với tên mới, `version` + 1. Không lần nào thợ vừa bị xóa vừa được đổi tên |
| VC-6 | **Ngừng / kích hoạt lại / xóa có kiểm version.** U1 đổi tên dịch vụ S (version 1 → 2). U2 (đọc version 1) ngừng S. Tương tự kích hoạt lại thợ, xóa thợ, xóa cơ sở với version cũ | 409. S vẫn đang hoạt động; thợ/cơ sở vẫn còn, trạng thái không đổi |
| VC-7 | **Đơn vị phiên bản tách biệt.** Đổi địa chỉ cơ sở B (`location.version` tăng). Sau đó lưu giờ mở cửa với `schedule_version` đã đọc trước đó | Lưu giờ mở cửa thành công (không xung đột giả giữa hai đơn vị khác nhau) |
| VC-8 | **Thứ tự kiểm.** (1) Quản lý cơ sở B2 gửi version cũ cho thợ của B1. (2) Gửi version cho UUID không tồn tại. (3) Gửi version đúng nhưng vi phạm quy tắc (ca ngoài giờ mở cửa). (4) **Bị xóa giữa chừng:** dùng móc chèn độ trễ sau bước 3 (đã tìm thấy thực thể, trước khi khóa). Trong lúc chờ, một kết nối khác `deleteBarber` T rồi commit; yêu cầu `renameBarber` T tiếp tục. Biến thể: `setOpeningHours` của B trong khi `deleteLocation` B commit | (1) 403, không phải 409. (2) 404. (3) 409 `RULE_VIOLATION`, version không tăng. (4) 404 `NOT_FOUND` (không phải 409), không ghi gì; biến thể cơ sở cũng 404 (lệnh khóa `location` ra 0 hàng) |
| VC-9 | **Khóa giữ ràng buộc nhiều bảng.** Cơ sở B mở Thứ Hai 08:00-20:00; T có mẫu Thứ Hai [13:00-18:00]. 50 lần song song: chủ thương hiệu đổi Thứ Hai thành 09:00-20:00 (`location.schedule_version` đúng); quản lý lưu mẫu Thứ Hai của T thành [08:00-12:00] (`barber.schedule_version` đúng). Version của cả hai đều đúng nên chỉ khóa quyết định kết quả | Mỗi lần **đúng một thành công, một bị từ chối đúng loại lỗi**: nếu giờ mở cửa thắng thì lưu ca nhận 409 `RULE_VIOLATION` theo D5 (ca ngoài giờ mở cửa); nếu lưu ca thắng thì đổi giờ nhận 409 `RULE_VIOLATION` theo D19 (liệt kê "T, Thứ Hai, 08:00-12:00"). Truy vấn kiểm bất biến sạch (không ca nào ngoài giờ mở cửa). **Ca này phải đỏ khi bỏ khóa:** chứng minh thủ công một lần bằng cách tạm bỏ `withLocationLock` trên nhánh cục bộ (không commit), kèm móc chèn độ trễ để mở rộng cửa sổ race; ghi kết quả vào `docs/reports/6-catalog/` |
| VC-10 | **Xung đột giả được chấp nhận (RP-10).** U1 và U2 cùng đọc lịch của T (`schedule_version = 7`). U1 lưu ngoại lệ ngày 08/12/2026 với 7. Sau đó U2 lưu ngoại lệ ngày 15/12/2026 (ngày khác) với 7 | U1 thành công (`newVersion = 8`). U2 nhận 409 `VERSION_CONFLICT`, dù hai ngày khác nhau; đây là **hành vi chấp nhận** theo RP-10 (đơn vị `barber.schedule_version` bao cả lịch thợ). Ngoại lệ 15/12 không được tạo. U2 tải lại và lưu lại với 8 thì thành công |
| VC-11 | **Hết thời gian chờ khóa.** Test đặt `lock_timeout` ngắn (ví dụ 200 ms, qua cấu hình `DB_LOCK_TIMEOUT_MS`). Một kết nối khác giữ `SELECT ... FROM location WHERE id = B FOR UPDATE` suốt ca test. Gửi `renameBarber` (thợ của B) với version đúng | Móc đếm thấy đúng 3 lần chạy (1 lần đầu + 2 lần thử lại). Phản hồi 503 `BUSY` "Hệ thống đang bận, vui lòng thử lại". DB không đổi, `version` không tăng. Nhả khóa rồi gửi lại **cùng** `expectedVersion` thì thành công (chứng minh version không bị tăng ngầm) |
| VC-12 | **Lưu liên tiếp bằng `newVersion`.** `renameBarber` với `expectedVersion = 3`, nhận `newVersion = 4`; lần lưu kế tiếp chỉ dùng 4 (không đọc lại). Lặp tương tự cho `saveTemplateDay` và `updateService` | Cả hai lần thành công; version cuối = 5; dữ liệu là bản của lần thứ hai; với dịch vụ có đúng hai mục nhật ký |
| VC-13 | **Không đổi gì thì không ghi.** (a) `updateService` gửi lại đúng giá trị đang lưu nhưng tên có khoảng trắng đầu cuối và ở dạng NFD, mô tả rỗng khi đang `NULL`. (b) Tham số hóa cho mọi hàm sửa theo định nghĩa "không đổi gì" (sửa trường, đặt trạng thái bằng trạng thái hiện tại, thay toàn bộ bằng đúng tập hiện tại theo thứ tự khác, giờ mở cửa như cũ). (c) Đổi "minh" thành "Minh". (d) Như (a) nhưng gửi version cũ | (a), (b): `ok`, `newVersion` = version hiện tại, version trong DB không tăng, không có mục nhật ký mới, `updated_at` không đổi. (c): là thay đổi, version tăng, (nếu là dịch vụ) có nhật ký. (d): 409 `VERSION_CONFLICT` |
| VC-14 | **Không sót hàm ghi.** Mỗi hàm ghi của lớp dịch vụ khai báo qua `defineWriteOp({ name, versionUnit })`; `versionUnit = null` chỉ cho hàm tạo mới. Test liệt kê mọi hàm xuất ra từ `src/server/catalog/index.ts` và đối chiếu | Test đỏ nếu: (1) có hàm xuất ra không nằm trong danh sách hàm đọc (allowlist) và không khai báo qua `defineWriteOp`; (2) có hàm ghi có `versionUnit` mà không có trong bảng tham số hóa của VC-3/VC-4 (và VC-13 nếu là hàm sửa); (3) có hàm `versionUnit = null` không thuộc danh sách hàm tạo mới đã duyệt (`createLocation`, `createService`, `createBarber`). Cùng danh mục này dùng cho bảng quyền FR-016 |

## Giả định (chủ dự án duyệt cùng G2)
Phương án đơn giản nhất cho các điểm ít ảnh hưởng thiết kế.

| ID | Giả định |
| --- | --- |
| GA-1 | SĐT cơ sở: bỏ khoảng trắng, dấu chấm, gạch nối; đổi tiền tố `+84`/`84` thành `0`. Hợp lệ khi là 10 chữ số bắt đầu bằng `0` + một trong `2,3,5,7,8,9` (gồm "0281234567", "0901234567"), hoặc 11 chữ số bắt đầu bằng `02` (máy bàn có mã vùng 3 số). Lưu dạng đã chuẩn hóa, hiển thị theo nhóm số. Cùng hàm dùng cho SĐT khách ở F3 |
| GA-2 | Độ dài tối đa: tên cơ sở 100, địa chỉ 200, tên dịch vụ 100, mô tả 500, tên thợ 50, lý do nghỉ 200 ký tự. Tên được chuẩn hóa Unicode NFC và bỏ khoảng trắng đầu cuối trước khi lưu và so trùng |
| GA-3 | Giờ nhập dạng HH:mm từ 00:00 đến 23:30; vì không qua nửa đêm (D4), giờ kết thúc muộn nhất là 23:30 (không có "24:00") |
| GA-4 | Giá tối đa theo kiểu `integer` (2.147.483.647 đ); lớn hơn thì từ chối |
| GA-5 | **Thay bằng quyết định QĐ-G2-1 (chủ dự án yêu cầu, 2026-11-28):** mọi thao tác sửa, ngừng, kích hoạt lại, xóa và mọi thao tác ghi vào dữ liệu con đều kiểm phiên bản (optimistic concurrency) theo đơn vị ở mục "Kiểm phiên bản". Bản đọc cũ thì lưu thất bại với 409 `VERSION_CONFLICT` "Dữ liệu đã bị người khác thay đổi, vui lòng tải lại", không ghi gì. Còn lại là giả định (chờ duyệt cùng G2): (a) đơn vị phiên bản như bảng đã nêu; (b) thiếu version thì 400 `VERSION_REQUIRED`; (c) tạo mới không cần version; (d) không tự gộp thay đổi, người dùng tải lại rồi làm lại |
| GA-6 | Ngày nghỉ lưu theo khoảng. Khai khoảng chồng lên khoảng đã có thì bị từ chối, thông báo nêu khoảng trùng. Xóa khoảng chưa bắt đầu thì xóa cả khoảng. Xóa khoảng đang diễn ra thì chỉ bỏ phần từ hôm nay trở đi (phần đã qua giữ nguyên). Khoảng đã kết thúc thì không xóa được, không sửa được. "Sửa" giữ ngày bắt đầu đang lưu (kể cả đã qua, khi đó ngày cuối ≥ hôm nay) thì sửa tại chỗ, giữ id; đổi ngày bắt đầu (≥ hôm nay) thì xóa + thêm trong một giao dịch, cùng quy tắc (sửa sau G2, TĐ-4; trước đây: "Sửa" = xóa + thêm trong một giao dịch, cùng quy tắc) |
| GA-7 | Ngoại lệ: "sửa ngoại lệ" là lưu lại toàn bộ danh sách ca của ngày đó (thay thế) |
| GA-8 | Nhật ký dịch vụ giữ vô thời hạn trong MVP. Nhật ký không chứa dữ liệu khách, chỉ có id và tên nhân viên thao tác (G-3) |
| GA-9 | (Đề xuất cho spec F3, không phải yêu cầu F1) Hết 12 tháng thì ẩn danh lịch hẹn (xóa tên, SĐT), giữ dòng để D8 vẫn đúng và để thống kê. Mốc 12 tháng tính từ giờ kết thúc lịch hẹn |
| GA-10 | Thứ tự trong danh sách quản trị và danh sách khách: theo tên (so sánh tiếng Việt), vì spec không có thứ tự hiển thị (D11) |
| GA-11 | Trước khi có F2, F1 được phát triển và test với bản giả `getActor()` chỉ bật ở dev/test; không có môi trường truy cập công khai nào chạy F1 trước F2 (NFR-008) |
| GA-12 | Vùng hosting Singapore cho app và DB (ADR-0001), **nếu** câu hỏi mở Q1 cho phép |

## Câu hỏi mở
| ID | Câu hỏi | Vì sao khó đổi sau này | Đề xuất |
| --- | --- | --- | --- |
| Q1 | **Dữ liệu khách (F3) có được lưu trên máy chủ ở nước ngoài (Singapore) không?** Lưu ở nước ngoài là chuyển dữ liệu cá nhân ra nước ngoài theo Nghị định 13/2023/NĐ-CP (Điều 25: phải lập hồ sơ đánh giá tác động chuyển dữ liệu ra nước ngoài và gửi cơ quan chức năng). Luật Bảo vệ dữ liệu cá nhân 2025 (hiệu lực từ 01/01/2026) và quy định lưu trữ dữ liệu trong nước (Nghị định 53/2022/NĐ-CP) có thể đặt thêm yêu cầu. Kiến trúc sư không đưa ra tư vấn pháp lý; chủ thương hiệu chịu trách nhiệm dữ liệu (A9) | Chuyển nhà cung cấp/vùng sau khi có dữ liệu khách tốn công di chuyển và có rủi ro. Vùng hosting ảnh hưởng chi phí và gánh vận hành (ADR-0001) | Chủ dự án hỏi tư vấn pháp lý trước G2 của F3 (chưa cần ngay cho F1/F2 vì chưa có dữ liệu khách). F1 vẫn chọn Singapore được: F1+F2 chỉ có dữ liệu danh mục và tài khoản nhân viên. Stack A chạy được ở hosting trong nước nếu cần |

Ngoài Q1, không còn câu hỏi mở chặn F1.

## Rollback và rủi ro
**Rollback:**
- F1 phát hành lần đầu cùng F2, trên DB mới, không có dữ liệu cũ. Rollback trước khi có dữ liệu thật là triển khai lại bản trước và chạy migration down (F1 cung cấp down script cho migration của mình).
- Sau khi có dữ liệu danh mục thật: migration chỉ tiến theo kiểu mở rộng rồi thu gọn (expand/contract). Thêm cột/bảng trước, bỏ sau ở bản phát hành kế tiếp. Rollback app không cần rollback DB.
- Trước mỗi migration ở production: tạo nhánh/bản chụp Neon (miễn phí, tức thời) để khôi phục.

**Rủi ro:**
| ID | Rủi ro | Mức | Giảm thiểu |
| --- | --- | --- | --- |
| RP-1 | Quy tắc khả dụng/mốc khả dĩ sai (R1 của spec), làm F3 hiện giờ sai | Cao | Hàm thuần, unit test theo đúng ví dụ spec và ca biên; F3 test lại |
| RP-2 | Một đường ghi mới quên giao thức khóa, làm hỏng bất biến giữa bảng (ca ngoài giờ mở cửa) | TB | Helper `withLocationLock` bắt buộc; review; test kiểm bất biến; ràng buộc trong bảng vẫn giữ |
| RP-3 | `lower()` của Postgres không gập đúng chữ hoa tiếng Việt nếu locale DB là `C`; chuỗi NFC/NFD lọt trùng tên | TB | Ứng dụng chuẩn hóa NFC; tạo DB với locale UTF-8 (`C.UTF-8` hoặc ICU); test có "Đ"/"đ" và chuỗi NFD |
| RP-4 | Neon Free tự tắt compute, lần đầu sau khi rảnh chậm hơn, có thể làm p95 vượt 1 giây (NFR-005) ở lưu lượng thấp | TB | Đo ở staging; nếu vượt thì tắt auto-suspend (gói trả phí) hoặc ping giữ ấm trong giờ mở cửa; app và DB cùng vùng |
| RP-5 | Q1 (pháp lý) buộc đổi vùng hosting | TB | Stack chuẩn, khóa nhà cung cấp thấp; quyết trước F3 |
| RP-6 | Next.js thay đổi nhanh / lỗ hổng framework | TB | Ghim phiên bản; kiểm quyền ở lớp dịch vụ; Dependabot + `dependency-update` |
| RP-7 | Bản giả đăng nhập lọt lên production | Cao (nếu xảy ra) | Chặn khởi động khi `NODE_ENV` ngoài allowlist và trong bản build production (sửa sau G2, TĐ-1, TĐ-2); NFR-008; review bảo mật ở G4 |
| RP-8 | CI chưa có Postgres nên test integration không chạy, hoặc bị tắt để "cho qua" (vi phạm P5) | TB | Xin chủ dự án cho phép sửa `ci.yml` ở P4 trước khi viết test integration |
| RP-10 | Kiểm phiên bản: đơn vị thô (`barber.schedule_version`) gây xung đột "giả" khi hai người sửa hai ngày khác nhau của cùng thợ; một hàm ghi mới quên tăng version thì mất tác dụng chặn mất cập nhật | Thấp | Ít người sửa cùng lúc (một quản lý/cơ sở + chủ thương hiệu); hàm trả `newVersion` để không phải tải lại sau mỗi lần lưu của chính mình; helper ghi nhận `expectedVersion` bắt buộc; test VC-3/VC-4/VC-13 tham số hóa trên mọi hàm, VC-14 bắt hàm ghi bị sót; xung đột giả là hành vi chấp nhận (VC-10) |
| RP-11 | Móc chỉ có trong test (`TEST_HOOKS`) hoặc bản giả đăng nhập (`AUTH_DEV_STUB`) chạy ở production: móc `skipVersionCheck` làm mất tác dụng QĐ-G2-1, móc độ trễ làm chậm hệ thống | Thấp | `assertSafeRuntimeConfig` chặn khởi động khi `NODE_ENV` ngoài allowlist và trong bản build production; `testHooks.run` là no-op khi `NODE_ENV` khác `test` và trong bản build production (sửa sau G2, TĐ-1, TĐ-2); test TH-1; TM-06 |
| RP-9 | Spec G-8 cho phép khoảng nghỉ không giới hạn. Dùng `daterange` nên không phát sinh nhiều dòng; không có rủi ro dữ liệu. Nay ngày cuối khoảng nghỉ (và ngày ngoại lệ ca) phải nằm trong 365 ngày tới, nên số dòng tương lai có cận (sửa sau G2, TĐ-3) | Thấp | Cận trên 365 ngày (luồng 2, 4; TM-31) (sửa sau G2, TĐ-3) |

## Ảnh hưởng tới spec F1 (đã duyệt G1, không sửa)
Kiểm phiên bản (QĐ-G2-1) tạo hành vi người dùng thấy được mà spec F1 chưa có: một lần lưu có thể bị từ chối với "Dữ liệu đã bị người khác thay đổi, vui lòng tải lại", dù dữ liệu gửi lên hợp lệ.
- Hành vi này không mâu thuẫn FR/NFR nào. Mọi tiêu chí chấp nhận của spec giả định một người thao tác trên dữ liệu mới nhất, nên vẫn đạt.
- NFR-007 chỉ nói về vi phạm ràng buộc, không nói về mất cập nhật. Vì vậy ca VC-1..VC-14 không có ID yêu cầu gốc; plan truy vết tạm về NFR-007 như phần mở rộng và về QĐ-G2-1.
- Chủ dự án đã chọn (a) khi duyệt G2 ngày 2026-11-28. Hai lựa chọn khi đó:
  - (a) Chấp nhận như quyết định thiết kế duyệt ở G2, truy vết tới QĐ-G2-1. Không quay về G1. Đây là đề xuất của kiến trúc sư, vì không đổi phạm vi.
  - (b) Bổ sung một NFR mới vào spec F1 (ví dụ NFR-009 "Chặn mất cập nhật"). Đây là sửa spec, phải qua lại G1 theo WORKFLOW quy tắc 4.

## Việc cần chủ dự án cho phép (ngoài G2)
- Sửa `.github/workflows/ci.yml` để thêm service Postgres cho test integration (P4).
- Thêm các dependency ở ADR-0001 (P3/P4, theo POLICIES P3).
- Ghi rủi ro tồn dư của threat model vào `docs/process/RISK-REGISTER.md`, và về sau điền `docs/process/OPERATIONS.md` (sao lưu, RPO/RTO). Hai file thuộc `docs/process/`, cần cho phép rõ.

## Truy vết
| FR/NFR | Mục thiết kế |
| --- | --- |
| FR-001 | Mô hình `location`; GA-1, GA-2; ADR-0002 Q1 |
| FR-002 | `service`; luồng 7 |
| FR-003 | `service_audit`; luồng 7; TM-10 |
| FR-004 | `barber` (UNIQUE, trigger); hàm `createBarber`/`renameBarber` |
| FR-005 | `barber_service`; `setBarberServices`; khóa `service FOR SHARE`; `barber.services_version` |
| FR-006 | cột `active`; `publicCatalog`, `eligibleBarbers` |
| FR-007 | FK `RESTRICT`/`CASCADE`; luồng 5, 6; phần F3 |
| FR-008 | `opening_hours`; luồng 3 |
| FR-009 | `shift_template`, `shift_exception`; luồng 1, 2; GA-7 |
| FR-010 | `CHECK`, `EXCLUDE`; luồng 1, 2 |
| FR-011 | `location_closure`, `barber_time_off`; luồng 4; GA-6 |
| FR-012 | `getWeekSchedule`; mục Giao diện |
| FR-013 | Chuyển F3: phác thảo `appointment`, ADR-0002 Q4 |
| FR-014 | `computeAvailability`, `possibleStarts` (phương án 3A) |
| FR-015 | `eligibleBarbers`, `publicCatalog` |
| FR-016 | Giao diện với F2; `authorize`; mục Bảo mật |
| NFR-001 | `src/lib` định dạng; GA-3 |
| NFR-002 | Lớp dịch vụ + ràng buộc DB (ADR-0002) |
| NFR-003 | Không lưu thời điểm ở F1; "hôm nay" tính ở DB theo `Asia/Ho_Chi_Minh` (ADR-0001) |
| NFR-004 | Không cache; revalidate sau ghi |
| NFR-005 | Một lần nạp dữ liệu + hàm thuần; app/DB cùng vùng; RP-4 |
| NFR-006 | `barber` chỉ `display_name`; `appointment` để F3 |
| NFR-007 | ADR-0002 Q1-Q4 (ràng buộc + khóa) |
| (Quyết định G2, ngoài spec) Chặn mất cập nhật | ADR-0002 Q5; mục "Kiểm phiên bản"; QĐ-G2-1; test VC-1..VC-14. Gắn với NFR-007 như phần mở rộng: hai thao tác ghi đồng thời dựa trên cùng một bản đọc thì nhiều nhất một thành công |
| (Quyết định G2) 404 trước 403 | QĐ-G2-2; VC-8; TM-03 |
| NFR-008 (bổ sung) | Mục "Cờ chỉ dành cho dev/test"; TH-1; RP-11 |
| NFR-008 | GA-11; TM-06 |

## Thay đổi sau G2
Văn bản đã duyệt G2 (2026-11-28) được sửa trực tiếp ở các chỗ liên quan; mỗi chỗ có nhãn "(sửa sau G2, TĐ-n)". TĐ-3 thêm một quy tắc nghiệp vụ mới (cận trên ngày) theo spec đã sửa, chủ dự án duyệt. TĐ-4 đổi cách sửa ngày nghỉ (GA-6) và thêm `id` vào kết quả trả về, chủ dự án duyệt. Không đổi quyết định thiết kế nào khác, không đổi ID đã có, không đổi trạng thái duyệt.

| ID | Ngày | Nội dung | Lý do | Nguồn | Mục bị ảnh hưởng |
| --- | --- | --- | --- | --- | --- |
| TĐ-1 | 2026-11-29 | **Allowlist `NODE_ENV`.** Bản giả `getActor()` chỉ bật khi `NODE_ENV` đúng chính xác `development` hoặc `test` và `AUTH_DEV_STUB=1`; móc test vẫn chỉ khi `NODE_ENV` đúng `test` và `TEST_HOOKS=1`. `assertSafeRuntimeConfig` ném lỗi khi `NODE_ENV` ngoài allowlist (gồm `production`, `Production`, `staging`, rỗng, không đặt) mà `AUTH_DEV_STUB` hoặc `TEST_HOOKS` có **khai báo** (kể cả rỗng). Thay cho điều kiện cũ `NODE_ENV !== 'production'` / "production mà có cờ thì thoát" | Điều kiện phủ định để lọt mọi giá trị `NODE_ENV` lạ hoặc thiếu (gõ sai, viết hoa, không đặt) thành "không phải production" và bật bản giả; allowlist thì mặc định từ chối | Review G8 đợt 1; quyết định chủ dự án (review T010) | "Giao diện với F2"; "Cờ chỉ dành cho dev/test và chặn khởi động ở production"; Bảo mật; Chiến lược kiểm thử dòng TH-1; RP-7; RP-11; threat model TM-06 |
| TĐ-2 | 2026-11-29 | **Chặn theo chế độ build.** `next build` thay biểu thức `process.env.NODE_ENV` bằng hằng `'production'`, nên `isProductionBuild()` (`src/server/build-mode.ts`) là hằng build. Trong bản build production: có khai báo cờ dev/test thì `register()` (chỉ bỏ qua khi `NEXT_RUNTIME === 'edge'`) thoát mã khác 0, bất kể `NODE_ENV` lúc chạy; bản giả `getActor()` và móc test không bao giờ bật; chuỗi kết nối DB local mặc định không bao giờ dùng. Giới hạn: Vitest, `next dev`, node thường không thay biểu thức nên chỉ allowlist quyết định; `experimental.allowDevelopmentBuild` phá cơ chế, bị cấm, có test ở T035; Next mở cổng khoảng 150 ms trước `register()` nhưng giữ request tới khi xong (đã chấp nhận), nên tiêu chí smoke test là "không trả lời request nào", không phải "thoát trước khi mở cổng" | Tiền đề cũ "`next start` luôn chạy `NODE_ENV=production`" sai: Next 16 giữ `NODE_ENV` có sẵn, nên bản build production chạy với `NODE_ENV=development`/`test` sẽ qua allowlist | Review G8 đợt 2 (R2-1) và đợt 3 (R3-1); quyết định chủ dự án | "Giao diện với F2"; "Cờ chỉ dành cho dev/test và chặn khởi động ở production"; Bảo mật; Chiến lược kiểm thử dòng TH-1; RP-7; RP-11; threat model TM-06 |
| TĐ-3 | 2026-12-01 | **Cận trên 365 ngày cho ngày tương lai.** Ngày ngoại lệ ca (`saveException`, T026) và ngày cuối khoảng nghỉ cơ sở/thợ (thêm, sửa; T027, T028) phải ≤ hôm nay + 365 (hôm nay giờ VN, lấy từ DB). Hôm nay + 365 nhận, hôm nay + 366 bị 409 `RULE_VIOLATION` "Chỉ được chọn ngày trong vòng 365 ngày tới (đến {dd/mm/yyyy}). Hãy chọn lại ngày". Một hằng số, một helper dùng chung. Kiểm ở tầng ứng dụng trong giao dịch (CHECK ở DB không dùng được `now()`), ngay sau kiểm ngày đã qua, trước bước "không đổi gì". Không áp cho xóa (giả định của điều phối) | Không có cận trên thì người nội bộ (quản lý, hoặc script lỗi) ghi được hàng triệu dòng ngoại lệ/ngày nghỉ ở ngày rất xa; câu quét D19 của `setOpeningHours` (mọi ngoại lệ `work_date ≥ hôm nay`) chạm `statement_timeout`, cơ sở không đổi được giờ mở cửa. Security-reviewer đánh giá rủi ro thấp-trung bình | B-27 (`docs/reports/6-catalog/backlog.md`); review T026 của security-reviewer; quyết định chủ dự án; "APPROVED G1 amend F1 2026-11-30" trên issue #6 | Luồng 2 (lưu ngoại lệ), luồng 4 (ngày nghỉ); bảng mã lỗi (`RULE_VIOLATION`); Bảo mật; Chiến lược kiểm thử dòng FR-009, FR-011; RP-9; threat model TM-31 |
| TĐ-4 | 2026-12-01 | **Sửa ngày nghỉ: hai nhánh (phương án B).** Áp cho `updateLocationClosure` (T027) và `updateBarberTimeOff` (T028). `from` bằng đúng ngày bắt đầu đang lưu thì được nhận kể cả khi đã qua (khoảng đang diễn ra) và hàng được `UPDATE` tại chỗ (giữ id, không tách hàng); chỉ đổi lý do hoặc chỉ đổi ngày cuối cũng đi nhánh này; đổi lý do áp cho cả hàng, kể cả ngày đã qua (ngày và lịch đã qua không đổi, chỉ ghi chú). `from` khác ngày bắt đầu đang lưu thì phải ≥ hôm nay (pastStart) và vẫn xóa + thêm trong một giao dịch (id mới; khoảng đang diễn ra giữ phần đã qua ở hàng cũ). Giữ ngày bắt đầu đã qua mà ngày cuối < hôm nay → 409 `RULE_VIOLATION` "Ngày kết thúc nghỉ không thể trước hôm nay ({dd/mm/yyyy}). Muốn bỏ các ngày nghỉ từ hôm nay trở đi, hãy xóa ngày nghỉ này (các ngày đã qua được giữ lại)". Gửi lại y như cũ là không đổi gì (VC-13 (b) áp được cho khoảng đang diễn ra). Thứ tự kiểm: đã kết thúc → ngày đã qua (kèm ngoại lệ trên) / ngày cuối trước hôm nay → cận trên 365 (TĐ-3) → không đổi gì → trùng. Thêm/sửa trả thêm `id` (thêm → id mới; sửa giữ ngày bắt đầu hoặc không đổi → id cũ; sửa đổi ngày bắt đầu → id mới) | Bản cũ ("sửa = xóa + thêm", khoảng mới phải `start ≥ hôm nay`) không cho sửa khoảng đang diễn ra mà không đổi ngày bắt đầu: gửi lại nguyên khoảng bị từ chối vì ngày bắt đầu đã qua, VC-13 (b) không áp được, và mỗi lần sửa tách hàng, đổi id | Review T027 (GA-6, `docs/reports/6-catalog/P4-T027.md`); quyết định chủ dự án; "APPROVED G1/G2 amend F1 2026-12-01" trên issue #6 | Luồng 4 (ngày nghỉ); "Định nghĩa không đổi gì"; Giao diện (kết quả trả về hàm ngày nghỉ); Chiến lược kiểm thử dòng FR-011; GA-6; spec FR-011 (4) (TĐ-4 trong "Thay đổi sau G1"); tasks T027, T028, GT-2 |
