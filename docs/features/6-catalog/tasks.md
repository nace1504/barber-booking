# Danh sách task: F1 Danh mục và giờ làm
Spec/Plan: `spec.md` (đã duyệt G1 2026-11-28), `plan.md` (đã duyệt G2 2026-11-28, chọn (a), kèm QĐ-G2-1, QĐ-G2-2) · Trạng thái: **Chờ duyệt G3** · Ngày: 2026-11-28 (cập nhật 2026-11-29 theo review G3)
Issue: #6 · Nhánh: `feat/6-catalog`
ADR: `docs/adr/0001-tech-stack.md`, `docs/adr/0002-concurrent-write-consistency.md` (Đã duyệt) · Threat model: `docs/reports/6-catalog/threat-model.md`

Ghi chú: "⚠ Cần phép" = task cần chủ dự án cho phép riêng trước khi bắt đầu (cài dependency, sửa `.github/workflows/ci.yml`). Task cần phép chỉ chứa đúng việc cần phép, không lẫn việc khác.

## Tổng quan
| ID | Task | Độ lớn | Phụ thuộc | Cần phép? |
| --- | --- | --- | --- | --- |
| **A. Khung dự án và công cụ** | | | | |
| T001 | Cài dependency theo ADR-0001 (chỉ `package.json`, `package-lock.json`) | S | - | ⚠ Cần phép (dependency) |
| T002 | Cấu hình TypeScript, ESLint, Prettier, Vitest; script npm; cập nhật `scripts/check.sh` | M | T001 | Không |
| **B. CI** | | | | |
| T003 | Sửa `ci.yml`: Node 24, service Postgres 17, bước e2e và smoke TH-1 | S | T001, T002 | ⚠ Cần phép (`.github/workflows/ci.yml`) |
| **C. Cơ sở dữ liệu** | | | | |
| T004 | Hạ tầng DB local/test: docker compose, kết nối, chạy migration, DB test cô lập | M | T002, T003 | Không |
| T005 | Migration 0001: `location`, `service`, `barber`, `barber_service` + ràng buộc, version, trigger | M | T004 | Không |
| T006 | Migration 0002: giờ mở cửa, ca mẫu, ngoại lệ, ngày nghỉ + `EXCLUDE` gist | S | T005 | Không |
| T007 | Migration 0003: `service_audit` append-only, role `app_migrator`/`app_runtime`, GRANT | M | T005 | Không |
| **D. Helper dùng chung** | | | | |
| T008 | Tiện ích `src/lib`: định dạng VN, HH:mm ↔ phút, chuẩn hóa tên, SĐT (GA-1) | M | T002 | Không |
| T009 | Bảng mã lỗi, ánh xạ lỗi DB 23505/23P01/23503/23514, logger che dữ liệu | S | T005, T006 | Không |
| T010 | `testHooks`, `assertSafeRuntimeConfig` (TH-1 unit), schema `expectedVersion` | S | T002, T009 | Không |
| T011b | Helper test: `race.ts` (hai client, barrier, `waitForLockWait`), `query-spy.ts`, kèm self-test (làm trước T011) | S | T004, T010 | Không |
| T011 | Giao dịch có khóa: `withLocationLock`/`withServiceLock`, `lock_timeout` + thử lại → 503 `BUSY`, khóa hàng version, `todayVN` | M | T004, T009, T010, T011b | Không |
| T012 | `Actor`, `getActor` giả (`AUTH_DEV_STUB`), `authorize` theo ma trận D1, 404 trước 403 (QĐ-G2-2) | M | T009, T010 | Không |
| T013 | `defineWriteOp`, barrel `index.ts`, kiểu dòng `cases.ts`, truy vấn kiểm bất biến, `rp02-lock-required` | M | T011, T012 | Không |
| T013b | Các file test tham số hóa VC-3, VC-4, VC-13, FR-016, VC-14 (+ `read-cases.ts`) | M | T013 | Không |
| T014 | Khung Next.js + instrumentation gọi `assertSafeRuntimeConfig` + smoke TH-1 bản build production | S | T003, T010 | Không |
| **E. Chức năng danh mục và lịch làm việc** | | | | |
| T015 | Cơ sở: `createLocation`, `updateLocation`, đọc quản trị | M | T008, T013b | Không |
| T016 | Cơ sở: `setLocationActive`, `deleteLocation` (D20, cascade) | M | T015 | Không |
| T017 | Dịch vụ: `createService`, `updateService` + ghi `service_audit`, `listServices` (G-11) | M | T007, T013b | Không |
| T018 | Dịch vụ: `setServiceActive`, `deleteService`, `listServiceAudit` | M | T017 | Không |
| T019 | Thợ: `createBarber`, `renameBarber`, đọc thợ (VC-1, VC-11, VC-12) | M | T016 | Không |
| T020 | Thợ: `setBarberActive`, `deleteBarber` (VC-5 (d), VC-8 (4)) | M | T019 | Không |
| T021 | Gán dịch vụ: `setBarberServices` (khóa `service FOR SHARE`) | M | T018, T020 | Không |
| T022 | Giờ mở cửa: `setOpeningHours` (định dạng, version, VC-5 (b), VC-7) | M | T016 | Không |
| T023 | Giờ mở cửa: chặn khi có ca vướng giờ mới (D19, G-6) | M | T022 | Không |
| T024 | Ca mẫu tuần: `saveTemplateDay` (FR-009, FR-010) | M | T020, T023 | Không |
| T025 | Test đồng thời ca mẫu: NFR-007 (b)(c1)(c2), VC-5 (c), VC-8 (3), VC-9 | M | T024 | Không |
| T026 | Ngoại lệ ca: `saveException`, `deleteException` (VC-10, "hôm nay") | M | T024 | Không |
| T027 | Ngày nghỉ cơ sở: `addLocationClosure`, `updateLocationClosure`, `deleteLocationClosure` (GA-6) | M | T022 | Không |
| T028 | Ngày nghỉ thợ: `addBarberTimeOff`, `updateBarberTimeOff`, `deleteBarberTimeOff` | S | T027, T020 | Không |
| **F. Tính khả dụng và đọc** | | | | |
| T029 | Hàm thuần `computeAvailability`, `possibleStarts` (FR-014, R1) | M | T008 | Không |
| T030 | `loadScheduleData`, `eligibleBarbers` trên DB thật | M | T021, T026, T028, T029 | Không |
| T031 | `publicCatalog` DTO allowlist (FR-015, FR-016 (5)) | M | T030 | Không |
| T032 | `getWeekSchedule` theo cơ sở/thợ (FR-012) | M | T026, T028 | Không |
| T033 | VC-14 chốt danh mục hàm ghi đầy đủ; bảng quyền FR-016 đủ; rà NFR-002 | S | T031, T032 | Không |
| T034 | Bằng chứng "bỏ khóa thì (c2) và VC-9 đỏ" ghi vào `docs/reports/6-catalog/` | S | T025, T026 | Không |
| **G. Giao diện quản trị** | | | | |
| T035a | Nền an toàn quản trị (không UI): logger, header bảo mật, `getActor` UUID, luật lint B-49, bọc Server Action `runAction` (tách từ T035, 2026-12-09) | M | T014, T033 | Không |
| T035b | Khung giao diện quản trị, đăng nhập giả cho dev, Server Action thợ đầu tiên, cấu hình Playwright, smoke R3-G2/R5-G8 (tách từ T035, 2026-12-09) | M | T035a | Không |
| T036 | Màn hình cơ sở | M | T035b | Không |
| T037 | Màn hình dịch vụ và nhật ký | M | T035b | Không |
| T038 | Màn hình thợ và gán dịch vụ | M | T036, T037 | Không |
| T039 | Màn hình giờ mở cửa và ngày nghỉ cơ sở | M | T036 | Không |
| T040 | Màn hình lịch của thợ: mẫu tuần, ngoại lệ, ngày nghỉ thợ | M | T038, T039 | Không |
| T041 | Màn hình lịch tuần (cơ sở, thợ) | M | T040 | Không |
| **H. E2E, hiệu năng, tài liệu** | | | | |
| T042 | E2E xuyên suốt: luồng nhập liệu ban đầu, yêu cầu giả mạo (sửa DOM, không phát lại request thô), rà tiếng Việt | M | T041 | Không |
| T043 | Đo NFR-005: dữ liệu mẫu A1, script đo p95 gọi lớp dịch vụ (local và DB staging), báo cáo | M | T031, T023 | Không |
| T044 | Tài liệu: mục "Lệnh" ở `CLAUDE.md`, `CLAUDE.md` module, architecture, glossary (giao `tech-writer`) | S | T042, T043 | Không |

Tổng: 47 task (T001-T044, cộng T011b, T013b tách ở review G3; T035 tách thành T035a, T035b ngày 2026-12-09). S: 11, M: 36, L: 0. Task cần phép riêng: T001, T003.
Thứ tự thực hiện nhóm D: T008, T009, T010, **T011b, T011**, T012, T013, T013b, T014. T011b làm trước T011 vì test NFR-007 (b) của T011 cần `waitForLockWait` trong `race.ts`; hai helper này không phụ thuộc code giao dịch.

## Quy tắc vận hành (chủ dự án đặt 2026-11-29, áp dụng từ T013b trở đi)

**A. Review độc lập trước khi báo cáo.** Sau mỗi nhóm task, trước khi báo cáo cho chủ dự án, chạy `/review` (code-reviewer + security-reviewer) và sửa mọi mục "phải sửa". Báo cáo chỉ nêu: kết quả `check.sh --full` và CI; các mục "nên sửa/gợi ý" của reviewer không làm, kèm lý do; các điểm reviewer và điều phối bất đồng. Không kể lại từng bước.

**B. Khi nào dừng, khi nào chạy liền.**
- **Dừng** sau task chạm: khóa/giao dịch, auth/phân quyền, availability/lịch, migration, CI/workflows, test-hooks/runtime-config, hoặc bất kỳ cổng G nào.
- **Chạy liền** (tối đa 5 task, mỗi task một commit, `check.sh` xanh mới sang task kế) với task thường: UI admin, test bổ sung, docs, helper thuần.
- **Luôn dừng** khi: `check.sh` hoặc CI đỏ mà không tự sửa được sau 2 lần; cần sửa file ngoài phạm vi (`docs/process/`, `.claude/`, plan, spec, ADR); cần xin quyền (⚠).

**B2. Quy tắc chạy liền (chủ dự án đặt sau T020, thay phần "dừng sau mỗi task chạm giao dịch/khóa" của B).** Sau mỗi task: `bash scripts/check.sh --full` (phải in 0), `/review` độc lập, push, rồi làm tiếp task kế trong tasks.md nếu không có điều kiện dừng nào dưới đây. Dừng và báo cáo một trang khi có **bất kỳ** điều kiện nào:
1. Review còn mục "phải sửa" sau 2 vòng sửa, hoặc `check.sh --full` đỏ mà chưa tự sửa được sau 2 lần.
2. Lỗi bảo mật có đường khai thác cụ thể.
3. Cần quyết định mới: đổi hành vi nhìn thấy được, đổi plan/spec/ADR/threat-model, thêm dependency, hoặc câu thông báo người dùng mới (liệt kê để chủ dự án duyệt nhanh sau; không dừng chỉ vì câu thông báo, trừ khi trái quy tắc đã chốt).
4. Hai reviewer bất đồng.
5. Hết một nhóm task (A–H), tức là task kế thuộc nhóm khác.
6. Task kế cần phép đặc biệt (cột "Cần phép?") hoặc chạm `.claude/`, `docs/process/`, `.github/`, migrations đã duyệt.
7. Mỗi phiên tối đa 4 task; làm đủ 4 thì dừng, ghi rõ "tiếp tục từ Txxx".

Mỗi task vẫn một hoặc vài commit riêng, chỉ commit khi `check.sh` in 0; không force-push. Báo cáo cuối phiên một trang: task đã xong, điều kiện dừng nào kích hoạt, các mục đã tự quyết (chỉ tên), câu thông báo mới (nếu có), backlog thêm gì.

**C. Chính sách quyết định đã chốt** (tự áp dụng, ghi vào báo cáo, không hỏi lại):
1. Lỗi không rõ → `INTERNAL_ERROR` 500, thông báo chung chung; chi tiết chỉ vào log. Log chỉ chứa SQLSTATE, tên ràng buộc/bảng, op, requestId; không bao giờ ghi message/detail/cause/giá trị của lỗi Postgres.
2. Id không tồn tại (sai từ đầu hoặc bị xóa giữa chừng) → 404 `NOT_FOUND`.
3. Câu thông báo lỗi tiếng Việt có dấu, ngắn, nói rõ cách xử lý; câu plan đã nêu thì khớp nguyên văn và có test so từng dòng.
4. `mapDbError` không dựa vào nội dung thông báo lỗi; hàm xóa truyền `{ operation: 'delete' }` và có test cả hai nhánh.
5. Cờ dev/test (`AUTH_DEV_STUB`, `TEST_HOOKS`) theo allowlist `NODE_ENV ∈ {development, test}`; hook test chỉ chạy qua `testHooksEnabled()`.
6. Mọi lệnh ghi đi qua `runWriteTx`; thứ tự khóa `location` → `service` (id tăng dần) → hàng version/con; thử lại chỉ trên 55P03/40P01/40001, 3 lượt; 57014 → 503 `BUSY`, không thử lại.
7. Mọi test dùng `testHooks` gọi `reset()` trong `afterEach`; mọi test đồng thời có kiểm ngược (bỏ khóa thì đỏ).
8. Không dùng lệnh phá hủy thay đổi chưa commit (`git checkout --`, `git restore`, `git reset --hard`, `git clean`) khi working tree có thay đổi chưa commit; kiểm ngược chỉ làm sau khi đã `git add` hoặc `stash`.
9. Một task một commit; không force push; không sửa `docs/process/`, `.claude/`, plan, spec, ADR nếu chưa được phép.

10. **Chính sách E (chủ dự án đặt sau báo cáo đợt 9):**
    - Mục "phải sửa" của reviewer: sửa ngay.
    - Mục "nên sửa" và gợi ý: tự quyết. Làm ngay nếu sửa nhanh (dưới 15 phút) và chạm đúng file của task; còn lại ghi vào `docs/reports/6-catalog/backlog.md` kèm lý do, không hỏi.
    - Chỉ báo cáo cho chủ dự án: (a) lỗi bảo mật có đường khai thác cụ thể; (b) điểm cần quyết định mới (đổi hành vi nhìn thấy được, đổi plan/spec/ADR); (c) điểm hai reviewer bất đồng.
    - Báo cáo tối đa một trang; các mục đã tự quyết chỉ liệt kê tên.
    - Không thêm luật lint, test bảo vệ hay công cụ mới ngoài phạm vi task, trừ khi là mục "phải sửa" hoặc điểm bảo mật (a).

**Chỉ hỏi chủ dự án khi:** quyết định mâu thuẫn plan/ADR/spec; liên quan bảo mật hoặc dữ liệu thật; không đảo ngược được; hoặc chưa có luật ở trên. Khi hỏi: nêu phương án, khuyến nghị, hệ quả của mỗi phương án, ngắn gọn.

## Quy ước chung cho mọi task
- **Cách làm việc trên nhánh (đề xuất, xem Giả định GT-1):** mỗi task là **một commit** (hoặc vài commit nhỏ cùng ghi ID task) trên `feat/6-catalog`, không tạo nhánh con. Thông điệp theo Conventional Commits, nêu ID task và yêu cầu, ví dụ `feat(catalog): add saveTemplateDay (T024, FR-009, FR-010)`. **Một PR nháp duy nhất** `feat/6-catalog` → `main` mở ngay sau T003 (quyết định G3); các commit sau đẩy lên cùng PR để CI chạy liên tục; PR chuyển "ready for review" ở G4. Chủ dự án có thể review theo mốc A..H (xem lịch sử commit theo nhóm).
- **Test đi cùng code:** test của task nằm trong cùng commit với code. Tên test bắt đầu bằng ID yêu cầu/ca, ví dụ `it('FR-001 (2) rejects duplicate name after normalization', ...)`, để test-engineer truy vết.
- **Vị trí test:** `tests/unit/**` (Vitest, không DB), `tests/integration/**` (Vitest + Postgres thật, mỗi file một DB riêng nhân bản từ DB mẫu đã migrate), `tests/e2e/**` (Playwright), `tests/smoke/**` (TH-1).
- **Bảng tham số dùng chung:** `tests/integration/write-ops/cases.ts` (hàm ghi, tạo ở T013) và `tests/integration/write-ops/read-cases.ts` (hàm đọc, tạo ở T013b). Mỗi task chức năng **thêm dòng của hàm mình** vào bảng; các test VC-3, VC-4, VC-13, FR-016 và VC-14 tự chạy cho dòng mới.
- **Quy ước test đồng thời (bổ sung ở review kiểm thử P3, áp cho mọi test "50x" và mọi test hai kết nối; "50x" trong tên test nghĩa là "lặp N lần theo chế độ ở mục 7"):**
  1. **Hai phía chạy trên hai client riêng** (mỗi client `max: 1`) cộng một client quan sát; test kiểm `pg_backend_pid()` của hai phía khác nhau. Không dùng chung một pool: pool nhỏ làm `Promise.all` tự tuần tự hóa ở phía client và test xanh mà không hề chạy đồng thời trên DB.
  2. **Điểm đồng bộ (barrier) bắt buộc:** mỗi lần lặp, cả hai phía dừng ở móc `afterResolveBeforeLock` (đã tìm thấy thực thể, chưa khóa) cho tới khi **cả hai** cùng tới, rồi mới đi tiếp. Barrier có thời hạn (ví dụ 2 s) và báo lỗi rõ "phía X không tới barrier" thay vì treo. Không đặt barrier sau khi đã lấy khóa (gây deadlock giả).
  3. **Móc độ trễ** `betweenCheckAndWrite` / `betweenDeleteAndInsert` (≤ 50 ms) cho phía tới khóa trước, để phía kia chắc chắn phải chờ. Không dùng `sleep` cố định ngoài móc.
  4. **Bằng chứng có chồng giao dịch:** mỗi lần lặp, test ghi nhận cả hai phía đã qua barrier; ít nhất một lần mỗi test, client quan sát thấy phía thua đang chờ khóa (`pg_stat_activity.wait_event_type = 'Lock'`). Test đỏ nếu không lần nào thấy chờ khóa (tức test không thực sự tạo race).
  5. Kiểm **mã lỗi của phía thua** (409 `VERSION_CONFLICT` / `RULE_VIOLATION` đúng loại / 404), không chỉ kiểm "không cả hai cùng thành công": lỗi DB thô hoặc 500 lọt ra là đỏ.
  6. Mỗi lần lặp dựng lại dữ liệu ban đầu (không dùng lại trạng thái của lần trước); chạy truy vấn kiểm bất biến sau mỗi lần.
  7. **Số lần lặp theo chế độ (quyết định G3 cho QT-3):** `bash scripts/check.sh` mặc định (cũng là lệnh hook Stop gọi) chạy **5 lần** mỗi cặp; **50 lần** chỉ ở CI và `bash scripts/check.sh --full`. `check.sh` đặt `CONCURRENCY_RUNS=5` hoặc `50` (T002); bộ chạy `race.ts` (T011b) chỉ nhận đúng hai giá trị này, giá trị khác thì test lỗi rõ ràng; không đặt biến (chạy `npm test` trực tiếp) thì dùng 50. Không có chế độ nào dưới 5 lần, không có cờ bỏ qua test đồng thời. Các ca thứ tự xác định (không lặp) chạy như nhau ở mọi chế độ. Ngân sách thời gian: **toàn bộ `check.sh` mặc định tối đa 2 phút** ở local; ở `--full` mỗi test 50x dưới khoảng 15 s. Ghi thời gian thật (cả hai chế độ) vào báo cáo task. Vượt ngân sách thì báo lại, không tự giảm thêm số lần.
  8. Móc là toàn cục trong tiến trình: móc nhận tên hàm và nhãn lời gọi (`callTag`) để chỉ áp cho đúng phía. **Mọi file test dùng `testHooks` phải gọi `testHooks.reset()` trong `afterEach`** (ghi chú review T010 của chủ dự án). Test bảo vệ `tests/unit/test-hooks-reset-guard.test.ts` (thêm ở T011b): quét `tests/**`, file nào import hoặc dùng `testHooks` mà không có `afterEach` gọi `testHooks.reset()` thì đỏ, nêu tên file; có ca đối chứng với chuỗi mẫu thiếu reset để test không xanh vô điều kiện.
- **Cô lập dữ liệu test (GT-8, bổ sung):** mỗi file integration một DB riêng; `service_audit` chỉ thêm nên test không giả định bảng nhật ký rỗng, chỉ đếm số mục **tăng thêm** theo `service_id`; cấu hình `lock_timeout` cho test truyền theo lời gọi (`ctx`), không sửa `process.env` giữa chừng (Vitest chạy nhiều file trong cùng worker theo thứ tự). E2E dùng một DB `e2e` migrate mới mỗi lần chạy và tên dữ liệu có hậu tố riêng cho từng spec để các spec không giẫm nhau.
- **DoD-T (tiêu chí xong chung, áp cho mọi task, ghi lại ở từng task):**
  1. `bash scripts/check.sh` xanh trên máy local (Docker Postgres đang chạy từ T004 trở đi). Không tắt, không `skip`, không nới luật lint để cho qua (POLICIES P5).
  2. Test của task pass; test cũ không đỏ.
  3. Không thêm dependency ngoài T001; không sửa `.github/`, `.claude/`, `docs/process/`, `spec.md`, `plan.md`, ADR.
  4. Không có secret trong diff.
  5. Task đổi module hoặc luồng dữ liệu thì cập nhật `docs/architecture.md`; có thuật ngữ mới thì cập nhật `docs/glossary.md` (ghi rõ ở từng task). Nếu task không đổi gì về module thì ghi "docs: không cần" trong báo cáo task.

## Chi tiết task

### A. Khung dự án và công cụ

#### T001. Cài dependency theo ADR-0001 ⚠ Cần chủ dự án cho phép riêng (dependency, POLICIES P3)
- **Mục tiêu:** cài đúng các gói đã đề xuất ở ADR-0001, ghim phiên bản chính xác. Không làm việc gì khác.
- **Yêu cầu:** ADR-0001 (phạm vi quyết định, mục "Dependency đề xuất"); POLICIES P3; TM-21; DoD "không thêm dependency chưa được duyệt".
- **Gói xin phép (cài bằng `npm install --save-exact`):**
  - `dependencies`: `next`, `react`, `react-dom`, `drizzle-orm`, `postgres` (postgres.js), `zod`.
  - `devDependencies`: `typescript`, `eslint`, `prettier`, `vitest`, `@playwright/test`.
  - **Ngoài danh sách ADR-0001, xin quyết riêng trong cùng lần duyệt** (cần để TypeScript và ESLint chạy được với TSX): `@types/node`, `@types/react`, `@types/react-dom` (định nghĩa kiểu, MIT), `typescript-eslint` (MIT, để ESLint đọc TS/TSX và áp luật cấm `dangerouslySetInnerHTML`), `@eslint/js` (MIT, bộ luật recommended). Nếu chủ dự án không đồng ý gói nào, dừng và hỏi cách thay thế.
  - Kèm theo: tải trình duyệt Chromium cho Playwright (`npx playwright install chromium`) ở máy local và CI.
  - **Không cài:** `drizzle-kit` (Giả định GT-3), `tsx` (GT-4), thư viện ngày giờ (ADR-0001), argon2 (F2).
- **File chạm:** `package.json` (chỉ khối `dependencies`/`devDependencies`), `package-lock.json`.
- **Test cần viết:** không có test mới (task chỉ cài gói). Kiểm chứng: `npm ci` chạy sạch từ lockfile; `npm ls --depth=0` liệt kê đúng các gói trên với phiên bản cố định; báo cáo task ghi phiên bản và giấy phép đã xác nhận của từng gói.
- **Tiêu chí xong:** DoD-T (check.sh vẫn xanh vì chưa có script lint/test); phiên bản ghim chính xác (không `^`, `~`); docs: không cần (ADR-0001 đã ghi).
- **Phụ thuộc:** - · **Độ lớn/rủi ro:** S / rủi ro thấp (chuỗi cung ứng: chỉ gói đã duyệt).

#### T002. Cấu hình công cụ: TypeScript, ESLint, Prettier, Vitest; cập nhật `scripts/check.sh`
- **Mục tiêu:** có lệnh lint, typecheck, format, test chạy được; `scripts/check.sh` gọi đủ các lệnh; luật lint cấm `dangerouslySetInnerHTML`.
- **Yêu cầu:** DoD "Lint và CI xanh"; POLICIES P5; TM-08 (cấm `dangerouslySetInnerHTML` bằng luật lint); NFR-003 (test chạy với `TZ=UTC` để không phụ thuộc múi giờ máy); ADR-0001 (TypeScript strict, Node 24).
- **File chạm:** `tsconfig.json` (strict, path alias `@/` → `src/`), `eslint.config.mjs`, `.prettierrc.json`, `.prettierignore`, `vitest.config.ts` (hai project `unit` và `integration`; `env.TZ = 'UTC'`; project `integration` đặt `TEST_HOOKS=1`; Vitest tự đặt `NODE_ENV=test`), `package.json` (khối `scripts`: `lint`, `typecheck`, `format`, `test`, `test:unit`, `test:integration`; `engines.node >= 24`; `"type": "module"`), `scripts/check.sh` (thêm `npm run typecheck`, giữ `set -e`; **thêm chế độ `--full`**: mặc định export `CONCURRENCY_RUNS=5`, `--full` export `CONCURRENCY_RUNS=50`; đối số lạ thì thoát mã khác 0 kèm hướng dẫn dùng; xem quy ước test đồng thời mục 7), `.gitignore` (thêm `.next/`, `test-results/`, `playwright-report/`), `tests/unit/tooling.test.ts`.
- **Test cần viết (unit):**
  - `tests/unit/tooling.test.ts` › `TM-08 ESLint rejects dangerouslySetInnerHTML`: chạy ESLint API trên chuỗi TSX mẫu có `dangerouslySetInnerHTML`, kỳ vọng có lỗi; chuỗi không có thì không lỗi.
  - `tests/unit/tooling.test.ts` › `NFR-003 test runner runs in UTC`: `new Date(0).getTimezoneOffset() === 0`.
  - `tests/unit/tooling.test.ts` › `P5 npm test runs both unit and integration projects and passWithNoTests is off`: đọc `package.json`/`vitest.config.ts`, đỏ nếu `test` không gồm project `integration` hoặc nếu cấu hình cho phép "không có test vẫn xanh" (chống việc test integration lặng lẽ không chạy trong `check.sh`/CI).
  - `tests/unit/tooling.test.ts` › `QT-3 check.sh sets CONCURRENCY_RUNS=5 by default and 50 with --full; unknown argument exits non-zero` (chạy `check.sh` ở chế độ in cấu hình rồi thoát, hoặc tách phần đọc đối số thành hàm shell kiểm được; không chạy toàn bộ check lồng nhau).
- **Tiêu chí xong:** DoD-T (check.sh chạy lint + typecheck + test và xanh, cả mặc định lẫn `--full`); `npm run format` không đổi file nào sau khi chạy lần hai; docs: không cần (mục "Lệnh" của `CLAUDE.md` cập nhật ở T044).
- **Phụ thuộc:** T001 · **Độ lớn/rủi ro:** M / thấp.

### B. CI

#### T003. Sửa `.github/workflows/ci.yml`: Node 24, Postgres 17, bước e2e và smoke ⚠ Cần chủ dự án cho phép riêng (`.github/`, POLICIES P4)
- **Mục tiêu:** CI chạy được test integration trên Postgres thật (tránh RP-8) và có sẵn bước cho e2e, smoke TH-1 để không phải sửa `ci.yml` lần nữa. Chỉ sửa `ci.yml`, không lẫn việc khác.
- **Yêu cầu:** RP-8; NFR-007 và VC-1..VC-14 (cần Postgres thật ở CI, ADR-0002 "Cần test Postgres thật"); TH-1 (smoke ở CI); NFR-008; ADR-0001 (Node 24); POLICIES P3 (action ghim phiên bản).
- **Nội dung sửa (một lần):**
  - `actions/setup-node` dùng `node-version: 24`.
  - `services.postgres`: image chính thức `postgres:17`, biến khởi tạo với locale UTF-8 (`POSTGRES_INITDB_ARGS: --locale=C.UTF-8 --encoding=UTF8`, RP-3), healthcheck `pg_isready`, cổng 5432. Mật khẩu là giá trị chỉ dùng cho container CI dùng một lần, không phải secret thật.
  - `env` của job: `DATABASE_ADMIN_URL` trỏ tới service container (để globalSetup ở T004 tạo role, DB mẫu).
  - Giữ `npm ci`; đổi bước check thành `bash scripts/check.sh --full` (test đồng thời 50 lần ở CI, quyết định G3 cho QT-3).
  - Thêm bước sau check: `npx playwright install --with-deps chromium`; `npm run test:smoke --if-present` (TH-1, script có từ T014); `npm run test:e2e --if-present` với `AUTH_DEV_STUB=1` (script có từ T035b). `--if-present` nên CI xanh cả trước khi các script đó tồn tại.
  - Không thêm secret. Không đụng `deploy.yml`, `security.yml`.
- **File chạm:** `.github/workflows/ci.yml`.
- **Test cần viết:** không có test mới (test `P5 ci.yml runs check.sh --full` thêm ở T014 cùng các ca tooling khác). Kiểm chứng: `pre-commit` `check-yaml` qua; job `ci` trên PR nháp xanh và log có dòng service Postgres khỏe.
- **Sau task (GT-1):** push nhánh và mở **PR nháp** `feat/6-catalog` → `main` (liên kết #6, dùng mẫu PR). Không merge, không chuyển "ready for review" trước G4.
- **Ghi chú sau review đợt 2 (chủ dự án, 2026-11-29):** lần xin phép sửa `ci.yml` tiếp theo (⚠, POLICIES P4) gộp thêm `NEXT_TELEMETRY_DISABLED=1` cho bước build (smoke TH-1 đã đặt biến này cho các process con của nó). Không sửa `ci.yml` riêng chỉ vì việc này.
- **Tiêu chí xong:** DoD-T; CI xanh trên PR nháp; docs: ghi vào `docs/architecture.md` mục "Ràng buộc và quy ước" rằng CI có Postgres 17 (một dòng, làm ở T004 để task này chỉ chứa `ci.yml`).
- **Phụ thuộc:** T001, T002 · **Độ lớn/rủi ro:** S / TB (sai cấu hình làm CI đỏ; sửa trong cùng phạm vi được cho phép).

### C. Cơ sở dữ liệu

#### T004. Hạ tầng DB cho local và test
- **Mục tiêu:** chạy Postgres 17 local bằng Docker; kết nối Drizzle/postgres.js; công cụ chạy migration up/down; mỗi file test integration có DB sạch riêng.
- **Tiền đề (kiểm trước khi bắt đầu):** máy local đã cài **Docker Desktop** (đang chạy, `docker compose version` chạy được) và **Node >= 24** (`node --version`). Thiếu một trong hai thì **dừng và báo chủ dự án**; không tự cài, không chuyển sang Postgres cài thẳng trên máy, không bỏ qua test integration.
- **Yêu cầu:** ADR-0001 (PostgreSQL 17, Docker local); RP-3 (locale UTF-8); TM-15 (chuỗi kết nối qua biến môi trường); TM-24 (chuỗi kết nối migrator tách khỏi runtime); plan mục Rollback (migration có down script).
- **File chạm:** `docker-compose.yml` (service `db`, image `postgres:17`, locale `C.UTF-8`, mật khẩu lấy từ biến môi trường), `.env.example` (thêm khóa không có giá trị thật: `DATABASE_URL`, `DATABASE_MIGRATOR_URL`, `DATABASE_ADMIN_URL`, `DB_LOCK_TIMEOUT_MS`, `AUTH_DEV_STUB`, `TEST_HOOKS`; nếu hook chặn sửa file này thì dừng và hỏi), `src/server/db/client.ts`, `src/server/db/config.ts` (đọc env, không in giá trị), `scripts/migrate.mjs` (áp các file `migrations/NNNN_*.up.sql`/`.down.sql` theo thứ tự, ghi bảng `schema_migrations`; GT-3, GT-4), `migrations/` (thư mục rỗng + README ngắn), `tests/integration/global-setup.ts` (dùng `DATABASE_ADMIN_URL`: tạo role, tạo DB mẫu, chạy migration), `tests/integration/helpers/db.ts` (`freshDb()`: `CREATE DATABASE ... TEMPLATE` cho từng file; kết nối dưới role runtime và role migrator), `package.json` (script `db:up`, `db:migrate`, `db:migrate:down`), `docs/architecture.md` (một dòng: CI và local có Postgres 17, DB test nhân bản từ mẫu).
- **Test cần viết (integration):**
  - `tests/integration/db-setup.test.ts` › `RP-3 database uses UTF-8 and lower() folds Vietnamese`: `SHOW server_encoding = 'UTF8'`; `lower('ĐÀ') = 'đà'`.
  - `› migrations apply up then down then up cleanly` (với một migration rỗng mẫu `0000_init`).
  - `› each test file gets an isolated database` (ghi ở DB này không thấy ở DB khác).
  - `› integration tests fail with a clear message when DATABASE_ADMIN_URL is missing` (không tự bỏ qua, P5).
  - `GT-8 8 parallel freshDb() calls all succeed` (nhiều file cùng `CREATE DATABASE ... TEMPLATE` một lúc; nếu Postgres báo "source database is being accessed by other users" thì `freshDb()` phải tuần tự hóa bằng advisory lock trên DB quản trị). DB mẫu đặt `ALLOW_CONNECTIONS false` sau khi migrate.
  - `GT-8 freshDb databases are dropped at teardown` (`DROP DATABASE ... WITH (FORCE)`); globalSetup dọn DB test sót lại từ lần chạy bị ngắt (tiền tố tên riêng).
  - `GT-8 two clients from freshDb have distinct backend pids` (nền cho quy ước test đồng thời mục 1); tổng số kết nối tối đa của mọi worker nhỏ hơn `max_connections` (ghi con số trong báo cáo task).
- **Tiêu chí xong:** DoD-T; `docker compose up -d` rồi `bash scripts/check.sh` xanh; **cùng commit với test integration đầu tiên, `scripts/check.sh` gọi thêm `npm run test:integration`** (để project integration rỗng hoặc bị lọc mất thì `check.sh` đỏ, không chỉ dựa vào `npm test` của T002), và `tests/unit/tooling.test.ts` thêm ca `P5 check.sh runs npm run test:integration` kiểm điều đó (yêu cầu của chủ dự án sau T003, 2026-11-29); docs: `docs/architecture.md` như trên.
- **Phụ thuộc:** T002, T003 · **Độ lớn/rủi ro:** M / TB (cô lập DB test ảnh hưởng mọi task sau).

#### T005. Migration 0001: `location`, `service`, `barber`, `barber_service`
- **Mục tiêu:** tạo bảng danh mục với đủ ràng buộc theo mô hình dữ liệu của plan.
- **Yêu cầu:** FR-001, FR-002, FR-004, FR-005, FR-007 (FK `RESTRICT`/`CASCADE`), D20, A5, G-5, NFR-002 (DB là tuyến cuối), NFR-006, NFR-007 (a) cho tên trùng, QĐ-G2-1 (cột version), QĐ-G2-2 (UUID v4), FR-013 (chuyển F3: **F1 chừa `UNIQUE (id, location_id)` trên `barber` ở task này**), TM-07.
- **Nội dung:** `CREATE EXTENSION btree_gist`; `location` (`name` + `CHECK btrim`, `name_key` sinh `lower(name)` `UNIQUE`, `phone CHECK '^0[0-9]{9,10}$'`, `active`, `version`, `schedule_version` có `CHECK > 0`); `service` (`duration_min CHECK BETWEEN 30 AND 240 AND % 30 = 0`, `price_vnd CHECK > 0`, `version`); `barber` (`location_id REFERENCES location ON DELETE RESTRICT`, `display_name varchar(50)`, `name_key`, `version`, `services_version`, `schedule_version`, `UNIQUE (location_id, name_key)`, `UNIQUE (id, location_id)`, trigger `BEFORE UPDATE OF location_id` báo lỗi); `barber_service` (FK `CASCADE` hai phía, PK kép); `created_at`/`updated_at` + trigger cập nhật `updated_at`; khóa chính `gen_random_uuid()`. Down script xóa đúng các đối tượng trên.
- **File chạm:** `migrations/0001_catalog.up.sql`, `migrations/0001_catalog.down.sql`, `src/server/db/schema.ts` (khai báo Drizzle tương ứng), `tests/integration/db/catalog-constraints.test.ts`.
- **Test cần viết (integration, gọi SQL trực tiếp, bỏ qua lớp dịch vụ):**
  - `G-5/FR-001 (2) UNIQUE name_key rejects 'Cơ sở Quận 1' vs 'cơ sở quận 1'` → `23505`; có ca chữ "Đ"/"đ".
  - `FR-004 (4)(5) barber name unique per location, allowed across locations`.
  - `FR-001 CHECK phone/name btrim`, `FR-002 (4)(6) CHECK duration/price` (0, 15, 270, -30, giá 0, -1) → `23514`; biên `FR-002 (3)` 30 và 240 được chấp nhận ở DB.
  - `QĐ-G2-1 version columns default 1 and reject 0`.
  - `D20/FR-007 (2) deleting location with a barber fails 23503 (active and inactive barber)`.
  - `FR-007 (3) deleting service cascades barber_service`; `FR-007 (4) deleting barber cascades barber_service`.
  - `A5/FR-004 (3) trigger blocks UPDATE barber.location_id`.
  - `NFR-006 barber has only id, location_id, display_name, name_key, active, version columns, timestamps` (đối chiếu `information_schema.columns`).
  - `QĐ-G2-2 primary keys default to gen_random_uuid()`.
  - `FR-013→F3 barber has UNIQUE (id, location_id)`.
- **Tiêu chí xong:** DoD-T; up → down → up sạch; docs: không cần (architecture đã liệt kê bảng).
- **Phụ thuộc:** T004 · **Độ lớn/rủi ro:** M / TB (schema khó đổi sau khi có dữ liệu).

#### T006. Migration 0002: lịch làm việc
- **Mục tiêu:** tạo `opening_hours`, `shift_template`, `shift_exception`, `location_closure`, `barber_time_off` với `CHECK`, `EXCLUDE USING gist`, `CASCADE`.
- **Yêu cầu:** FR-008 (D4, D6: PK `(location_id, weekday)`), FR-009, FR-010, FR-011, FR-007 (cascade giờ mở cửa, ngày nghỉ, ca), NFR-007 (a), NFR-002, TM-07.
- **File chạm:** `migrations/0002_schedule.up.sql`, `migrations/0002_schedule.down.sql`, `src/server/db/schema.ts`, `tests/integration/db/schedule-constraints.test.ts`.
- **Test cần viết (integration, SQL trực tiếp):**
  - `NFR-007 (a) two overlapping shift_template INSERTs: second fails 23P01` (09:00-12:00 rồi 11:00-14:00 cùng thợ, cùng thứ); cùng cho `shift_exception`.
  - `FR-010 (3) adjacent shifts 09:00-12:00 and 12:00-15:00 are allowed`.
  - `FR-010 (1) CHECK rejects 17:00-09:00 and 09:15-12:00`; `FR-008 (2)(3) CHECK open<close, %30, close<=1410`.
  - `FR-008 (4) second opening_hours row for same weekday violates PK`.
  - `FR-011 location_closure/barber_time_off reject overlapping ranges 23P01; reject empty/infinite daterange`.
  - `FR-007 (1) deleting location cascades opening_hours and location_closure`; `FR-007 (4) deleting barber cascades shifts, exceptions, time off`.
- **Tiêu chí xong:** DoD-T; up/down sạch; docs: không cần.
- **Phụ thuộc:** T005 · **Độ lớn/rủi ro:** S / thấp.

#### T007. Migration 0003: `service_audit` append-only, role và GRANT
- **Mục tiêu:** nhật ký dịch vụ không sửa/xóa được; tách role `app_migrator` (DDL) và `app_runtime` (DML tối thiểu).
- **Yêu cầu:** FR-003 (4), D12, GA-8, TM-10, TM-24, QĐ-G2-2 (`service_audit.id` là identity, không nhận từ client).
- **Nội dung:** bảng `service_audit` theo plan (không FK tới `service`); trigger chặn `UPDATE`/`DELETE`/`TRUNCATE`; `GRANT SELECT, INSERT, UPDATE, DELETE` trên bảng danh mục cho `app_runtime`, chỉ `SELECT, INSERT` trên `service_audit`; không cấp quyền DDL. Role được tạo bởi globalSetup (local/CI) và bởi chủ dự án ở môi trường thật (ghi trong `migrations/README.md`).
- **File chạm:** `migrations/0003_audit_roles.up.sql`, `.down.sql`, `src/server/db/schema.ts`, `tests/integration/global-setup.ts` (tạo hai role nếu chưa có), `migrations/README.md`, `tests/integration/db/audit-roles.test.ts`.
- **Test cần viết (integration):**
  - `FR-003 (4) app_runtime cannot UPDATE or DELETE service_audit` (lỗi quyền).
  - `FR-003 (4) trigger blocks UPDATE/DELETE/TRUNCATE even for app_migrator`.
  - `FR-003 (2) service_audit rows survive deleting the service` (không có FK).
  - `TM-24 app_runtime cannot CREATE TABLE or DROP TABLE`.
  - `NFR-006 after all F1 migrations: no column named customer_* or containing customer data; phone exists only on location` (quét `information_schema.columns` của mọi bảng F1; bổ sung cho ca cột `barber` ở T005).
- **Tiêu chí xong:** DoD-T; docs: không cần (architecture đã có hai role).
- **Phụ thuộc:** T005 · **Độ lớn/rủi ro:** M / TB (quyền DB sai thì nhật ký sửa được).

### D. Helper dùng chung

#### T008. Tiện ích `src/lib`
- **Mục tiêu:** hàm thuần dùng chung cho validate và hiển thị.
- **Yêu cầu:** NFR-001 (2), NFR-003 (hiển thị luôn `timeZone: 'Asia/Ho_Chi_Minh'`), FR-001 (4)(5), FR-002 (5), GA-1, GA-2, GA-3, GA-4, GA-10 (so sánh tên tiếng Việt), RP-3 (NFC).
- **File chạm:** `src/lib/format.ts` (`formatPrice` → "1.500.000 đ", `formatTime` → "13:30", `formatDate` → "07/12/2026", `formatDateTime` → "01/12/2026 10:15", `formatWeekday` → "Thứ Hai"), `src/lib/time.ts` (`parseHHmm`/`toHHmm`, chỉ chấp nhận mốc 30 phút 00:00..23:30), `src/lib/normalize.ts` (`normalizeName` theo quyết định chủ dự án sau review SQL 2026-11-29: NFC, cắt đầu/cuối theo `\p{White_Space}`, từ chối tên chứa `\p{Cc}` hoặc `\p{Cf}` ở **mọi vị trí** (sau khi cắt; vì vậy tab và xuống dòng ở giữa tên cũng bị từ chối, chặt hơn CHECK ở DB); áp cho tên cơ sở, dịch vụ, thợ; **mọi task chức năng sau (T015, T017, T019 và schema zod) dùng đúng hàm này**, không tự viết chuẩn hóa khác; văn bản tự do dùng `normalizeFreeText` (R6-1, xem đầu nhóm E); `compareVi` dùng `Intl.Collator('vi')`), `src/lib/phone.ts` (`normalizePhone`, `isValidVnPhone`, `formatPhone` theo GA-1), `tests/unit/lib/*.test.ts`.
- **Test cần viết (unit):**
  - `format.test.ts` › `NFR-001 (2) formats 1500000 → "1.500.000 đ", 13:30, 2026-12-07 → "07/12/2026"`; `FR-002 (1)(5) "100.000 đ", "150.000 đ"`; `NFR-003 formatDateTime uses Asia/Ho_Chi_Minh regardless of TZ` (TZ=UTC từ T002); `FR-003 (1) formatDateTime(2026-12-01T03:15:00Z) → "01/12/2026 10:15"`; biên `formatDateTime(2026-12-09T23:30:00Z) → "10/12/2026 06:30"` (qua nửa đêm UTC); `formatPrice(1000) → "1.000 đ"`, `formatPrice(2147483647)` không lỗi; `formatWeekday` đủ 7 ngày "Thứ Hai".."Chủ Nhật".
  - `phone.test.ts` › `FR-001 (4) accepts 0281234567, 0901234567`; `FR-001 (5) rejects 12345, abcdefghij`; `GA-1 normalizes "+84 90 123 4567", "090.123.4567", "84901234567"`; 11 số bắt đầu `02` hợp lệ.
  - `normalize.test.ts` › `GA-2/RP-3 NFD "Cơ sở" equals NFC after normalizeName`; trim; `normalizeName trims NBSP (U+00A0) and U+0085 at start/end`; `normalizeName rejects ZWSP (U+200B) and BOM (U+FEFF) at start/end and in the middle`; `normalizeName rejects newline (LF, CRLF) and tab in the middle`; `normalizeName keeps ordinary spaces in the middle and Vietnamese diacritics`; `GA-10 compareVi sorts "Đức" after "Dũng"`.
  - `time.test.ts` › `GA-3/D4 parseHHmm rejects 08:15, 24:00, 23:45; accepts 00:00, 23:30`.
- **Tiêu chí xong:** DoD-T; docs: không cần (module `src/lib` đã có trong architecture).
- **Phụ thuộc:** T002 · **Độ lớn/rủi ro:** M / thấp.

#### T009. Bảng mã lỗi, ánh xạ lỗi ràng buộc DB, logger
- **Mục tiêu:** một kiểu lỗi ứng dụng với mã/HTTP/thông báo tiếng Việt đúng bảng mã lỗi của plan; ánh xạ lỗi Postgres theo tên ràng buộc; logger có cấu trúc che dữ liệu nhạy cảm.
- **Yêu cầu:** plan "Bảng mã lỗi" (400 `VERSION_REQUIRED`, 401, 403, 404, 409 `VERSION_CONFLICT`/`RULE_VIOLATION`, 422, 503 `BUSY`); ADR-0002 Q3; FR-007 + D8 (`23503` từ bảng khác `barber` → "chỉ có thể ngừng hoạt động", để F3 không phải sửa code xóa; liên quan FR-013 chuyển F3); NFR-001 (thông báo tiếng Việt); TM-14.
- **File chạm:** `src/server/errors.ts` (`AppError`, `ErrorCode`, bảng thông báo), `src/server/db/errors.ts` (`mapDbError(err)` theo SQLSTATE + tên ràng buộc), `src/server/log.ts` (JSON một dòng, che `password`, `cookie`, `authorization`, `phone`, `customer_*`; không log body request), `tests/unit/errors.test.ts`, `tests/unit/log.test.ts`, `tests/integration/db/error-mapping.test.ts`.
- **Test cần viết:**
  - unit `errors.test.ts` › `error table: each code has the HTTP status and Vietnamese message from plan` (đối chiếu từng dòng bảng mã lỗi).
  - unit `log.test.ts` › `TM-14 logger redacts phone, password, cookie and customer_* keys`.
  - integration `error-mapping.test.ts` › `ADR-0002 Q3 23505 on location name_key → RULE_VIOLATION "tên đã tồn tại"`; `23P01 on shift_template → "trùng ca"`; `23P01 on closures → "trùng ngày nghỉ"`; `23503 from barber → "phải xóa thợ trước"`; `D8 23503 from a test-only referencing table → "chỉ có thể ngừng hoạt động"` (bảng `test_ref_location` chỉ tạo trong test, đúng gợi ý ở plan dòng FR-007); `23514 → VALIDATION_ERROR`.
- **Tiêu chí xong:** DoD-T; docs: không cần (module `src/server/db` đã có).
- **Phụ thuộc:** T005, T006 · **Độ lớn/rủi ro:** S / thấp.

#### T010. Móc test, chặn cấu hình nguy hiểm, schema `expectedVersion`
- **Mục tiêu:** `testHooks.run(name)` chỉ hoạt động khi `NODE_ENV=test` và `TEST_HOOKS=1`; `assertSafeRuntimeConfig(env)`; schema zod cho `expectedVersion`.
- **Yêu cầu:** TH-1 (phần unit), TM-06, RP-11, NFR-008; QĐ-G2-1 (VC-4 ở mức schema: 400 `VERSION_REQUIRED`).
- **File chạm:** `src/server/test-hooks/index.ts` (móc: `afterResolveBeforeLock` (VC-8 (4)), `betweenCheckAndWrite` / `betweenDeleteAndInsert` (NFR-007 (c2), (d)), `skipVersionCheck` (c2), `onTxAttempt` đếm lần chạy (VC-11)), `src/server/runtime-config.ts` (`assertSafeRuntimeConfig`), `src/server/catalog/version.ts` (`expectedVersionSchema`: số nguyên kiểu number 1..2.147.483.647), `tests/unit/test-hooks.test.ts`, `tests/unit/runtime-config.test.ts`, `tests/unit/version-schema.test.ts`.
- **Test cần viết (unit):**
  - `runtime-config.test.ts` › bảng TH-1: `production + TEST_HOOKS=1 throws`; `production + AUTH_DEV_STUB=1 throws`; `production + both declared but empty throws`; `production with no flags passes`; `test + TEST_HOOKS=1 passes`; thông báo lỗi không chứa giá trị biến khác.
  - `test-hooks.test.ts` › `TH-1 run is no-op in production even with TEST_HOOKS=1`; `no-op in test without TEST_HOOKS`; `runs registered hook in test with TEST_HOOKS=1`; `async hook is awaited (caller waits until hook resolves)`; `hook receives op name and callTag, and a hook registered for one callTag does not fire for another`; `reset() removes all hooks and counters`; `skipVersionCheck is false unless registered`. (Các tính chất này là nền cho barrier và độ trễ ở quy ước test đồng thời.)
  - `version-schema.test.ts` › `VC-4 rejects missing, null, 0, -1, "abc", "5", 1.5, 2147483648 with VERSION_REQUIRED`; `accepts 1 and 2147483647`.
- **Tiêu chí xong:** DoD-T; docs: không cần (module `src/server/test-hooks` đã có trong architecture).
- **Phụ thuộc:** T002, T009 · **Độ lớn/rủi ro:** S / TB (an toàn production).

#### T011b. Helper test: `race.ts`, `query-spy.ts` (tách từ T011 ở review G3; làm trước T011)
- **Mục tiêu:** công cụ test dùng chung cho mọi test đồng thời (theo "Quy ước test đồng thời") và cho VC-4 "không mở giao dịch ghi". Chỉ code test, không code ứng dụng.
- **Yêu cầu:** NFR-007 (1) (nền cho (b), (c1), (c2), (d)), quy ước test đồng thời mục 1-8, QT-3 (đọc `CONCURRENCY_RUNS`), VC-4 (nền cho `query-spy`), RP-2 (nền cho `rp02-lock-required`).
- **File chạm:** `tests/integration/helpers/race.ts` (bộ chạy song song: hai client riêng `max: 1` + client quan sát, kiểm `pg_backend_pid()` khác nhau; barrier có thời hạn ở móc `afterResolveBeforeLock`; móc độ trễ ≤ 50 ms; `waitForLockWait(observer, timeoutMs)` đọc `pg_stat_activity`; `runs()` đọc `CONCURRENCY_RUNS`, chỉ nhận 5 hoặc 50, không đặt thì 50), `tests/integration/helpers/query-spy.ts` (client postgres.js tạo với tùy chọn `debug` để ghi lại mọi câu lệnh gửi đi; dùng cho VC-4 ở T013b), `tests/integration/helpers/race.test.ts`, `tests/integration/helpers/query-spy.test.ts`.
- **Test cần viết (integration, self-test của helper; dùng SQL mẫu và móc của T010, không cần `tx.ts`):**
  - `race helper self-test: two sides get distinct backend pids`; `barrier releases both sides together`; `fails with "side B never reached barrier" within its timeout when one side throws before the hook`; `waitForLockWait sees a session blocked by an external FOR UPDATE and times out with a clear error when nothing waits`.
  - `QT-3 runs() returns 5 or 50 from CONCURRENCY_RUNS, 50 when unset, and throws on any other value (0, 1, 10, "abc")`.
  - `query-spy self-test: records BEGIN and statements of a sample write; records nothing when no call is made`.
  - unit `tests/unit/test-hooks-reset-guard.test.ts` › `every test file using testHooks resets them in afterEach` (quy ước test đồng thời mục 8); file test cũ của T010 vi phạm thì sửa trong cùng commit.
- **Tiêu chí xong:** DoD-T; docs: không cần (helper test, không phải module ứng dụng).
- **Phụ thuộc:** T004, T010 · **Độ lớn/rủi ro:** S / TB (helper sai thì mọi test đồng thời mất giá trị; self-test là chốt chặn).

#### T011. Giao dịch có khóa, thử lại, khóa hàng mang version, "hôm nay"
- **Mục tiêu:** helper duy nhất cho mọi giao dịch ghi theo ADR-0002 Q2, Q5.
- **Yêu cầu:** NFR-007 (b), ADR-0002 Q2 (thứ tự khóa `location` → `service` tăng dần theo id → hàng con; `SET LOCAL lock_timeout` lấy từ `DB_LOCK_TIMEOUT_MS`, mặc định 3000 ms; `statement_timeout = 5s`; thử lại tối đa 2 lần khi `55P03`/`40P01`/`40001`, rồi 503 `BUSY`), QĐ-G2-1 (bước 5, 6, 9 của giao thức; khóa ra 0 hàng → 404), VC-11 (mức helper), NFR-003 (`todayVN(tx, now?)` = `(now AT TIME ZONE 'Asia/Ho_Chi_Minh')::date`, `now` chỉ truyền từ test qua `ctx`, không bao giờ từ input người dùng), RP-2, TM-07.
- **File chạm:** `src/server/db/tx.ts` (`runWriteTx`, `withLocationLock(ctx, locationId, fn)`, `withServiceLock`, `lockServicesShared(ids)`), `src/server/db/version.ts` (`lockVersionRow(tx, table, id, column, expected)` → 404 / 409, có điểm gọi `skipVersionCheck`; `bumpVersion` với `WHERE id AND col = expected`, 0 hàng → 409), `src/server/db/today.ts`, `tests/integration/db/tx.test.ts`, `tests/unit/db/retry.test.ts`. Helper test `race.ts`, `query-spy.ts` đã có từ T011b. Điều kiện để test được: lớp dịch vụ nhận client DB qua `ctx` (hoặc nhà máy client thay được trong test), không dùng một client đơn lẻ cố định trong module.
- **Test cần viết (integration):**
  - `NFR-007 (b) deterministic serialization: T1 holds location lock, T2 blocks, T1 commits, T2 sees committed data` (hai kết nối, một thao tác mẫu ghi vào bảng thật). "T2 bị chặn" phải được **quan sát** bằng `waitForLockWait` (T2 có `wait_event_type = 'Lock'`) trước khi T1 commit, không suy ra từ thời gian chờ.
  - `VC-11 (helper) with DB_LOCK_TIMEOUT_MS=200 and an external FOR UPDATE: onTxAttempt counts 3, result BUSY, nothing written`. `lock_timeout` truyền qua `ctx` cho lời gọi này (xem "Cô lập dữ liệu test").
  - unit `retry.test.ts` › `ADR-0002 Q2 55P03, 40P01, 40001 are retryable; 23505, 23P01, 23503, 23514 and app errors are not retried (onTxAttempt = 1)`; `BUSY message is "Hệ thống đang bận, vui lòng thử lại"`.
  - `ADR-0002 Q2 a real 40P01 deadlock (two connections locking two rows in opposite order, test-only SQL inside runWriteTx) is retried and the retry succeeds`.
  - `QĐ-G2-1 lock on missing location returns NOT_FOUND`; `lockVersionRow: 0 rows → NOT_FOUND; stale or greater version → VERSION_CONFLICT; nothing written`.
  - `ADR-0002 Q2 lockServicesShared locks in ascending id order` (kiểm qua `pg_locks` hoặc thứ tự gọi).
  - `NFR-003 (2) todayVN at 2026-12-09T23:30Z is 2026-12-10`.
- **Tiêu chí xong:** DoD-T; docs: không cần (helper đã mô tả trong architecture); nếu tên hàm khác plan thì cập nhật architecture.
- **Phụ thuộc:** T004, T009, T010, T011b · **Độ lớn/rủi ro:** M / cao (mọi đường ghi dựa vào đây).

#### T012. Xác thực giả và kiểm quyền
- **Mục tiêu:** giao diện `Actor` với F2; bản giả `getActor()`; `authorize()` theo ma trận D1, mặc định từ chối; trình tự tìm thực thể → 404 → kiểm quyền → 403.
- **Yêu cầu:** FR-016 (1)-(4) (mức unit), D1, G-1, G-11, GA-11, QĐ-G2-2, TM-03, TM-04, TM-05 (không kiểm quyền ở middleware), TM-06, NFR-008.
- **File chạm:** `src/server/auth/actor.ts` (`Role`, `Actor`, `getActor()`: bản giả chỉ bật khi `NODE_ENV ∈ {development, test}` (allowlist, xem ghi chú bên dưới) và `AUTH_DEV_STUB=1`, đọc cookie `dev_actor` (GT-6); không có → `null`), `src/server/auth/authorize.ts` (bảng `action → quy tắc` cho mọi thao tác ghi và đọc của ma trận D1; action lạ → 403), `src/server/auth/resolve.ts` (`resolveTarget(ctx, kind, id)` lấy `location_id` từ DB, 404 trước khi gọi `authorize`; chỉ dùng nội bộ module, lớp dịch vụ gọi `resolveAndAuthorize`, R2-G2), `tests/unit/auth/authorize.test.ts`, `tests/unit/auth/actor.test.ts`, `tests/unit/auth/resolve.test.ts`.
- **Test cần viết (unit):**
  - `authorize.test.ts` › bảng mọi ô ma trận D1 × {owner, manager cơ sở mình, manager cơ sở khác, chưa đăng nhập}: `FR-016 (2) manager cannot create/update/deactivate/delete location or service`; `FR-016 (1) manager of B1 forbidden on B2 for barber/assignment/hours/shift/closure`; `FR-016 (3) null actor → UNAUTHENTICATED`; `FR-016 (4) owner allowed on B1 and B2`; `FR-003 (3) only owner reads service audit`; `G-11 manager may list all services`; `TM-04 unknown action denied`; `manager with null locationId denied`.
  - `actor.test.ts` › `TM-06 stub disabled when NODE_ENV=production even with AUTH_DEV_STUB=1`; `stub disabled without flag`; `stub returns actor from dev_actor cookie`; `TM-06 allowlist: stub enabled only when NODE_ENV is exactly "development" or "test"; disabled for "prod", "Production", "staging", "" and unset even with AUTH_DEV_STUB=1`.
- **Ghi chú review T010 của chủ dự án (2026-11-29), bắt buộc ở task này:**
  - Bản giả `getActor()` dùng **allowlist** `NODE_ENV ∈ {development, test}` (so khớp chính xác, phân biệt hoa thường), không dùng denylist kiểu `!== 'production'`. Mọi giá trị khác (`prod`, `Production`, không đặt...) coi là không an toàn.
  - Nếu `NODE_ENV` không thuộc allowlist mà có **khai báo** `AUTH_DEV_STUB` (kể cả giá trị rỗng) thì `assertSafeRuntimeConfig` ném lỗi khi khởi động. Sửa `assertSafeRuntimeConfig` (T010) theo cùng hướng allowlist cho cả `AUTH_DEV_STUB` và `TEST_HOOKS`, làm thành **một commit riêng trước commit T012**, kèm test bảng: `prod`, `Production`, `staging`, rỗng, không đặt × {cờ không khai báo, khai báo rỗng, khai báo `1`}; `development`/`test` × cờ `1` → qua. Thông báo lỗi chỉ nêu tên cờ và giá trị `NODE_ENV` được phép, không in giá trị biến khác.
  - `resolve.test.ts` › `QĐ-G2-2 missing id → NOT_FOUND without calling authorize`; `existing id of other location → FORBIDDEN`.
- **Tiêu chí xong:** DoD-T; docs: không cần (module `src/server/auth` đã có); nếu thêm thuật ngữ "Actor" chưa có trong glossary thì thêm.
- **Phụ thuộc:** T009, T010 · **Độ lớn/rủi ro:** M / cao (TM-03).

#### T013. Danh mục hàm ghi, kiểu dòng `cases.ts`, bất biến, `rp02-lock-required`
- **Mục tiêu:** mọi hàm ghi khai báo qua `defineWriteOp({ name, action, versionUnit, kind })`; barrel `src/server/catalog/index.ts`; kiểu dòng của bảng tham số `cases.ts`; truy vấn kiểm bất biến dùng sau test đồng thời; test liên tục RP-2 `rp02-lock-required`. Các file test tham số hóa VC-3/VC-4/VC-13/FR-016/VC-14 tách sang T013b (review G3).
- **Yêu cầu:** NFR-007 (1) / RP-2 (`rp02-lock-required`), VC-14 (nền: `defineWriteOp`, `READ_OPS`, `CREATE_OPS`), QĐ-G2-1 (`versionUnit`), TM-30.
- **File chạm:** `src/server/catalog/define-op.ts`, `src/server/catalog/index.ts` (chưa có hàm; có `READ_OPS` allowlist rỗng và `CREATE_OPS = ['createLocation','createService','createBarber']`), `tests/integration/write-ops/cases.ts` (kiểu dòng: `setup(db)`, `call(actor, input)`, `validInput`, `noOpInput?`, `lockTarget?(db)`, `snapshot(db)` gồm version, hàng con, số mục nhật ký, `updated_at`), `tests/integration/write-ops/rp02-lock-required.test.ts`, `tests/integration/helpers/invariants.ts` (không ca nào ngoài giờ mở cửa; không thợ thuộc cơ sở đã xóa; không gán dịch vụ đang ngừng được tạo sau khi ngừng; ngoại lệ luôn có ≥1 ca), `tests/unit/catalog/define-op.test.ts`, `tests/integration/helpers/invariants.test.ts`.
- **Test cần viết (ở task này bảng còn rỗng nên dùng một hàm giả trong test để chứng minh khung chạy đúng):**
  - unit `define-op.test.ts` › `defineWriteOp records name, action, versionUnit, kind and rejects duplicate names`: ở test và production **mọi** tên trùng đều ném, kể cả metadata giống hệt; chỉ registry ứng dụng khi `NODE_ENV === 'development'` (tùy chọn `allowIdenticalRedefinition`, cho HMR của `next dev`) mới nhận định nghĩa lại cùng metadata; metadata khác luôn ném. `fn.writeOp` gắn bằng `Object.defineProperty` (`writable: false`, `configurable: false`), gán đè hay định nghĩa lại đều không đổi được (R2-4).
  - integration `invariants.test.ts` › mỗi truy vấn bất biến: dữ liệu sạch → rỗng; dữ liệu vi phạm chèn bằng SQL (tắt ràng buộc liên quan nếu cần, chỉ trong test) → báo đúng hàng vi phạm.
  - `rp02-lock-required.test.ts` › với mỗi dòng có `lockTarget` (hàng `location` của cơ sở đích, hoặc hàng `service` với hàm dịch vụ): client ngoài giữ `SELECT ... FOR NO KEY UPDATE` trên hàng đó (quyết định chủ dự án 2026-11-29: `FOR UPDATE` của client giữ khóa cũng chặn khóa `FOR KEY SHARE` của kiểm khóa ngoại, nên hàm quên khóa mà chèn hàng con tham chiếu hàng đích vẫn bị chặn và test xanh sai; `FOR NO KEY UPDATE` vẫn xung đột với mọi khóa helper lấy); gọi hàm với input hợp lệ; `waitForLockWait` thấy lời gọi đang chờ khóa, và câu đang chờ phải là **chính câu khóa của `withLocationLock`/`withServiceLock`/`lockServicesShared`**: so nguyên văn với hằng `LOCATION_LOCK_SQL`/`SERVICE_LOCK_SQL`/`SERVICES_SHARED_LOCK_SQL` mà `tx.ts` xuất và dùng khi chạy, không chép SQL vào test (sửa sau review đợt 6, R6-4, chủ dự án duyệt). Lý do: câu ghi (`UPDATE`/`INSERT`/`DELETE`) của hàm quên khóa vẫn bị chặn ở câu ghi, và `lockVersionRow` cũng khóa `FOR UPDATE` chính hàng `location` với các hàm có đơn vị `location.version`, nên tiêu chí cũ "câu khóa `SELECT ... FOR UPDATE | FOR NO KEY UPDATE | FOR SHARE` bất kỳ" xanh sai khi quên `withLocationLock`; nhả khóa thì lời gọi thành công. Đỏ nếu lời gọi hoàn tất mà không chờ (RP-2: đường ghi quên `withLocationLock`/`withServiceLock`); lời gọi kết thúc sớm vì lỗi khác thì báo "failed early: <mã>" kèm lỗi gốc, không báo nhầm thiếu khóa. Danh sách miễn cố định `LOCK_EXEMPT_OPS = ['createLocation', 'createService']` (quyết định chủ dự án 2026-11-29): `createLocation` và `createService` không có hàng để khóa (tên duy nhất do `UNIQUE` trong DB); `createBarber` **vẫn phải có `lockTarget`** (hàng `location` của cơ sở đích). Danh sách đặt trong `cases.ts` để `vc14-registry` ở T013b đối chiếu. Ca đối chứng với hàm giả: bản có khóa thì xanh, bản quên khóa thì test phát hiện. Test này chạy liên tục cho mọi hàm, bổ sung cho bằng chứng thủ công một lần ở T034.
- **Tiêu chí xong:** DoD-T; docs: thêm thuật ngữ "danh mục hàm ghi (`defineWriteOp`)" vào `docs/glossary.md` nếu chưa có.
- **Phụ thuộc:** T011, T012 · **Độ lớn/rủi ro:** M / TB (thiết kế bảng ảnh hưởng mọi task chức năng).

#### T013b. Các file test tham số hóa VC-3, VC-4, VC-13, FR-016, VC-14 (tách từ T013 ở review G3)
- **Mục tiêu:** khung test chạy theo bảng `cases.ts`/`read-cases.ts` để mỗi hàm mới ở nhóm E/F tự được kiểm VC-3, VC-4, VC-13, FR-016, VC-14 khi thêm dòng.
- **Yêu cầu:** VC-3, VC-4, VC-13 (b), VC-14 (khung), FR-016 (1)-(4) (mức integration), NFR-002, QĐ-G2-1, QĐ-G2-2, RP-10, TM-03.
- **File chạm:** `tests/integration/write-ops/read-cases.ts`, `tests/integration/write-ops/vc03-stale-version.test.ts`, `vc04-version-required.test.ts`, `vc13-no-op.test.ts`, `fr016-permissions.test.ts`, `vc14-registry.test.ts`.
- **Test cần viết (integration, chạy theo bảng; bảng còn rỗng nên dùng hàm giả như T013):**
  - `vc03-stale-version.test.ts` › với mỗi dòng có `versionUnit`, DB `version = 5`: gửi 1, 6, 2147483647 → 409, snapshot không đổi.
  - `vc04-version-required.test.ts` › với mỗi dòng có `versionUnit`: 8 giá trị sai của VC-4 → 400 `VERSION_REQUIRED`, snapshot không đổi (version, hàng con, số mục nhật ký, `updated_at`). "Không mở giao dịch ghi" kiểm bằng **hai lớp**: (1) `query-spy` (T011b) ghi **0 câu lệnh** trên client của lời gọi (không `BEGIN`, không `SELECT ... FOR UPDATE`, không truy vấn tìm thực thể), vì bước 2 phải chạy trước bước 3; (2) `onTxAttempt` = 0. **Ca đối chứng bắt buộc** trong cùng file: cùng hàm với `validInput` thì `query-spy` thấy ≥ 1 `BEGIN` và `onTxAttempt` ≥ 1 (chứng minh bộ đếm không rỗng vô điều kiện). Lý do: `onTxAttempt` chỉ đếm khi đường đi qua `runWriteTx`, nên một hàm lỡ mở giao dịch bằng cách khác hoặc truy vấn DB trước khi validate vẫn cho 0; `query-spy` thì bắt được. Không dùng `pg_stat_database.xact_*` hay bộ đếm xid (`pg_current_snapshot`): số liệu thống kê được đẩy trễ và xid là chung cả cụm, các file test chạy song song ở DB khác sẽ làm test chập chờn. Khi F2 thay `getActor` bằng bản đọc session từ DB, đổi điều kiện (1) thành "không có `BEGIN` và không câu lệnh nào chạm bảng danh mục".
  - `vc13-no-op.test.ts` › với mỗi dòng có `noOpInput`: `ok`, `newVersion` = hiện tại, snapshot không đổi (version, nhật ký, `updated_at`); cùng input với version cũ → 409 (VC-13 (d) tổng quát).
  - `fr016-permissions.test.ts` › với mỗi dòng của `cases.ts` **và** `read-cases.ts` × {owner, manager mình, manager khác, null}: kết quả khớp `authorize` và ma trận D1 (kỳ vọng lấy từ một bảng D1 viết tay trong test, không gọi lại `authorize` để tránh test tự xác nhận chính nó); null → 401 `UNAUTHENTICATED` (FR-016 (3)); khi bị từ chối thì dữ liệu cơ sở khác không đổi (FR-016 (1), NFR-002); id không tồn tại → 404 trước 403 (QĐ-G2-2), kể cả với manager cơ sở khác; chỉ miễn kiểm này cho hàm tạo không có đích (`TARGETLESS_CREATE_OPS` = `createLocation`, `createService`), `createBarber` và mọi hàm khác bắt buộc có `missingInput` (R2-2).
  - `vc14-registry.test.ts` › đỏ nếu: hàm xuất ra không thuộc `READ_OPS` và không khai báo qua `defineWriteOp`; hàm có `versionUnit` không có dòng trong `cases.ts`; hàm sửa không có `noOpInput`; hàm `versionUnit = null` không thuộc `CREATE_OPS`; hàm đọc không có dòng trong `read-cases.ts`; hàm ghi đã xuất ra (kể cả hàm `create`, ví dụ `createBarber`) không thuộc `LOCK_EXEMPT_OPS` (`createLocation`, `createService`; T013) mà không có dòng trong `cases.ts` hoặc dòng không có `lockTarget` (R2-3).
- **Tiêu chí xong:** DoD-T; docs: không cần (thuật ngữ đã thêm ở T013).
- **Phụ thuộc:** T013 · **Độ lớn/rủi ro:** M / TB (năm file test là chốt chặn cho mọi hàm ghi của nhóm E/F).

#### T014. Khung Next.js và chặn khởi động ở production (smoke TH-1)
- **Mục tiêu:** app Next.js tối thiểu chạy được; `instrumentation.ts` gọi `assertSafeRuntimeConfig` trước khi nhận yêu cầu; smoke test bản build production.
- **Ghi chú chủ dự án (2026-11-29, sửa sau review đợt 2, R2-1):** `next start` **giữ `NODE_ENV` có sẵn** (chỉ đặt `production` khi biến chưa có), nên không thể dựa vào `NODE_ENV` lúc chạy để biết đang chạy bản build. Vì vậy chặn **theo chế độ build**: `next build` thay biểu thức nguyên văn `process.env.NODE_ENV` bằng hằng `'production'`, và `isProductionBuild()` (`src/server/build-mode.ts`) đọc đúng biểu thức đó. Bản build production mà khai báo `AUTH_DEV_STUB` hoặc `TEST_HOOKS` (kể cả rỗng) thì `register()` thoát mã khác 0 **bất kể `NODE_ENV` lúc chạy**; ở lớp chạy, `devStubEnabled` và `testHooksEnabled` luôn `false` trong bản build production. Giới hạn: Vitest, `next dev` và node thường không thay biểu thức nên chỉ allowlist quyết định như trước; không bật `experimental.allowDevelopmentBuild`. Playwright/e2e chạy trên `next dev` (`NODE_ENV=development`, `AUTH_DEV_STUB=1`). **Không nới allowlist** `NODE_ENV ∈ {development, test}` để e2e chạy được trên bản build.
- **Yêu cầu:** TH-1 (phần smoke), TM-06, RP-7, RP-11, NFR-008, NFR-001 (`<html lang="vi">`), NFR-004 (không cache dữ liệu danh mục: mặc định `dynamic = 'force-dynamic'` cho route quản trị).
- **File chạm:** `next.config.ts`, `src/instrumentation.ts`, `src/app/layout.tsx`, `src/app/(public)/page.tsx` (trang chủ giữ chỗ, không hiện dữ liệu danh mục, GT-7), `src/app/(admin)/admin/layout.tsx` (giữ chỗ), `package.json` (script `dev`, `build`, `start`, `test:smoke`), `src/server/build-mode.ts` (R2-1), `tests/smoke/th1-prod-start.mjs`, `tests/unit/instrumentation.test.ts`, `tests/unit/build-mode.test.ts` (R2-1).
- **Test cần viết:**
  - **Ghi chú review T010 của chủ dự án (2026-11-29, sửa sau review đợt 2, R2-5):** `register()` trong `src/instrumentation.ts` gọi `assertSafeRuntimeConfig` ở mọi nhánh trừ `process.env.NEXT_RUNTIME === 'edge'` (tức nhánh nodejs, và cả khi `NEXT_RUNTIME` không đặt, rỗng hay giá trị lạ như `'Nodejs'`: kiểm, không bỏ qua), trước khi server nhận request (nhánh `edge` không đọc được cấu hình process đầy đủ; ghi rõ cách xử lý nhánh này trong báo cáo task).
  - unit `instrumentation.test.ts` › `TH-1 register() exits non-zero when NODE_ENV=production and TEST_HOOKS declared` (giả lập `process.exit`); `register() passes with NODE_ENV=production and no flags`; `R2-5 register() skips the check only when NEXT_RUNTIME is exactly "edge" (fail closed)` (`undefined`, `''`, `'Nodejs'`, `'nodejs'` đều kiểm).
  - smoke (process thật) › `TH-1 production build with NODE_ENV=production and TEST_HOOKS declared but empty exits with non-zero code and never answers a request` (khởi động bản build bằng `next start` với `NODE_ENV=production`, `TEST_HOOKS=` rỗng; kỳ vọng process thoát mã 1 và không request nào được trả lời. Chủ dự án chấp nhận cổng mở khoảng 150 ms trước `register()`, nên tiêu chí không phải "cổng không mở").
  - unit `tests/unit/tooling.test.ts` (bổ sung) › `P5 package.json defines test:smoke` (bước CI ở T003 dùng `--if-present`; nếu script bị đổi tên/xóa thì CI lặng lẽ bỏ qua smoke, test này chặn việc đó); `QT-3 .github/workflows/ci.yml runs "bash scripts/check.sh --full"` (chỉ đọc file, để CI không lặng lẽ chạy 5 lần).
  - smoke `th1-prod-start.mjs` (chạy bằng `npm run test:smoke`: `next build` rồi `next start`) › với `NODE_ENV=production`: `TEST_HOOKS=1`, `AUTH_DEV_STUB=1` cũng thoát; **R2-1:** `NODE_ENV=development` × `AUTH_DEV_STUB=1` và `NODE_ENV=test` × `TEST_HOOKS=1` cũng thoát mã 1, không request nào được trả lời; **ca đối chứng:** `next start` không cờ thì chạy và trả lời request. Mọi lần `next start` phục vụ một bản sao của build trong thư mục tạm không có file `.env*` (`.next` bỏ `cache`, `package.json`, `next.config.ts`, liên kết `node_modules`), nên kết quả không phụ thuộc `.env` local; không đọc/sửa `.env` của repo. Chạy ở CI (bước có từ T003) và chạy tay ở local trước G4; không đưa vào `check.sh` vì cần build (GT-5).
  - **Bổ sung sau review đợt 4 (chủ dự án, 2026-11-29, R4-G3):** `register()` gọi thêm `readDbConfig()` (không kết nối DB): bản build thiếu `DATABASE_URL` thoát mã 1 lúc khởi động, log `startup.invalid_db_config` chỉ nêu tên biến. Ca đối chứng và các ca cờ của smoke truyền một `DATABASE_URL` giả hợp lệ cú pháp (cổng 1, không kết nối, không phải secret); thêm ca smoke `R4-G3 production build without DATABASE_URL exits with non-zero code and never answers a request`.
- **Tiêu chí xong:** DoD-T; `npm run build` thành công; `npm run test:smoke` xanh local; docs: không cần (luồng đã có trong plan/architecture).
- **Phụ thuộc:** T003, T010 · **Độ lớn/rủi ro:** S / TB.

### E. Chức năng danh mục và lịch làm việc
Mỗi task trong nhóm này: hàm ở `src/server/catalog/<area>.ts`, khai báo qua `defineWriteOp`, xuất qua `index.ts`, theo đúng giao thức 10 bước của plan; **thêm dòng vào `cases.ts`/`read-cases.ts`** để VC-3, VC-4, VC-13 (b), FR-016 và VC-14 tự chạy cho hàm mới. Mỗi ràng buộc có ít nhất một ca gọi thẳng lớp dịch vụ với dữ liệu vi phạm và kiểm DB không đổi (NFR-002). Input parse bằng zod `.strict()` (khóa lạ bị từ chối).

**Văn bản tự do và độ dài thô (sau review đợt 6, chủ dự án 2026-11-29, áp cho mọi task nhóm E):**
- R6-1: mọi trường văn bản tự do (địa chỉ, `description` của dịch vụ, lý do ngày nghỉ) chuẩn hóa bằng `normalizeFreeText` (`src/lib/normalize.ts`): NFC, cắt `\p{White_Space}` hai đầu, từ chối `\p{Cc}`, `\p{Cf}`, `\p{Cs}`, `\p{Zl}`, `\p{Zp}` ở mọi vị trí còn lại, rỗng → `null`. Chỉ `description` (T017) dùng `allowNewlines`: CRLF → LF trước khi kiểm, LF được giữ, CR đứng riêng bị từ chối. Tên, địa chỉ, SĐT, lý do không được có xuống dòng. Tên vẫn dùng `nameSchema`/`normalizeName` (chặn thêm `\p{Co}`).
- R6-2: mỗi trường chuỗi có giới hạn thô `.max(N)` (đơn vị UTF-16, trước chuẩn hóa/transform) lấy từ `RAW_MAX_LENGTH` (`src/lib/normalize.ts`) = 4 × giới hạn GA-2, tối thiểu 64: tên cơ sở/dịch vụ 400, tên thợ 200, địa chỉ 800, mô tả 2000, lý do 800, SĐT 64, mọi id 64. Vượt → 422 với câu tiếng Việt nêu trường (C3). Giới hạn GA-2 vẫn kiểm sau chuẩn hóa. Trường mới không có con số GA-2 thì dừng và hỏi, không tự đặt.
- R7-3 (sau review đợt 7, chủ dự án 2026-11-29): **mọi trường tùy chọn của hàm sửa bắt buộc có khóa** trong input (giá trị rỗng/`null` được, nghĩa là "không có"); thiếu khóa → 422 với câu nêu trường. Lý do: hàm sửa ghi đủ mọi trường, thiếu khóa sẽ xóa âm thầm giá trị đang có. Hàm tạo vẫn cho thiếu khóa. Hiện áp cho `updateService.description` (T017); `updateLocation` không có trường tùy chọn.

**Hoãn từ review đợt 2 (R2-G6), làm khi nhóm E có hàm thật (bắt đầu từ T015):** `vc04-version-required` thêm kiểm hàm không gọi `getDbClient()` bỏ qua `ctx.db` (hàm lỡ dùng client mặc định thì `query-spy` trên `ctx.db` không thấy câu lệnh nào và lớp kiểm (1) xanh sai). Kèm ca đối chứng: hàm giả tra DB qua `getDbClient()` trước khi validate thì bị báo.

#### T015. Cơ sở: tạo, sửa, đọc quản trị
- **Mục tiêu:** `createLocation`, `updateLocation`, `listLocations` (owner: mọi cơ sở; manager: cơ sở mình), `getLocation` (trả `version`, `schedule_version`).
- **Yêu cầu:** FR-001 (1)-(7), FR-016 (2), NFR-002, NFR-004, G-5, GA-1, GA-2, GA-10, RP-3, QĐ-G2-1, VC-3, VC-4, VC-13 (b).
- **File chạm:** `src/server/catalog/locations.ts`, `src/server/catalog/schemas/location.ts`, `src/server/catalog/index.ts`, `tests/integration/write-ops/cases.ts`, `tests/integration/write-ops/read-cases.ts`, `tests/integration/catalog/locations.test.ts`.
- **Test cần viết (integration):** `FR-001 (1) creates active location listed for owner`; `FR-001 (2) rejects " cơ sở quận 1 " when "Cơ sở Quận 1" exists, count unchanged` (kèm biến thể NFD và "Đ"/"đ"); `FR-001 (3) missing name/address/phone → VALIDATION_ERROR naming the field`; `FR-001 (4)(5) phone accepted/rejected`; `FR-001 (6) phone change visible on next read (NFR-004)`; `FR-001 (7) rename to existing name rejected, old name kept`; `FR-016 (2) manager cannot create/update location`; `manager lists only own location`; `GA-2 name of 100 chars accepted, 101 rejected` (biên); `FR-001 (3) whitespace-only name/address → VALIDATION_ERROR` (biên); `zod strict: unknown key (vd. "active") rejected, DB unchanged` (NFR-002); dòng `cases.ts` cho `createLocation` (không version) và `updateLocation` (`location.version`, `noOpInput` có khoảng trắng và NFD).
- **Tiêu chí xong:** DoD-T; docs: không cần.
- **Phụ thuộc:** T008, T013b · **Độ lớn/rủi ro:** M / thấp.

#### T016. Cơ sở: ngừng, kích hoạt lại, xóa
- **Mục tiêu:** `setLocationActive`, `deleteLocation`.
- **Yêu cầu:** FR-006 (1)(2) (phần quản trị và giữ dữ liệu; phần khách ở T031), FR-007 (1)(2), D8, D20, FR-016 (2), VC-6 (xóa cơ sở với version cũ), VC-3, VC-4, VC-13 (b), NFR-002.
- **File chạm:** `src/server/catalog/locations.ts`, `src/server/catalog/index.ts`, `tests/integration/write-ops/cases.ts`, `tests/integration/catalog/locations-lifecycle.test.ts`.
- **Test cần viết (integration):** `FR-006 (1) deactivated location still listed for admin with inactive flag`; `FR-006 (2) reactivation keeps barbers, opening hours, shifts unchanged` (dữ liệu con chèn bằng SQL); `FR-007 (1) delete removes location, its opening hours and closures, and it is absent from listLocations`; `FR-007 (2) delete with active or inactive barber → RULE_VIOLATION "phải xóa thợ trước", unchanged`; `VC-6 delete with stale location.version → 409, location still exists`; `D8 delete blocked by test-only reference table → "chỉ có thể ngừng hoạt động"`; `VC-13 setLocationActive to current state is a no-op`.
- **Hàm xóa:** gọi `mapDbError(err, { operation: 'delete' })`; test cả nhánh xóa (23503 → 'phải xóa thợ trước' / 'chỉ có thể ngừng hoạt động') và nhánh không xóa (23503 → NOT_FOUND) của hàm này; không phân nhánh theo nội dung thông báo lỗi (quyết định chủ dự án 2026-11-29).
- **Tiêu chí xong:** DoD-T; docs: không cần.
- **Phụ thuộc:** T015 · **Độ lớn/rủi ro:** M / thấp.

#### T017. Dịch vụ: tạo, sửa, nhật ký, danh sách toàn chuỗi
- **Mục tiêu:** `createService`, `updateService` (khóa `service FOR UPDATE`, ghi `service_audit` trong cùng giao dịch, chỉ trường thực sự đổi), `listServices` (owner và manager, G-11).
- **Yêu cầu:** FR-002 (1)-(6), FR-002 (7) (phần quản trị; phần khách ở T031), FR-003 (1), D3, D12, D14, GA-4, G-11, FR-016 (2), VC-2, VC-12 (`updateService`), VC-13 (a)(c)(d), VC-3, VC-4, NFR-002, TM-10 (người thao tác lấy từ `actor`, không từ input).
- **File chạm:** `src/server/catalog/services.ts`, `src/server/catalog/schemas/service.ts`, `src/server/catalog/audit.ts`, `src/server/catalog/index.ts`, `src/server/catalog/read.ts` (`runRead` dùng chung, chuyển từ `locations.ts`), `src/lib/service-audit.ts` (khóa nhật ký → nhãn, dùng chung server và UI), `tests/integration/write-ops/cases.ts`, `read-cases.ts`, `tests/unit/schemas/service.test.ts`, `tests/unit/lib/service-audit.test.ts`, `tests/integration/catalog/services.test.ts`, `tests/integration/catalog/services-limit.test.ts` (DB riêng cho 501 dịch vụ). (Đồng bộ sau review đợt 8, R8-G4.)
- **Test cần viết:**
  - unit `service.test.ts` › `FR-002 (3) accepts 30 and 240`; `FR-002 (4) rejects 0, 15, 45, 270, -30, 60.5, empty with duration message`; `FR-002 (6) rejects price 0, -1, 100000.5, "abc", "từ 200000", empty`; `GA-4 rejects 2147483648`.
  - integration `services.test.ts` › `FR-002 (1) create "Cắt tóc nam" 30 phút 100000`; `FR-002 (2) duplicate "cắt tóc nam" rejected`; `FR-002 (7) price change visible on next read`; `FR-003 (1) price change writes exactly one entry: actor, time, field price_vnd (shown "Giá"), 100000 → 120000` (khóa `price_vnd`, nhãn "Giá" khi hiển thị); `FR-003 create writes a 'create' entry`; `VC-2 second stale update → 409, price 120000, exactly one new audit entry`; `VC-12 two updates chained by newVersion → version +2, two audit entries`; `VC-13 (a) same values with spaces/NFD name and empty description vs NULL → no-op, no audit`; `VC-13 (c) case-only rename is a change with audit`; `VC-13 (d) no-op with stale version → 409`; `G-11 manager can list all services`; `FR-016 (2) manager cannot create/update service or change price`
  - Bổ sung sau review đợt 7, 8: unit `service-audit.test.ts` › `FR-003 keys are the service column names, labels as the log shows them`; `an unknown key is shown as is, inherited object keys are not labels`. Unit `service.test.ts` › `R7-3 (a) updateService: the description key is required; null, "" and blank → null`. Integration `services.test.ts` › `R7-2 the service_audit INSERT fails → INTERNAL_ERROR; price, version, log and updated_at unchanged` (R8-3: đọc `updated_at` trước/sau, có đối chứng); `R7-3 (a) an edit without the description key → 422 naming the field; nothing written`; `R7-3 (a) description "X" then an edit with description null → NULL, the log records the change`; `R7-G6 create without a description (missing, null, "") → the "create" entry has no description field`. Integration `services-limit.test.ts` › `R7-G3 501 services → 500 returned without an error, the first 500 by name, Vietnamese order`; `R8-G3 501 services → exactly one warning with the limit 500, no service name`; `R8-G3 500 services → 500 returned, no warning` (đọc 501 dòng, chỉ cảnh báo khi có dòng thứ 501, sau review đợt 9).
- **Tiêu chí xong:** DoD-T; docs: không cần.
- **Phụ thuộc:** T007, T013b · **Độ lớn/rủi ro:** M / TB.

#### T018. Dịch vụ: ngừng, kích hoạt lại, xóa, xem nhật ký
- **Mục tiêu:** `setServiceActive`, `deleteService` (ghi nhật ký `deactivate`/`reactivate`/`delete`), `listServiceAudit` (chỉ owner).
- **Yêu cầu:** FR-003 (2)(3)(4), FR-006 (3)(4) (phần dữ liệu; phần đủ điều kiện ở T030, phần khách ở T031), FR-007 (3), VC-6 (ngừng dịch vụ với version cũ), VC-3, VC-4, VC-13 (b), NFR-002.
- **File chạm:** `src/server/catalog/services.ts`, `src/server/catalog/schemas/service.ts` (schema `setServiceActive`, `deleteService`, `listServiceAudit`; thêm khi làm T018), `src/server/catalog/audit.ts`, `src/server/catalog/index.ts`, `cases.ts`, `read-cases.ts`, `tests/integration/catalog/services-lifecycle.test.ts`.
- **Test cần viết (integration):** `FR-003 (2) after delete, old entries remain and a delete entry is added`; `FR-003 (3) manager → FORBIDDEN and null actor (khách) → UNAUTHENTICATED on listServiceAudit; no public function exposes audit`; `FR-003 (4) catalog exports no function that updates or deletes audit entries` (đối chiếu danh mục hàm); `FR-007 (3) delete removes service and its assignments, and it is absent from listServices` (gán bằng SQL); `FR-006 (4) reactivation keeps assignments`; `VC-6 U1 renames S (1→2), U2 deactivates with 1 → 409, S still active`; `VC-13 setServiceActive to current state → no audit`.
- **Hàm xóa:** gọi `mapDbError(err, { operation: 'delete' })`; test cả nhánh xóa (23503 → 'phải xóa thợ trước' / 'chỉ có thể ngừng hoạt động') và nhánh không xóa (23503 → NOT_FOUND) của hàm này; không phân nhánh theo nội dung thông báo lỗi (quyết định chủ dự án 2026-11-29).
- **Tiêu chí xong:** DoD-T; docs: không cần.
- **Phụ thuộc:** T017 · **Độ lớn/rủi ro:** M / thấp.

#### T019. Thợ: tạo, đổi tên, đọc
- **Mục tiêu:** `createBarber` (khóa cơ sở, cơ sở phải đang hoạt động), `renameBarber`, `listBarbers(locationId)`, `getBarber`.
- **Yêu cầu:** FR-004 (1)-(5), FR-004 (6) (phần quản trị; phần khách ở T031), A5, D11, G-10, FR-016 (1)(4), NFR-007 (tên thợ trùng; xóa cơ sở ↔ thêm thợ), VC-1, VC-5 (a), VC-8 (1)(2), VC-11 (`renameBarber`), VC-12 (`renameBarber`), VC-13 (b)(c), VC-3, VC-4, QĐ-G2-2, NFR-002.
- **File chạm:** `src/server/catalog/barbers.ts`, `src/server/catalog/schemas/barber.ts`, `src/server/catalog/index.ts`, `cases.ts`, `read-cases.ts`, `tests/integration/catalog/barbers.test.ts`, `tests/integration/concurrency/barbers.test.ts`.
- **Test cần viết (integration):**
  - `barbers.test.ts` › `FR-004 (1) "Minh" in B only`; `FR-004 (2) no location or inactive location → rejected`; `FR-004 (3) renameBarber input with locationId is rejected (strict schema) and location unchanged`; `FR-004 (4) "minh" duplicate in same location rejected (create and rename)`; `FR-004 (5) same name in other location allowed`; `FR-004 (6) rename visible on next admin read`; `VC-1 U1 renames with 3 → newVersion 4; U2 with 3 → 409 message; DB "Minh A" version 4`; `VC-8 (1) manager of B2 with stale version on barber of B1 → 403 not 409`; `VC-8 (2) unknown UUID → 404`; `VC-12 rename twice chained by newVersion → version 5`; `VC-13 (c) "minh" → "Minh" is a change`; `VC-11 renameBarber with DB_LOCK_TIMEOUT_MS=200 and held location lock → 3 attempts, BUSY, unchanged; resend same expectedVersion after release succeeds`; `FR-016 (1)(4) manager own OK, other location 403, owner OK on both`; biên `GA-2 display_name of 50 chars accepted, 51 rejected; whitespace-only name rejected`; `FR-004 (3) createBarber with an array of locationIds rejected (strict schema)`.
  - `concurrency/barbers.test.ts` (theo quy ước test đồng thời: barrier, hai client, mã lỗi phía thua) › `NFR-007 50x concurrent createBarber same name same location → exactly one created; loser RULE_VIOLATION "tên đã tồn tại" (không phải lỗi DB thô)`; `VC-5 (a) 50x renameBarber x2 same version → exactly one ok, one 409 VERSION_CONFLICT, version +1, final name = winner's`; `NFR-007 50x deleteLocation (B không có thợ) vs createBarber(B) → never both ok; if delete wins, createBarber gets 404 NOT_FOUND (không phải "phải xóa thợ trước", không phải 23503 thô); if create wins, delete gets RULE_VIOLATION "phải xóa thợ trước" and B still exists; invariant clean after each run`. Ghi chú: hai ca "tên trùng" và "xóa cơ sở ↔ thêm thợ" được `UNIQUE`/FK `RESTRICT` giữ cả khi không có khóa, nên chúng kiểm **ràng buộc và ánh xạ lỗi** dưới đồng thời, không phải bằng chứng khóa (bằng chứng khóa: `rp02-lock-required` ở T013, VC-9 ở T025, T034).
- **Tiêu chí xong:** DoD-T; docs: không cần.
- **Phụ thuộc:** T016 · **Độ lớn/rủi ro:** M / TB.

#### T020. Thợ: ngừng, kích hoạt lại, xóa
- **Mục tiêu:** `setBarberActive`, `deleteBarber` (chỉ kiểm `barber.version`).
- **Yêu cầu:** FR-006 (5)(6) (phần dữ liệu; phần đủ điều kiện/khách ở T030, T031), FR-007 (4), VC-5 (d), VC-6 (kích hoạt lại thợ, xóa thợ với version cũ), VC-8 (4) (biến thể thợ), VC-3, VC-4, VC-13 (b), NFR-002.
- **File chạm:** `src/server/catalog/barbers.ts`, `src/server/catalog/index.ts`, `cases.ts`, `tests/integration/catalog/barbers-lifecycle.test.ts`, `tests/integration/concurrency/barbers.test.ts`.
- **Test cần viết (integration):** `FR-006 (6) reactivation keeps assignments, template, exceptions` (dữ liệu con bằng SQL); `FR-007 (4) delete removes barber, assignments, template, exceptions, time off; name reusable in location`; `VC-6 reactivate/delete with stale barber.version → 409, state unchanged`; `VC-8 (4) hook afterResolveBeforeLock: renameBarber waits, another connection deleteBarber commits → rename gets 404, nothing written`; `VC-5 (d) 50x deleteBarber vs renameBarber (theo quy ước test đồng thời) → exactly one ok; delete wins → rename 404/409 and barber gone; rename wins → delete 409 and barber has new name, version +1; never both`; `VC-5 (d) deterministic both orders: (i) rename paused at betweenCheckAndWrite, delete observed waiting on lock, release → rename ok, delete 409; (ii) delete paused, rename waiting, release → delete ok, rename 404` (hai thứ tự xác định, để cả hai nhánh kết quả chắc chắn được kiểm, không phụ thuộc phân bố ngẫu nhiên của 50 lần).
- **Hàm xóa:** gọi `mapDbError(err, { operation: 'delete' })`; test cả nhánh xóa (23503 → 'phải xóa thợ trước' / 'chỉ có thể ngừng hoạt động') và nhánh không xóa (23503 → NOT_FOUND) của hàm này; không phân nhánh theo nội dung thông báo lỗi (quyết định chủ dự án 2026-11-29).
- **Tiêu chí xong:** DoD-T; docs: không cần.
- **Phụ thuộc:** T019 · **Độ lớn/rủi ro:** M / TB.

#### T021. Gán dịch vụ cho thợ
- **Mục tiêu:** `setBarberServices(barberId, serviceIds[], expectedVersion)` thay toàn bộ tập; khóa cơ sở rồi `service FOR SHARE` các dịch vụ **mới thêm**, tăng dần theo id; dịch vụ mới thêm phải đang hoạt động.
- **Lưu ý (từ B-05):** `setBarberServices` phải khóa `service FOR SHARE` (theo thứ tự id tăng) trước khi ghi `barber_service`, để không deadlock với `deleteService`; thêm test đồng thời cho cặp này.
- **Ghi chú review T011 của chủ dự án (2026-11-29):**
  - **Thứ tự trong hàm:** `withLocationLock` → `lockServicesShared` (dịch vụ mới thêm) → **rồi mới** `lockVersionRow(barber, 'services_version')`. Khóa dịch vụ phải đứng trước khóa hàng mang version của thợ (đúng thứ tự `location` → `service` → hàng mang version mà `tx.ts` kiểm lúc chạy; làm ngược thì `tx.ts` báo lỗi thứ tự khóa).
  - **Id dịch vụ không tồn tại:** `lockServicesShared` trả ít hàng hơn số id gửi lên (dịch vụ không có hoặc bị xóa giữa chừng) thì `setBarberServices` trả **404 `NOT_FOUND`** như plan bước 5, không để lỗi nội bộ hay lỗi FK thô lọt ra. Người gọi tự chuyển mã; test: id ngẫu nhiên không tồn tại → 404, tập gán không đổi; dịch vụ bị xóa giữa bước tìm và bước khóa (móc `afterResolveBeforeLock`) → 404.
- **Yêu cầu:** FR-005 (1)(2)(3) (phần dữ liệu; phần đủ điều kiện ở T030), FR-006 (3)(4) (gán còn nguyên khi ngừng/kích hoạt dịch vụ), G-10, FR-016 (1), NFR-007 (gán dịch vụ ↔ ngừng dịch vụ), ADR-0002 Q2, VC-3 (hàng con không đổi), VC-4, VC-13 (b) (cùng tập khác thứ tự), NFR-002.
- **File chạm:** `src/server/catalog/assignments.ts`, `src/server/catalog/index.ts`, `cases.ts`, `tests/integration/catalog/assignments.test.ts`, `tests/integration/concurrency/assignments.test.ts`.
- **Test cần viết (integration):** `FR-005 (1) assign "Uốn" creates assignment`; `FR-005 (2) unassign removes it`; `FR-005 (3) assigning inactive "Nhuộm" → rejected, set unchanged`; `keeping an already-assigned service that was later deactivated is allowed` (chỉ dịch vụ mới thêm bị kiểm); `G-10 barber of inactive location can be assigned`; `VC-13 same set in different order → no-op`; `unknown service id → 404`; biên `empty set clears all assignments`; `duplicate ids in input → VALIDATION_ERROR or de-duplicated (chọn một, ghi rõ)`.
  - Đồng thời gán ↔ ngừng dịch vụ. **Lưu ý của review kiểm thử:** bất biến "không có gán dịch vụ đang ngừng được tạo sau khi ngừng" **không quan sát được từ trạng thái cuối**: thứ tự hợp lệ "gán rồi ngừng" và thứ tự lỗi "ngừng commit giữa lúc gán đang kiểm" cho cùng một trạng thái DB. Vì vậy kiểm bằng thứ tự xác định:
    - `NFR-007 deterministic (i): setBarberServices(add S) paused at betweenCheckAndWrite (giữ service FOR SHARE); setServiceActive(S,false) observed waiting on lock (waitForLockWait); release → assign ok first, then deactivate ok`. Bỏ `FOR SHARE` thì phía ngừng không chờ, test đỏ.
    - `NFR-007 deterministic (ii): setServiceActive(S,false) paused at betweenCheckAndWrite (giữ service FOR UPDATE); setBarberServices(add S) observed waiting; release → assign gets RULE_VIOLATION (dịch vụ đang ngừng), no assignment row`.
    - `NFR-007 50x setBarberServices(add S) vs setServiceActive(S,false)` (theo quy ước test đồng thời) › mỗi lần: không lỗi DB thô/deadlock lọt ra (thứ tự khóa `location` → `service`, ADR-0002 Q2); nếu cả hai ok thì phía gán phải hoàn tất trước (ghi thứ tự hoàn tất qua nhật ký sự kiện của móc); nếu gán bị từ chối thì không có hàng gán.
  - **Ghi chú review N2 (2026-11-29):** truy vấn bất biến `assignmentsToInactiveServiceCreatedAfterDeactivation` (đã bỏ, B-18) (`invariants.ts`) so `created_at`/`updated_at` là `now()` = giờ **bắt đầu** giao dịch, nên bỏ sót vi phạm khi giao dịch gán bắt đầu trước giao dịch ngừng; test đồng thời FR-005 của task này phải kiểm **trực tiếp kết quả phía thua** (mã lỗi, không có hàng gán), không dựa vào bất biến đó.
- **Tiêu chí xong:** DoD-T; docs: không cần.
- **Phụ thuộc:** T018, T020 · **Độ lớn/rủi ro:** M / TB (thứ tự khóa, deadlock).

#### T022. Giờ mở cửa: lưu theo thứ (chưa gồm D19)
- **Mục tiêu:** `setOpeningHours(locationId, weekday, closed | {open, close}, expectedVersion)` với `location.schedule_version`; upsert/xóa dòng `opening_hours`. Tách từ "giờ mở cửa" (L) thành T022 + T023.
- **Yêu cầu:** FR-008 (1)-(5), D4, D6, D16, GA-3, FR-016 (1), QĐ-G2-1, VC-5 (b), VC-7, VC-8 (4) (biến thể cơ sở), VC-3, VC-4, VC-13 (b), NFR-002, NFR-004.
- **File chạm:** `src/server/catalog/opening-hours.ts`, `src/server/catalog/schemas/schedule.ts`, `src/server/catalog/index.ts`, `cases.ts`, `tests/unit/schemas/schedule.test.ts`, `tests/integration/catalog/opening-hours.test.ts`, `tests/integration/concurrency/opening-hours.test.ts`.
- **Test cần viết:**
  - unit `schedule.test.ts` › `FR-008 (2) rejects 20:00-08:00`; `FR-008 (3) rejects 08:15, 20:45`; `FR-008 (4) schema accepts exactly one interval per weekday (two intervals rejected)`; biên `open == close (08:00-08:00) rejected`; `00:00-23:30 accepted`; `close 24:00 rejected`; `weekday outside 1..7 rejected`.
  - integration › `FR-008 (2)(3)(4) NFR-002 direct call setOpeningHours with 20:00-08:00 / 08:15-20:00 / two intervals → 422, opening_hours rows and schedule_version unchanged`; `FR-008 (1) Monday 08:00-20:00, Sunday closed persisted`; `FR-008 (5) new location has no rows (closed)`; `VC-7 update address (location.version) then save hours with old schedule_version → ok`; `VC-13 same hours → no-op`; `VC-8 (4) variant: setOpeningHours waits at hook while deleteLocation commits → 404`; `FR-016 (1) manager of B1 cannot set hours of B2`.
  - integration concurrency (theo quy ước test đồng thời) › `VC-5 (b) 50x setOpeningHours x2 same version → one ok, one 409 VERSION_CONFLICT, version +1, final = winner`.
- **Tiêu chí xong:** DoD-T; docs: không cần.
- **Phụ thuộc:** T016 · **Độ lớn/rủi ro:** M / thấp.

#### T023. Giờ mở cửa: chặn khi có ca vướng giờ mới (D19)
- **Mục tiêu:** trong `setOpeningHours`, sau khi khóa cơ sở và kiểm version, tìm mọi ca mẫu tuần thứ X và mọi ca ngoại lệ `work_date ≥ hôm nay` có `isodow = X` của thợ thuộc cơ sở, nằm ngoài khoảng mới (đóng cửa thì mọi ca đều vướng); có ca vướng → 409 `RULE_VIOLATION` kèm danh sách đủ, sắp theo tên thợ rồi ngày/giờ; version không tăng. Tách từ T022.
- **Yêu cầu:** FR-008 (6)-(9), D19, G-6, NFR-005 (truy vấn một lần), plan luồng 3 và mục Giao diện (nhãn "Mẫu tuần, Thứ Hai" / "14/12/2026"), NFR-002.
- **File chạm:** `src/server/catalog/opening-hours.ts`, `tests/integration/catalog/opening-hours-d19.test.ts`.
- **Test cần viết (integration; ca chèn bằng SQL, giờ "hôm nay" truyền qua `ctx.now`):** `FR-008 (6) narrowing Monday to 09:00-20:00 blocked, lists "T, Thứ Hai, 08:00-12:00", hours unchanged, version unchanged`; `FR-008 (7) after shift moved to 09:00-12:00 the change saves`; `FR-008 (8) exception on 14/12/2026 19:00-20:00 blocks closing at 19:00`; `FR-008 (9) one message lists shifts of T1 and T2, sorted by barber name then date/time`; `past exceptions are ignored`; biên `exception dated today (ctx.now) still blocks`; biên `NFR-003 (2) at 2026-12-09T23:30Z an exception on 10/12 blocks, one on 09/12 does not`; `exception on another weekday is not listed`; `shifts of barbers of another location are not listed`; `inactive barber's shifts are still listed` (D19 không loại thợ đang ngừng; nếu implementer hiểu khác thì dừng và hỏi); `switching weekday to closed lists every shift of that weekday`; `widening hours never blocked`; `shift touching the new boundary (09:00-12:00 with new open 09:00) is not blocking`.
- **Tiêu chí xong:** DoD-T; docs: không cần.
- **Phụ thuộc:** T022 · **Độ lớn/rủi ro:** M / TB.

#### T024. Ca mẫu tuần: `saveTemplateDay`
- **Mục tiêu:** `saveTemplateDay(barberId, weekday, shifts[], expectedVersion)` theo luồng 1 của plan: khóa cơ sở, kiểm `barber.schedule_version`, kiểm định dạng, kiểm từng ca trong giờ mở cửa (D5, thông báo nêu giờ mở cửa), kiểm không chồng nhau, `DELETE` rồi `INSERT` (có điểm móc `betweenDeleteAndInsert`). Phần test đồng thời tách sang T025.
- **Yêu cầu:** FR-009 (1)(5) (phần dữ liệu; phần lịch tuần ở T032, khả dụng ở T029/T030), FR-010 (1)-(5) cho mẫu tuần, D2, D5, D16, G-10, FR-016 (1)(4), VC-12 (`saveTemplateDay`), VC-3 (hàng con không đổi), VC-4, VC-13 (b) (cùng tập khác thứ tự), NFR-002.
- **File chạm:** `src/server/catalog/shifts.ts`, `src/server/catalog/schemas/schedule.ts`, `src/server/catalog/index.ts`, `cases.ts`, `tests/integration/catalog/template.test.ts`.
- **Test cần viết (integration):** `FR-009 (1) Tuesday 09:00-12:00 and 13:00-18:00 stored as exactly two rows`; `FR-009 empty list clears the weekday`; `FR-010 (1) 17:00-09:00 / 09:15-12:00 rejected`; `FR-010 (2) adding 11:00-15:00 next to 09:00-12:00 → "trùng ca"`; `FR-010 (3) 09:00-12:00 + 12:00-15:00 accepted`; `FR-010 (4) 07:00-12:00 when open 08:00-20:00 → rejected, message contains "08:00-20:00"`; `FR-010 (5) Sunday closed → rejected`; `VC-12 two saves chained by newVersion → version +2, rows = second list`; `VC-13 same set different order → no-op`; `FR-016 (4) owner saves for barbers of B1 and B2`; biên `shift exactly equal to opening hours 08:00-20:00 accepted`; `shift 19:30-20:30 when close 20:00 rejected`; `two overlapping shifts inside the same input list rejected before any DB write ("trùng ca"), rows unchanged`; `G-10 barber of inactive location can save template`; `FR-016 (1) manager of B1 on barber of B2 → 403, rows unchanged`. Khóa cơ sở của hàm này được kiểm ngay ở task này qua dòng `lockTarget` trong `rp02-lock-required` (T013); phần 50x ở T025.
- **Tiêu chí xong:** DoD-T; docs: không cần.
- **Phụ thuộc:** T020, T023 · **Độ lớn/rủi ro:** M / TB.

#### T025. Test đồng thời cho ca mẫu tuần (tách từ T024)
- **Mục tiêu:** chứng minh NFR-007 và các ca VC song song trên `saveTemplateDay` và `setOpeningHours`. Task chỉ thêm test (code đã có ở T022-T024); nếu test lộ lỗi thì sửa code trong cùng task.
- **Yêu cầu:** NFR-007 (1) (b), (c1), (c2), (d); VC-5 (c); VC-8 (3); VC-9; QĐ-G2-1; RP-2; TM-07.
- **File chạm:** `tests/integration/concurrency/template.test.ts`, `tests/integration/helpers/invariants.ts` (nếu cần bổ sung).
- **Test cần viết (integration, `TEST_HOOKS=1`, mọi ca 50x theo "Quy ước test đồng thời"):**
  - `NFR-007 (b) concrete: T1 holds lock in setOpeningHours (hook betweenCheckAndWrite), T2 saveTemplateDay observed waiting on lock (waitForLockWait), T1 commits, T2 sees new hours and is rejected (D5)`.
  - `NFR-007 (1)(c1) 50x Promise.all saveTemplateDay [09:00-12:00] vs [11:00-14:00] same version → never both saved; loser 409 VERSION_CONFLICT or RULE_VIOLATION`; tập ca cuối bằng đúng danh sách của phía thắng.
  - `NFR-007 (c2) 50x with skipVersionCheck + delay betweenDeleteAndInsert, [09:00-12:00] vs [13:00-15:00] → final set equals exactly one list, never the mix`. **Điều kiện để (c2) có giá trị chứng minh khóa cơ sở** (review kiểm thử): khi `skipVersionCheck` bật, đường đi không được còn khóa nào khác tuần tự hóa hai lời gọi cùng thợ. Theo giao thức, bước 6 khóa hàng `barber FOR UPDATE` và bước 9 `UPDATE barber SET schedule_version = ...` chạy **trước** khi ghi hàng con; cả hai đều khóa hàng `barber` và tự tuần tự hóa hai lời gọi, nên (c2) sẽ xanh **kể cả khi bỏ `withLocationLock`**. **Phạm vi móc theo quyết định G3 (QT-4):** `skipVersionCheck` **chỉ** bỏ phép so version và khóa hàng `barber` của đơn vị version đó; khóa hàng `barber` gồm `FOR UPDATE` ở bước 6 và khóa hàng ngầm của lệnh `UPDATE barber SET schedule_version` ở bước 9, nên khi móc bật thì bỏ luôn lệnh tăng version này (tăng version cũng là lấy khóa hàng `barber`). Móc **không được đụng `withLocationLock`**: khóa cơ sở, giao dịch, thứ tự bước và các móc khác giữ nguyên. Móc vẫn nằm sau TH-1: chỉ có tác dụng khi `NODE_ENV=test` và `TEST_HOOKS=1`, và `assertSafeRuntimeConfig` chặn ở production. Test có các ca tự kiểm: `(c2) precondition: with skipVersionCheck on, saveTemplateDay takes no row lock on barber` (client ngoài giữ `barber FOR UPDATE`, lời gọi không chờ trên hàng đó); `(c2) precondition: with skipVersionCheck on, saveTemplateDay still waits on the location lock` (client ngoài giữ `location FOR UPDATE`, `waitForLockWait` thấy lời gọi chờ); `TH-1 skipVersionCheck has no effect without TEST_HOOKS=1` (version vẫn được so và tăng).
  - `VC-5 (c) 50x same version, non-overlapping lists, version check on → one ok, one 409, version +1, no mix`.
  - `VC-8 (3) correct version but shift outside opening hours → 409 RULE_VIOLATION, version unchanged`.
  - `VC-9 deterministic both orders`: (i) `setOpeningHours(Mon 09:00-20:00)` dừng ở `betweenCheckAndWrite`, `saveTemplateDay(T, Mon, [08:00-12:00])` được quan sát đang chờ khóa, nhả → giờ mở cửa ok, lưu ca 409 `RULE_VIOLATION` loại D5 (thông báo nêu "09:00-20:00"); (ii) ngược lại → lưu ca ok, đổi giờ 409 `RULE_VIOLATION` loại D19 liệt kê "T, Thứ Hai, 08:00-12:00". Hai ca này bảo đảm cả hai nhánh thông báo được kiểm.
  - **Cập nhật theo B-22 (`docs/reports/6-catalog/backlog.md`):** ca tự kiểm đầu tiên đổi tên thành `(c2) precondition: with skipVersionCheck on, saveTemplateDay takes no barber lock that conflicts with another saveTemplateDay`; client ngoài giữ `barber FOR NO KEY UPDATE` (không phải `FOR UPDATE`, để không xung đột với kiểm khóa ngoại `FOR KEY SHARE` của `INSERT`), kèm ca đối chứng khi tắt `skipVersionCheck`; bằng chứng của (c2) là kết quả "không trộn" (danh sách cuối là đúng một trong hai danh sách), không phải việc có chờ khóa.
  - `VC-9 50x setOpeningHours(Mon 09:00-20:00) vs saveTemplateDay(T, Mon, [08:00-12:00]) with correct versions → exactly one ok; loser gets RULE_VIOLATION of the right kind (D5 or D19 listing "T, Thứ Hai, 08:00-12:00"); invariant clean after each run`. Barrier ở `afterResolveBeforeLock` và độ trễ ở `betweenCheckAndWrite` là bắt buộc: không có chúng thì cửa sổ race quá hẹp, bỏ khóa test vẫn có thể xanh. Ghi phân bố thắng/thua vào báo cáo task (không assert phân bố).
- **Tiêu chí xong:** DoD-T; ở `check.sh --full` mỗi test 50 lần chạy dưới khoảng 15 giây ở local, và toàn bộ `check.sh` mặc định (5 lần) vẫn trong 2 phút (nếu chậm hơn, báo lại thay vì giảm số lần); ghi thời gian thật của từng test ở cả hai chế độ vào báo cáo task; docs: không cần.
- **Phụ thuộc:** T024 · **Độ lớn/rủi ro:** M / TB (test song song dễ chập chờn: không dùng `sleep` cố định ngoài móc).

#### T026. Ngoại lệ ca
- **Mục tiêu:** `saveException(barberId, date, shifts[], expectedVersion)` (danh sách không rỗng, `date ≥ hôm nay` tính ở DB, ca theo giờ mở cửa của thứ ứng với ngày), `deleteException(barberId, date, expectedVersion)`; cả hai kiểm và tăng `barber.schedule_version`.
- **Yêu cầu:** FR-009 (2)(3)(4), FR-010 (cho ngoại lệ), FR-011 (4) (cho ngoại lệ), D21, G-7, G-8, GA-7, NFR-003 (2), NFR-007 (hai lần lưu ngoại lệ cùng ngày), VC-10, RP-10, VC-3, VC-4, VC-13 (b) (ngày chưa có ngoại lệ luôn là thay đổi), NFR-002.
- **File chạm:** `src/server/catalog/shifts.ts`, `src/server/catalog/index.ts`, `cases.ts`, `tests/integration/catalog/exceptions.test.ts`, `tests/integration/concurrency/exceptions.test.ts`.
- **Test cần viết (integration):** `FR-009 (2) exception 08/12/2026 13:00-18:00 replaces only that date` (đọc dòng DB; ngày 15/12 không có ngoại lệ); `FR-009 (3) deleteException returns the date to template`; `FR-009 (4) empty list → rejected`; `FR-010 exception shift outside opening hours of that weekday → rejected`; `FR-011 (4) today=10/12/2026: save/delete exception for 09/12/2026 → rejected`; `NFR-003 (2) at 23:30 UTC 09/12 (06:30 VN 10/12), 09/12 counts as past`; `G-7 exception allowed on a closure day`; `VC-10 U1 saves 08/12 with 7 → 8; U2 saves 15/12 with 7 → 409; 15/12 not created; retry with 8 → ok`; `VC-13 saving identical list on existing exception → no-op; on new date → change`; `deleteException on date without exception → 404`; `FR-010 (1) exception 17:00-09:00 / 09:15-12:00 rejected`; `FR-010 (2) overlapping shifts in an exception → "trùng ca"`; `FR-010 (3) adjacent 09:00-12:00 + 12:00-15:00 in an exception accepted`; `FR-010 (4) exception 07:00-12:00 on a Monday when open 08:00-20:00 → rejected, message contains "08:00-20:00"`; `FR-010 (5) exception on a Sunday when closed Sundays → rejected`; biên `FR-011 (4) exception dated today accepted`; `G-8 exception 60 days ahead accepted`; `FR-016 (1) manager of B1 on barber of B2 → 403, unchanged`; concurrency (theo quy ước test đồng thời) `NFR-007 50x two saveException same date, non-overlapping lists, skipVersionCheck + delay → never mixed` (cùng điều kiện về `skipVersionCheck` như (c2) ở T025).
- **Tiêu chí xong:** DoD-T; docs: không cần.
- **Phụ thuộc:** T024 · **Độ lớn/rủi ro:** M / TB.

#### T027. Ngày nghỉ cơ sở
- **Mục tiêu:** `addLocationClosure(locationId, from, to, reason?, expectedVersion)`, `updateLocationClosure(closureId, from, to, reason?, expectedVersion)` (giữ ngày bắt đầu thì sửa tại chỗ, đổi ngày bắt đầu thì xóa + thêm trong một giao dịch; GA-6, GT-2; sửa sau G2, TĐ-4), `deleteLocationClosure(closureId, expectedVersion)`; kiểm và tăng `location.schedule_version`.
- **Yêu cầu:** FR-011 (1)(2)(4) (phần dữ liệu; tác động lên khả dụng ở T030), D7, G-8, G-9, GA-6, GA-2 (lý do ≤ 200), NFR-003, FR-016 (1), FR-016 (5) (lý do lưu ở cột riêng, kiểm ở T031), VC-3, VC-4, VC-13 (b) (`updateLocationClosure` cùng khoảng và lý do → no-op), NFR-002.
- **File chạm:** `src/server/catalog/closures.ts`, `src/server/catalog/index.ts`, `cases.ts`, `tests/integration/catalog/location-closures.test.ts`.
- **Test cần viết (integration):** `FR-011 (1) closure 07/12/2026 stored for B only`; `FR-011 (2) delete future closure removes it`; `GA-6 overlapping closure rejected with message naming the existing range`; `GA-6 deleting an ongoing range keeps the past part, removes from today`; `GA-6 ended range cannot be deleted`; `GA-6 update keeping the stored start updates in place (same id, one row)`; `GA-6 update changing the start = delete + add in one transaction (new id; failure leaves original)` (sửa sau G2, TĐ-4); `FR-011 (4) add/update/delete for a past date rejected`; biên `FR-011 (4) closure starting today accepted`; `NFR-003 (2) at 2026-12-09T23:30Z (ctx.now) adding a closure for 09/12 is rejected and for 10/12 accepted`; `from > to rejected`; `single-day range (from = to) accepted`; `G-8 long range (90 days) accepted`; `GA-2 reason 200 chars accepted, 201 rejected`; `G-9 reason optional, trimmed, empty → NULL`; `FR-016 (1) manager of B1 cannot add/update/delete closure of B2, B2 unchanged`.
- **Cập nhật theo B-27 (quyết định chủ dự án 2026-12-01; spec "Thay đổi sau G1", plan TĐ-3, threat model TM-31):** thêm và sửa ngày nghỉ kiểm `start ≤ end` và `start ≥ hôm nay` trước, rồi ngày cuối khoảng ≤ hôm nay + 365 bằng đúng `MAX_DAYS_AHEAD`, `dateWindowVN`, `checkNotTooFar` (`src/server/db/today.ts`), câu `DATE_LIMIT_MESSAGES.tooFar`; kiểm sau ngày đã qua, trước "không đổi gì"; xóa không áp cận trên. Test thêm: biên `end = hôm nay + 365` nhận, `+ 366` từ chối đúng câu, cả lúc 23:30 UTC; `update` sang ngày quá xa từ chối, khoảng gốc giữ nguyên. Xem B-32 (`checkNotPastOn` / helper chung).
- **Cập nhật theo TĐ-4 (quyết định chủ dự án 2026-12-01, phương án B; plan TĐ-4, spec "Thay đổi sau G1" TĐ-4):** `checkNewRange(window, from, to, storedStart)`: `from` bằng ngày bắt đầu đang lưu được nhận kể cả khi đã qua, khi đó `to < hôm nay` → câu `endBeforeToday`; `from` khác thì phải ≥ hôm nay (`pastStart`). Nhánh ghi: giữ ngày bắt đầu → `UPDATE` tại chỗ (giữ id); đổi ngày bắt đầu → xóa (phần từ hôm nay) + thêm, id mới. Thứ tự kiểm: đã kết thúc → ngày đã qua/endBeforeToday → cận trên → không đổi gì → trùng. Thêm/sửa trả thêm `id`. Test thêm: khoảng đang diễn ra gửi lại y như cũ → không đổi gì, version giữ nguyên (VC-13 (b)); đang diễn ra chỉ đổi ngày cuối hoặc chỉ đổi lý do → một hàng, cùng id, ngày đã qua giữ nguyên, lý do mới áp cho cả hàng; giữ ngày bắt đầu đã qua với `to < hôm nay` → đúng câu endBeforeToday, DB không đổi; đổi ngày bắt đầu sang ngày đã qua → pastStart; `id` trả về đúng theo từng nhánh.
- **Tiêu chí xong:** DoD-T; docs: không cần.
- **Phụ thuộc:** T022 · **Độ lớn/rủi ro:** M / thấp.

#### T028. Ngày nghỉ thợ
- **Mục tiêu:** `addBarberTimeOff`, `updateBarberTimeOff`, `deleteBarberTimeOff` theo cùng quy tắc GA-6, kiểm và tăng `barber.schedule_version`; không có trường lý do (G-9).
- **Yêu cầu:** FR-011 (3)(4) (phần dữ liệu), D7, G-8, G-9, GA-6, FR-016 (1), VC-3, VC-4, VC-13 (b), NFR-002.
- **File chạm:** `src/server/catalog/closures.ts`, `src/server/catalog/index.ts`, `cases.ts`, `tests/integration/catalog/barber-time-off.test.ts`.
- **Test cần viết (integration):** `FR-011 (3) time off 08/12-09/12/2026 stored for T only`; `GA-6 overlap rejected`; `FR-011 (4) add, update and delete for a past date rejected; starting today accepted`; `GA-6 deleting an ongoing range keeps the past part`; `update keeping the stored start updates in place (same id, one row)`; `update changing the start = delete + add in one transaction (new id; failure leaves original)` (sửa sau G2, TĐ-4); `G-9 input with reason rejected (strict schema)`; `FR-016 (1) manager of B1 cannot add time off for barber of B2`.
- **Cập nhật theo B-27:** như T027 (cùng hằng, helper, câu, thứ tự; xóa không áp cận trên).
- **Cập nhật theo TĐ-4:** như T027. Dùng lại `checkNewRange(window, from, to, storedStart)` (cùng câu `pastStart`, `endBeforeToday`, cùng thứ tự kiểm); giữ ngày bắt đầu → `UPDATE` tại chỗ, giữ id; đổi ngày bắt đầu → xóa + thêm, id mới; thêm/sửa trả thêm `id`. Thợ không có lý do (G-9) nên trường hợp "chỉ đổi lý do" không áp; "không đổi gì" là cùng khoảng. Test thêm như T027 trừ các ca về lý do.
- **Tiêu chí xong:** DoD-T; docs: không cần.
- **Phụ thuộc:** T027, T020 · **Độ lớn/rủi ro:** S / thấp.

### F. Tính khả dụng và đọc

#### T029. Hàm thuần `computeAvailability`, `possibleStarts`
- **Mục tiêu:** tính thời gian khả dụng theo định nghĩa của spec trên dữ liệu đã nạp; liệt kê mốc khả dĩ. Tách khỏi phần nạp DB (T030).
- **Yêu cầu:** FR-014 (1)-(6), FR-008 (5), FR-009 (5), FR-011 (1)(3) (ưu tiên ngày nghỉ, mức hàm thuần), G-7, D2, D21, RP-1, R1 của spec.
- **File chạm:** `src/server/catalog/availability.ts`, `tests/unit/availability.test.ts`.
- **Test cần viết (unit, đúng từng ví dụ số của spec):** `FR-014 (1) open 08-20, shifts 08-12 & 13-20 → 08:00-12:00, 13:00-20:00`; `FR-014 (2) exception 14-18 → 14:00-18:00`; `FR-014 (3) location closed / barber off / barber inactive → empty`; `FR-014 (4) 08-12, 60 min → 08:00..11:00 (7 starts), no 11:30`; `FR-014 (5) 08-10 + 10-12 adjacent, 60 min → includes 09:30`; `FR-014 (6) 08-12 & 13-20, 90 min → no 11:00, 11:30`; `FR-008 (5) no opening hours → empty`; `FR-009 (5) no template → empty`; `G-7 closure overrides exception`; `FR-011 (1)(3) location closure / barber time off on day D empties D only; D-1 and D+1 unchanged; multi-day range empties first and last day`; biên: `shift ending 23:30`, `shift 23:00-23:30 with 30 min → single start 23:00`, `duration 240` (khả dụng đúng 240 phút → một mốc; 210 phút → không mốc nào), `shift partially outside opening hours is clipped`, `exception on a weekday that is closed → empty (giao với giờ mở cửa rỗng)`, `three adjacent shifts 08-10, 10-12, 12-14 with 240 min → start 08:00, 08:30 ... 10:00`, `duration longer than any segment → no starts`, `empty input → empty output, no throw`.
- **Tiêu chí xong:** DoD-T; docs: không cần.
- **Phụ thuộc:** T008 · **Độ lớn/rủi ro:** M / cao (RP-1).

#### T030. Nạp dữ liệu lịch và thợ đủ điều kiện trên DB thật
- **Mục tiêu:** `loadScheduleData(locationId, from, to)` một lần đọc (giới hạn dải ≤ 31 ngày, TM-17), `eligibleBarbers(locationId, serviceId)`; xuất cho F3/F4 (nội bộ, nằm trong `READ_OPS`).
- **Yêu cầu:** FR-014 (qua DB), FR-015 (1), FR-005 (1)(2)(3) (đủ điều kiện), FR-006 (3)(4)(5)(6) (đủ điều kiện), FR-002 (8), FR-009 (1)(2)(3)(5) (qua DB), FR-011 (1)(2)(3), NFR-004, NFR-005 (một lần nạp), TM-17.
- **File chạm:** `src/server/catalog/schedule-data.ts`, `src/server/catalog/eligibility.ts`, `src/server/catalog/index.ts`, `read-cases.ts`, `tests/integration/catalog/availability-db.test.ts`.
- **Test cần viết (integration, tạo dữ liệu qua các hàm ghi của T015-T028):** `FR-015 (1) T1 (S), T2 (S, inactive), T3 (no S), T4 in B2 (S) → {T1}`; `FR-005 (1)(2) assign/unassign changes eligibility`; `FR-006 (3)(4) deactivate S removes T from eligible, reactivate restores without reassign`; `FR-006 (5)(6) deactivate/reactivate T`; `inactive location → no eligible barbers`; `FR-002 (8) duration 30 → 60 changes possibleStarts immediately (NFR-004)`; `FR-009 (1) 4 next Tuesdays show both shifts`; `FR-009 (2)(3) exception then delete`; `FR-011 (1)(2) location closure empties all barbers that day only, other locations unaffected, delete restores`; `FR-011 (3) barber time off affects only that barber`; `FR-008 (5) new location without opening hours → empty availability for all its barbers (qua DB)`; `FR-009 (5) new barber without template → empty availability (qua DB)`; `FR-014 possibleStarts empty when T not assigned S, S inactive, or T inactive` (điều kiện "T đủ điều kiện cho S" của FR-014); `FR-014 (1) via DB equals the pure-function result for the same data`; biên `TM-17 range of exactly 31 days accepted, 32 rejected`; `G-7 exception on a closure day → empty`.
- **Tiêu chí xong:** DoD-T; docs: cập nhật `docs/architecture.md` nếu tên/chữ ký hàm khác mục "Tính khả dụng" của plan.
- **Phụ thuộc:** T021, T026, T028, T029 · **Độ lớn/rủi ro:** M / TB.

#### T031. Danh sách dành cho khách `publicCatalog`
- **Mục tiêu:** DTO allowlist: cơ sở đang hoạt động (tên, địa chỉ, SĐT), dịch vụ đang hoạt động có ≥ 1 thợ đủ điều kiện tại cơ sở (tên, mô tả, thời lượng, giá), thợ đủ điều kiện (tên hiển thị); không trả `active`, `version`, lý do nghỉ, nhật ký; sắp theo tên tiếng Việt.
- **Yêu cầu:** FR-015 (2), FR-016 (5), FR-006 (1)(2)(3)(4)(5) (phía khách), FR-002 (7) (phía khách), FR-004 (6) (phía khách), NFR-004, GA-10, TM-11, QĐ-G2-2 (UUID công khai là chấp nhận).
- **File chạm:** `src/server/catalog/public-read.ts`, `src/server/catalog/index.ts`, `read-cases.ts`, `tests/integration/catalog/public-catalog.test.ts`.
- **Test cần viết (integration):** `FR-015 (2) active service without eligible barber in B is not listed for B`; `FR-006 (1)(2) deactivated location hidden, reactivated shown`; `FR-006 (3)(4) service hidden/shown`; `FR-006 (5) inactive barber hidden`; `FR-002 (1)(7) duration and price identical for every location; price 120000 visible for every location right after save`; `FR-004 (6) renamed barber visible`; `FR-007 (1)(3)(4) deleted location/service/barber absent`; `FR-006 (5) barber of an active location who is inactive does not make a service visible`; `FR-016 (5) closure reason "sửa điện" never appears in JSON.stringify(publicCatalog())` (với ngày nghỉ đang diễn ra và ngày nghỉ tương lai); `TM-11 DTO keys are exactly the allowlist (no active, version, reason, audit)`; `GA-10 sorted by Vietnamese collation`.
- **Tiêu chí xong:** DoD-T; docs: không cần.
- **Phụ thuộc:** T030 · **Độ lớn/rủi ro:** M / TB (lộ dữ liệu nội bộ).

#### T032. Lịch tuần `getWeekSchedule`
- **Mục tiêu:** `getWeekSchedule({ locationId } | { barberId }, weekStart)` trả từng ngày, từng thợ: ca đã áp ngoại lệ (đánh dấu ngày có ngoại lệ), ngày thợ nghỉ, ngày cơ sở nghỉ (kèm lý do cho nhân viên), giờ mở cửa; kèm các version để giao diện giữ; dải 7 ngày mỗi lần gọi; xem được mọi tuần tới ít nhất hết ngày thứ 30.
- **Yêu cầu:** FR-012 (1)(2), FR-009 (1) (hiển thị), FR-016 (ma trận "Xem cơ sở, thợ, lịch làm việc": manager chỉ cơ sở mình), A4, TM-03, TM-17, QĐ-G2-1 (trả version).
- **File chạm:** `src/server/catalog/week-schedule.ts`, `src/server/catalog/index.ts`, `read-cases.ts`, `tests/integration/catalog/week-schedule.test.ts`.
- **Test cần viết (integration):** `FR-012 (1) location with 3 barbers: each day/barber shows entered shifts, exceptions (flagged), time off, closures`; `FR-012 (2) weeks up to and including day 30 from today are readable`; `FR-009 (1) four next Tuesdays show template shifts`; `FR-008 (1) consecutive weeks show Monday 08:00-20:00 and Sunday closed; a Monday with a location closure shows the closure instead`; `FR-009 (2)(3) exception day shows exception shifts flagged, after deleteException shows template`; `manager of B1 reading B2 or a barber of B2 → 403`; `null actor → 401`; `unknown location/barber id → 404`; `returns location.schedule_version and barber.schedule_version`; biên `week crossing a month/year boundary (28/12/2026 → 03/01/2027) has 7 days with correct weekdays`; `weekStart not a Monday → VALIDATION_ERROR (hoặc chuẩn hóa về Thứ Hai, ghi rõ)`.
- **Tiêu chí xong:** DoD-T; docs: không cần.
- **Phụ thuộc:** T026, T028 · **Độ lớn/rủi ro:** M / thấp.

#### T033. Chốt danh mục hàm ghi (VC-14), bảng quyền đầy đủ, rà NFR-002
- **Mục tiêu:** khóa danh sách hàm ghi bằng danh sách mong đợi cố định theo bảng API của plan (cộng hai hàm `update*` của GT-2); bảo đảm mọi hàm nằm trong bảng VC-3/VC-4/VC-13/FR-016; rà mỗi ràng buộc FR-001..FR-016 (trừ FR-013) có ít nhất một ca gọi thẳng lớp dịch vụ.
- **Yêu cầu:** VC-14 (1)(2)(3), VC-3, VC-4, VC-13, FR-016 (1)-(4), NFR-002, QĐ-G2-1, TM-03, RP-2, RP-10.
- **File chạm:** `tests/integration/write-ops/vc14-registry.test.ts` (thêm `EXPECTED_WRITE_OPS` = `createLocation, updateLocation, setLocationActive, deleteLocation, createService, updateService, setServiceActive, deleteService, createBarber, renameBarber, setBarberActive, deleteBarber, setBarberServices, setOpeningHours, saveTemplateDay, saveException, deleteException, addLocationClosure, updateLocationClosure, deleteLocationClosure, addBarberTimeOff, updateBarberTimeOff, deleteBarberTimeOff` và `EXPECTED_READ_OPS`), `tests/integration/write-ops/nfr002-checklist.test.ts`. **Đổi cách làm (review kiểm thử):** không đối chiếu theo **tên test** (dò chuỗi trong file test dễ vỡ khi đổi tên và không chứng minh test thật sự chạy). Thay vào đó, file này **chính là** bảng tham số hóa: mỗi dòng là một ràng buộc của FR-001..FR-016 (trừ FR-013) gồm `{ id: 'FR-010 (4)', op, setup, violatingInput, expectedCode }`; test gọi thẳng lớp dịch vụ, kiểm mã lỗi và snapshot DB không đổi. Bảng được đối chiếu với danh sách ID ràng buộc cố định (`EXPECTED_CONSTRAINT_IDS`, viết tay từ spec); thiếu ID là đỏ. Ca trùng với test ở task chức năng là chấp nhận được (một nơi tổng hợp để G4 rà).
- **Test cần viết (integration):** `VC-14 exported write ops equal EXPECTED_WRITE_OPS exactly`; `VC-14 every op with versionUnit has VC-3/VC-4 rows; every update op has a VC-13 row`; `VC-14 only createLocation/createService/createBarber have versionUnit null`; `VC-14 every write op except the exempt list has a lockTarget row (RP-2)`; `FR-016 every write and read op has a permission row`; `NFR-002 every constraint id in EXPECTED_CONSTRAINT_IDS has a direct-call violation row, and each row is rejected with DB unchanged`.
- **Bổ sung sau review đợt 3 (chủ dự án, 2026-11-29):** mở rộng luật R2-3 của `vc14-registry.test.ts`: **mọi** hàm ghi đã xuất (kể cả `createLocation`, `createService` thuộc `LOCK_EXEMPT_OPS`) phải có dòng trong `cases.ts`, để VC-3/VC-4/VC-13/FR-016 chạy cho mọi hàm. Test: `VC-14 every exported write op has a cases.ts row (exempt ops included)`, kèm ca đối chứng (một hàm miễn khóa được xuất mà thiếu dòng thì đỏ).
- **Tiêu chí xong:** DoD-T; docs: không cần.
- **Phụ thuộc:** T031, T032 · **Độ lớn/rủi ro:** S / thấp.

#### T034. Bằng chứng "bỏ khóa thì test đỏ"
- **Ghi chú chủ dự án (2026-11-30, B-18):** bằng chứng cho bất biến "không có gán dịch vụ đang ngừng được tạo sau khi ngừng" là test 50x gán ↔ ngừng (T021, kiểm kết quả phía thua và thứ tự móc), không dùng truy vấn bất biến `assignmentsToInactiveServiceCreatedAfterDeactivation` (đã bỏ vì báo nhầm thứ tự hợp lệ).
- **Mục tiêu:** chứng minh thủ công một lần rằng tạm bỏ `withLocationLock` thì NFR-007 (c2) và VC-9 đỏ (trạng thái trộn / ca ngoài giờ mở cửa). Thay đổi bỏ khóa **sửa trực tiếp trong working tree** của `feat/6-catalog`, **không tạo nhánh, không commit, không stash** phần bỏ khóa; khôi phục bằng bản sao lưu ngoài repo (sao lưu đúng file trước khi sửa, chép về sau khi chạy), không dùng `git checkout --` (quy tắc vận hành 8, C8) (sửa câu chữ 2026-12-09, B-60).
- **Yêu cầu:** NFR-007 (c2), (d), VC-9, ADR-0002 "Kiểm thử bắt buộc (d)", RP-2.
- **Cách làm cho bằng chứng đủ chặt (review kiểm thử):**
  - **Trước khi sửa:** `git status` phải sạch (không có thay đổi chưa commit), để việc chép bản sao lưu về chỉ bỏ đúng phần bỏ khóa và không làm mất việc khác. Ghi SHA của `HEAD`. Không sạch thì dừng và báo.
  - "Bỏ khóa" nghĩa là đổi đúng một chỗ: câu `SELECT ... FROM location ... FOR UPDATE` trong `withLocationLock` thành `SELECT` không khóa, **giữ nguyên** giao dịch, thứ tự bước và mọi móc. Không xóa cả helper (xóa cả helper làm hỏng giao dịch, test đỏ vì lý do khác, không chứng minh gì).
  - Chạy trước trên đúng commit gốc: (c2), VC-9 (50x và hai ca xác định), `rp02-lock-required` xanh. Sau khi bỏ khóa: kỳ vọng VC-9 đỏ (ca ngoài giờ mở cửa hoặc cả hai cùng ok), (c2) đỏ (trạng thái trộn), `rp02-lock-required` đỏ cho mọi hàm dùng `withLocationLock`. Test dừng ở vòng đỏ đầu tiên, nên ghi "đỏ ở vòng k / 50" (hoặc "xanh 50/50") cho từng test, kèm thông báo lỗi (sửa câu chữ 2026-12-09, B-60).
  - Nếu (c2) **vẫn xanh** khi đã bỏ khóa: đó là dấu hiệu còn khóa khác tuần tự hóa (hàng `barber` ở bước 6/9, xem T025 và QT-4), tức (c2) chưa chứng minh được khóa cơ sở. Ghi vào báo cáo là **phát hiện**, không ghi là đạt; báo lại trước khi sửa.
  - Đối chứng thứ hai (độ nhạy của test): bỏ barrier/độ trễ trong khi vẫn bỏ khóa, ghi "đỏ ở vòng k / 50" và dòng `expect` đỏ (phân biệt lỗi thật với lỗi do thiếu bên bị trễ), để thấy vai trò của barrier (giải thích vì sao barrier là bắt buộc).
  - Chạy các test bỏ khóa bằng `CONCURRENCY_RUNS=50` (tương đương `--full`): **một lượt vitest cho mỗi trạng thái là đủ**, vì mỗi test "50x" tự lặp 50 vòng; không lặp cả lượt chạy. Test dừng ở vòng đỏ đầu tiên, nên ghi "đỏ ở vòng k / 50" (sửa câu chữ 2026-12-09, sau sự cố lần chạy đầu, xem `lock-removal-evidence.md`).
  - Lưu `git diff` của phần bỏ khóa vào báo cáo **trước** khi khôi phục. Khôi phục bằng cách chép bản sao lưu về (đúng các file đã sửa, không dùng `git checkout --`, C8); kiểm `git diff --exit-code`, `git status` sạch và `git diff` rỗng; `HEAD` vẫn là SHA đã ghi; chạy lại `bash scripts/check.sh` xanh.
- **File chạm:** `docs/reports/6-catalog/lock-removal-evidence.md` (lệnh đã chạy, commit gốc, đoạn diff tạm đã áp (chỉ dán vào báo cáo, không commit vào code), "đỏ ở vòng k / 50" cho (c2), VC-9 và kết quả `rp02-lock-required`, ví dụ trạng thái trộn, kết quả đối chứng không barrier, xác nhận đã khôi phục và test xanh lại).
- **Test cần viết:** không viết test mới; chạy `tests/integration/concurrency/template.test.ts`, `exceptions.test.ts` và `tests/integration/write-ops/rp02-lock-required.test.ts` trong hai trạng thái có khóa / không khóa. Phần chứng minh liên tục (mỗi lần chạy `check.sh`) do `rp02-lock-required` (T013) đảm nhận; T034 chỉ là bằng chứng một lần rằng các test đồng thời nhạy với việc mất khóa.
- **Tiêu chí xong:** DoD-T (check.sh xanh trên `feat/6-catalog` sau khi quay lại); báo cáo có số liệu cụ thể; docs: báo cáo ở `docs/reports/6-catalog/`.
- **Phụ thuộc:** T025, T026 · **Độ lớn/rủi ro:** S / thấp.

### G. Giao diện quản trị
Mỗi màn hình: Server Actions mỏng (parse, gọi lớp dịch vụ, `revalidatePath`), không kiểm quyền ở middleware (TM-05), không cache dữ liệu danh mục (NFR-004), mọi chuỗi tiếng Việt (NFR-001), form mang `expectedVersion` và cập nhật bằng `newVersion` (QĐ-G2-1), lỗi `VERSION_CONFLICT`/`NOT_FOUND` có nút "Tải lại", `BUSY` có nút "Thử lại". E2E chạy với `next dev`, `AUTH_DEV_STUB=1` (GT-6). Mỗi màn hình (T036-T041) **thêm dòng cho các Server Action của mình** vào `tests/integration/admin-actions.test.ts` (T035b: không đăng nhập → 401, cơ sở khác → 403 nếu áp dụng, thiếu `expectedVersion` → 400), cùng commit với màn hình; id và `expectedVersion` đi bằng hidden input. E2E ở nhóm này kiểm luồng giao diện; quy tắc nghiệp vụ đã có test integration ở nhóm E/F, e2e không thay chúng.

**Quy ước tên `file` (sau review đợt 9, R9-2):** ngoài `tests/`, mọi thuộc tính hoặc khóa tên `file` (`x.file`, `{ file }`, `x['file']`, `Reflect.get(x, 'file')`) bị ESLint từ chối, không có lối thoát (để chặn `sql.file` của postgres.js, R8-1; `eslint-disable` không có tác dụng, R8-2). Prop, field hay biến tách ra từ object phải đổi tên, ví dụ `upload`, `attachment`. Chuỗi `'file'` thường vẫn dùng được (`<input type="file">`, `form.get('file')`), `input.files` cũng vậy.

#### T035a. Nền an toàn quản trị (không UI)
Tách từ T035 theo thiết kế `P4-T035-design.md` (chủ dự án duyệt 2026-12-09, APPROVED G2 amend F1 2026-12-09 trên #6). Gồm việc 1-5 của thiết kế mục (e). Quyết định 2026-12-09: Q1 tách T035a/T035b; Q2 (A) R4-G2 phần route dùng DB chuyển sang T036; Q3 (A) T035b tạo `createBarberAction`/`renameBarberAction`; Q4 duyệt câu chữ và sửa threat model; Q5 mở rộng luật lint.
- **Mục tiêu:** dựng nền an toàn cho Server Action, chưa có trang nào: logger bỏ thông điệp lỗi Postgres, header bảo mật, bản giả `getActor` dùng `userId` UUID, luật lint chặn `src/app` vào hàm nội bộ, bọc `runAction()` ánh xạ `AppError` → `{ ok: false, code, status, message }`, helper đổi `FormData` sang input, thành phần thông báo lỗi `ActionError` có nút "Tải lại"/"Thử lại". Phải xong trước Server Action đầu tiên (`devLoginAction`, T035b).
- **Thứ tự việc con và commit** (thiết kế mục (e), nhóm 1):
  1. `fix(log)` R2-G4.
  2. `feat(config)` R2-G3 + R3-G1.
  3. `fix(auth)` getActor UUID.
  4. `chore(lint)` B-49 (mở rộng theo Q5) + B-08.
  5. `feat(admin)` `runAction` + helper form + `ActionError`.
- **Quyết định đã duyệt (chủ dự án, 2026-12-09), áp cho T035a-T041:**
  - Server Action trả `{ ok: true, data }` khi thành công và `{ ok: false, code, status, message }` khi lỗi. Plan chỉ định nghĩa dạng lỗi; dạng thành công trước đây là giả định của thiết kế mục (f), nay đã duyệt.
  - B-30 làm ở mức tối thiểu: Server Action không dựng `ctx`, bảo đảm bằng cấu trúc `runAction` (đúng hai đối số) và luật lint (cấm `server/db`, `server/test-hooks` trong `src/app`). Phương án mạnh ("`ctx.now` chỉ có tác dụng khi `TEST_HOOKS=1`") chạm `src/server/db/tx.ts`, ngoài phạm vi, không làm.
- **Việc 1. Logger, bổ sung sau review đợt 2 (chủ dự án, 2026-11-29), R2-G4:** `redact()` bỏ `message` của lỗi có SQLSTATE (lỗi Postgres), chỉ giữ SQLSTATE, tên ràng buộc/bảng (C1). Cách làm đã duyệt (thiết kế mục (d)), ở `src/server/log.ts` (`redact` của `Error`):
  - Lỗi có `name === 'PostgresError'` hoặc có `code` dạng 5 ký tự: bỏ `message` và `detail`, chỉ giữ `code`, `constraint`, `table`.
  - `DrizzleQueryError` cũng bỏ `message` (chứa chuỗi SQL kèm tham số).
  - `cause` tiếp tục không được ghi.
  - Test cùng ca `TM-14 logging a wrapped Postgres error …` ở `run-action.test.ts`: chuỗi mẫu trong `message` của lỗi Postgres không xuất hiện trong dòng log.
- **Việc 2. Header bảo mật, bổ sung sau review đợt 2 (R2-G3) và đợt 3 (R3-G1), chủ dự án 2026-11-29:**
  - R2-G3: header bảo mật trong `next.config.ts` (`headers()`): chống nhúng khung (`Content-Security-Policy: frame-ancestors 'none'` và `X-Frame-Options: DENY`), `X-Content-Type-Options: nosniff`, `Referrer-Policy` (ví dụ `strict-origin-when-cross-origin`), CSP cơ bản. Test: unit đọc cấu hình `headers()` của `next.config.ts` và kiểm đủ các header trên.
  - Cách làm đã duyệt (thiết kế mục (d)): `next.config.ts` chuyển sang dạng hàm `(phase) => config`, `headers()` cho `/:path*`. CSP: `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`. Chỉ ở `PHASE_DEVELOPMENT_SERVER` mới thêm `'unsafe-eval'` và `ws:` cho HMR; dựa vào `phase`, không dựa `NODE_ENV` (R2-1).
  - Tồn dư: `script-src` còn `'unsafe-inline'`, nên chống XSS dựa vào React escape và TM-08. Dùng nonce là điều kiện trước F3 (mục "Điều kiện trước khi mở đường gọi công khai (F3)"); threat model TM-08 đã ghi (sửa sau G2, TĐ-5).
  - R3-G1: ca tooling (unit, `tests/unit/tooling.test.ts`) kiểm `next.config.ts` không bật `experimental.allowDevelopmentBuild` (bật thì `next build` định nghĩa `NODE_ENV` là `development`, phá cơ chế chặn theo chế độ build, xem T014). Gọi config với mọi phase.
- **Việc 3. Bản giả `getActor` dùng `userId` UUID, bổ sung sau review đợt 5 và 6 (chủ dự án, 2026-11-29):**
  - Yêu cầu gốc: bản giả `getActor` phải sinh hoặc bắt buộc `userId` dạng UUID: cookie `dev_actor` không có `userId` UUID hợp lệ thì dùng một UUID cố định theo vai trò (và cơ sở với quản lý), hoặc từ chối (coi như chưa đăng nhập). Lý do: `service_audit.actor_user_id` là `uuid NOT NULL` (T007), giá trị hiện tại `dev:owner:all` làm mọi lần ghi nhật ký dịch vụ qua bản giả lỗi 22P02 → 500.
  - Cách làm đã duyệt (thiết kế mục (b)): `userId` có mà không phải UUID thì **từ chối (trả `null`)**, không âm thầm thay id khác. Thiếu `userId` thì owner dùng hằng `DEV_OWNER_USER_ID`; quản lý dùng UUID suy ra tất định từ `locationId` (băm SHA-1 bằng `node:crypto` kiểu UUID v5, không thêm dependency).
  - Cookie chỉ được đọc sau khi `devStubEnabled()` đúng; không đọc header, query hay trường form nào khác.
  - Test: unit `actor.test.ts` (cookie không có `userId`, `userId` không phải UUID). Ca integration ghi nhật ký dịch vụ bằng actor của bản giả cần Server Action thật nên nằm ở `admin-actions.test.ts` (T035b).
- **Việc 4. Luật lint: điều kiện bắt buộc từ B-49 (chủ dự án, 2026-12-09), mở rộng theo Q5, làm trước Server Action đầu tiên** (nguồn: `docs/reports/6-catalog/backlog.md` B-49, gồm review T030, T031, T032, T033):
  - Yêu cầu gốc B-49: chặn đường vào hàm nội bộ bằng luật `no-restricted-imports` trong `eslint.config.mjs` hoặc test quét `src/app/**` trong `tests/unit/tooling.test.ts`. Cấm import `src/server/catalog/internal` (mọi dạng đường dẫn, kể cả alias và tương đối). Cấm import hoặc xuất lại các tên mà `internal.ts` đang xuất: `loadScheduleData`, `eligibleBarbers`, `computeAvailability`, `possibleStarts`, `MAX_SCHEDULE_RANGE_DAYS` (và kiểu `DayRange`, `Interval`, `ScheduleData`). Kiểm ngược: thêm một import cấm vào một file mẫu trong `src/app/**` thì lint/test đỏ; ghi bằng chứng vào báo cáo task.
  - Đã chọn luật lint, không dùng test quét (thiết kế mục (c)): kiểm theo cây cú pháp, chạy trong `check.sh` và editor, `noInlineConfig` đã chặn `eslint-disable`.
  - Q5 (duyệt 2026-12-09): cấm thêm `server/db` và `server/test-hooks` trong `src/app`, để không dựng được `ctx`.
  - Cách làm: khối `files: ['src/app/**']` trong `eslint.config.mjs`, **lặp lại** pattern `tests/` của khối `src/**` (flat config ghi đè tùy chọn). Gồm: `regex` cấm mọi đường dẫn sâu `server[\\/]catalog[\\/]` (alias `@/` lẫn tương đối; `src/app` chỉ import barrel `@/server/catalog`); `importNames` cho các tên nội bộ ở trên; cấm `server/db`, `server/test-hooks`; `no-restricted-syntax` cho `ExportAllDeclaration` và `ExportNamedDeclaration[source]` (R6-G1: không xuất lại), lặp các selector `noDangerousHtml`, `unsafe`, `file`.
  - Giới hạn (đã ghi vào tồn dư TM-03, sửa sau G2, TĐ-5): `import()` động, `require`, và file trung gian ngoài `src/app` xuất lại tên nội bộ không bị bắt.
  - Ghi tồn dư TM-03 (Server Action đưa id từ client vào hàm nội bộ, bỏ qua `authorize`) vào hồ sơ G4.
  - B-08: thêm `playwright.config.ts` vào `ROOT_CONFIG_FILES` (`eslint.config.mjs`, dòng 24), để file cấu hình tạo ở T035b không vướng luật raw SQL.
- **Việc 5. `runAction()`, helper form, `ActionError`:**
  - Chữ ký (`src/app/(admin)/admin/_lib/run-action.ts`): `runAction<I, T>(op: string, fn: (actor: Actor | null, input: I) => Promise<T>, input: I): Promise<{ ok: true; data: T } | ErrorResult>`. Thân hàm gọi `fn(actor, input)` với đúng **hai** đối số.
  - R6-G1 (bổ sung sau review đợt 5 và 6, chủ dự án 2026-11-29): mỗi Server Action là **wrapper** gọi `fn(await getActor(), input)`; không bao giờ chuyển tiếp `ctx` (hay bất kỳ đối số thứ ba nào) từ client, vì `ctx` của lớp dịch vụ (client DB, `lockTimeoutMs`, `now`, `callTag`) chỉ do code server hoặc test dựng. Không re-export thẳng hàm của `src/server/catalog` trong file `'use server'`. Đề xuất test tooling quét file `'use server'` nay được thay bằng luật lint ở việc 4 (cấm xuất lại) và ca unit `runAction passes exactly two arguments to the service function`.
  - Theo B-49: `ctx` của lớp dịch vụ (`db`, `statementTimeoutMs`, `lockTimeoutMs`, `now`, `callTag`) không bao giờ dựng từ request, cookie hay dữ liệu client. Server Action chỉ truyền actor và input đã validate (bổ sung cho R6-G1; `now` chỉ dành cho test, GT-9).
  - Ánh xạ lỗi: `AppError` → `e.toResult()`; riêng `INTERNAL_ERROR` luôn dùng câu ở `ERROR_TABLE`. Theo B-49: mọi lỗi không phải `AppError` (ví dụ `RangeError`, lỗi lập trình ném từ kiểm `statementTimeoutMs`, lỗi Postgres thô) thành `INTERNAL_ERROR` chung (C1); thông báo gốc không tới client. Lỗi điều hướng của Next (`redirect`, `notFound`) được ném lại bằng `unstable_rethrow` trước khi ánh xạ.
  - Log (TM-14): một dòng `action.failed` gồm `{ op, code, sqlstate, constraint, table, errorName }` (lấy qua `findPgError`). Không có input, không có `message`/`detail` của lỗi Postgres hay `DrizzleQueryError`.
  - Helper `_lib/form.ts` đổi `FormData` sang input: giữ mọi khóa trừ khóa nội bộ `$ACTION_…` của Next (để zod `.strict()` bắt khóa lạ); khóa lặp → 422; `expectedVersion` dạng `/^[1-9][0-9]*$/` đổi sang number, còn lại giữ nguyên để `parseExpectedVersion` trả 400. Kết quả là object thường, nên lưu ý B-16 không phát sinh.
  - `ActionError`: lỗi `VERSION_CONFLICT`/`NOT_FOUND` có nút "Tải lại", `BUSY` có nút "Thử lại" (plan "Bảng mã lỗi"). Câu chữ đã duyệt (Q4).
- **Yêu cầu:** plan "Bảng mã lỗi" (hình thức trả về của Server Actions), QĐ-G2-1 (nút "Tải lại" ở `ActionError`), NFR-001 (câu chữ của `ActionError`), TM-03 (B-49), TM-05, TM-06 (R3-G1, bản giả `getActor`), TM-08 (CSP), TM-14, GA-11.
- **File chạm** (\* = file thiết kế mục (e) đánh dấu, chưa có trong "File chạm" cũ của T035):
  - Sửa: `src/server/log.ts`\*, `tests/unit/log.test.ts`\*, `next.config.ts`\*, `src/server/auth/actor.ts`\*, `tests/unit/auth/actor.test.ts`\*, `eslint.config.mjs`, `tests/unit/tooling.test.ts` (R3-G1, TM-03).
  - Mới: `tests/unit/next-config.test.ts`\*, `src/app/(admin)/admin/_lib/run-action.ts`, `src/app/(admin)/admin/_lib/form.ts`\*, `src/app/(admin)/admin/_components/ActionError.tsx`, `tests/unit/run-action.test.ts`.
  - Báo cáo task ở `docs/reports/6-catalog/`.
- **Test cần viết:**
  - unit `tests/unit/log.test.ts` › `R2-G4 redact drops message and detail of a Postgres error`.
  - unit `tests/unit/next-config.test.ts` › `R2-G3 headers() sets anti-framing, nosniff, referrer policy and CSP for every path` (phase build/start, không có `unsafe-eval`); `dev phase adds only unsafe-eval and ws:`.
  - unit `tooling.test.ts` › `R3-G1 next.config.ts never enables experimental.allowDevelopmentBuild`.
  - unit `tests/unit/auth/actor.test.ts`: sửa kỳ vọng `dev:…` cũ; thêm `cookie without userId → fixed UUID per role/location` và `non-UUID userId → null`.
  - Theo B-49 và Q5: unit `tooling.test.ts` › `TM-03 src/app never imports or re-exports catalog internal functions`. Probe `src/app/__lint_probe__.ts` với từng dạng cấm (alias, tương đối, `internal.ts`, `eligibility`, `import type`, `export {…} from`, `export *`, `server/db`, `server/test-hooks`): mỗi dạng phải đỏ; `import { renameBarber } from '@/server/catalog'` phải xanh. Đây là kiểm ngược đã nêu ở trên.
  - unit `run-action.test.ts` › `maps each AppError code to { ok:false, code, status, message }`; `unexpected error → generic Vietnamese message, logged without input body (TM-14)`; `raw DB error (23505 not mapped) never reaches the client as-is`; `TM-14 logging a wrapped Postgres error writes neither cause, message nor detail of the Postgres error` (ghi chú review T011 của chủ dự án: lỗi Postgres có thể chứa giá trị input; log chỉ ghi mã lỗi ứng dụng, SQLSTATE, tên ràng buộc/bảng, op, callTag; kiểm cả `INTERNAL_ERROR` bọc lỗi có `detail` chứa chuỗi mẫu, chuỗi đó không xuất hiện trong dòng log); theo B-49: `non-AppError (e.g. RangeError) → INTERNAL_ERROR with generic message, original message never reaches the client`; theo R6-G1: `runAction passes exactly two arguments to the service function`.
- **Tiêu chí xong:** DoD-T; bằng chứng kiểm ngược luật lint ghi trong báo cáo task; docs: báo cáo task ở `docs/reports/6-catalog/` (`docs/architecture.md` cập nhật ở T035b).
- **Phụ thuộc:** T014, T033 · **Độ lớn/rủi ro:** M / TB.

#### T035b. Khung giao diện quản trị, Playwright, smoke
Tách từ T035 theo thiết kế `P4-T035-design.md` (chủ dự án duyệt 2026-12-09, APPROVED G2 amend F1 2026-12-09 trên #6). Gồm việc 6-10 của thiết kế mục (e). Dạng trả của Server Action và mức làm B-30: xem "Quyết định đã duyệt" ở T035a.
- **Mục tiêu:** layout quản trị (điều hướng theo vai trò), trang chủ quản trị, trang đăng nhập giả `/admin/dev-login` (chỉ hiển thị khi bản giả bật, đặt cookie `dev_actor`); Server Action thật đầu tiên cho thợ; cấu hình Playwright (`webServer` chạy `next dev` với DB e2e đã migrate, seed), helper e2e; smoke R3-G2, R5-G8; cập nhật `docs/architecture.md`.
- **Thứ tự việc con và commit** (thiết kế mục (e), nhóm 2):
  6. Layout, trang chủ quản trị, dev-login.
  7. Action thật đầu tiên + `admin-actions.test.ts`.
  8. Playwright + e2e + `test:e2e`.
  9. Smoke R3-G2, R5-G8.
  10. `docs/architecture.md` + báo cáo task.
- **Việc 6. Layout, trang chủ, dev-login** (thiết kế mục (a)):
  - `dev-login/page.tsx`: dòng đầu `if (!devStubEnabled()) notFound()` (404, không gợi ý gì).
  - `dev-login/actions.ts` (`'use server'`): `devLoginAction(formData)` kiểm lại `devStubEnabled()` trước mọi việc (sai → `notFound()`), parse bằng zod (vai trò, tên hiển thị, `locationId` UUID với quản lý), rồi đặt cookie `dev_actor` (`httpOnly`, `sameSite: 'lax'`, `path: '/'`, không `maxAge`), luôn ghi `userId` tường minh. `devLogoutAction` xóa cookie, cùng điều kiện. Trang và action đều tự kiểm, vì action gọi được bằng id mà không cần render trang (tồn dư TM-06, sửa sau G2, TĐ-5).
  - Câu chữ đã duyệt (Q4, 2026-12-09):
    - Điều hướng: "Tổng quan", "Cơ sở", "Dịch vụ", "Nhật ký", "Thợ", "Giờ mở cửa", "Ca làm việc", "Ngày nghỉ", "Lịch tuần", "Đăng xuất".
    - Đầu trang: "Xin chào, {tên hiển thị}", "Chủ thương hiệu", "Quản lý cơ sở".
    - Chưa đăng nhập: "Vui lòng đăng nhập"; ở dev thêm liên kết "Đăng nhập thử".
    - Trang dev-login: "Đăng nhập thử (chỉ dùng khi phát triển)", "Vai trò", "Tên hiển thị", "Mã cơ sở", nút "Đăng nhập thử". Lỗi: "Mã cơ sở không hợp lệ".
  - Menu liệt kê đủ mục, nhưng trang của từng mục chỉ có từ T036-T041 (tạm thời 404).
- **Việc 7. Server Action thật đầu tiên (Q3 (A), 2026-12-09):** `src/app/(admin)/admin/barbers/actions.ts` với `createBarberAction` và `renameBarberAction`, đi qua `runAction`, chưa có UI (T038 thêm UI). Dùng cho bốn ca `admin-actions.test.ts` và để luật B-49 được thử trên action thật. Id và `expectedVersion` đi bằng hidden input (GT-13).
- **Việc 8. Playwright:**
  - **Ghi chú chủ dự án (2026-11-29, sửa sau review đợt 2, R2-1), áp cho T035b-T042:** `webServer` của Playwright chạy `next dev` với `NODE_ENV=development` và `AUTH_DEV_STUB=1`, vì bản build production (`next build` rồi `next start`) luôn chặn cờ dev/test theo chế độ build, bất kể `NODE_ENV` lúc chạy (`next start` giữ `NODE_ENV` có sẵn nên không dựa vào nó; xem T014); không nới allowlist `NODE_ENV`. Bước e2e ở CI (T003) đặt `AUTH_DEV_STUB=1` và cũng chạy trên `next dev`.
  - Không thêm dependency: `@playwright/test` đã có. Trình duyệt chromium tải bằng `npx playwright install` (local chạy một lần; CI đã có). Không chạm `.github/workflows/ci.yml`.
  - `playwright.config.ts` đã nằm trong `ROOT_CONFIG_FILES` từ T035a (B-08).
- **Việc 9. Smoke, bổ sung sau review đợt 3 (R3-G2) và đợt 4-6 (R4-G2, R5-G8), chủ dự án 2026-11-29:**
  - R3-G2: smoke TH-1 quét `.next/server/**` sau `next build`: khi đã có route dùng `getActor`/`testHooks`, trong mọi bản bundle của hàm `isProductionBuild` không còn biểu thức `process.env.NODE_ENV` chưa được thay (mới chỉ chứng minh trong chunk instrumentation).
  - Cách làm R3-G2 (thiết kế mục (a)): quét `.next/server/**/*.js` (bỏ `.map`, `.nft.json`). Mọi file chứa chuỗi đánh dấu của mã server (`AUTH_DEV_STUB`, `TEST_HOOKS`, `dev_actor`, `DATABASE_URL is not set`) không được còn `process.env.NODE_ENV`, `process.env["NODE_ENV"]`, `process.env['NODE_ENV']`. Ca chống rỗng: `dev_actor` phải có ở ít nhất một chunk **khác** chunk instrumentation, nếu không thì đỏ.
  - R5-G8: xem lại ca R4-G2. `DATABASE_URL` trỏ cổng 1 thì `DATABASE_URL` đã đặt, nên nhánh rơi về chuỗi local mặc định không thể xảy ra và phép chứng minh "không bao giờ kết nối `localhost:5432`" không có ý nghĩa. Thiết kế lại để ca đó thực sự đi qua chỗ có thể rơi về chuỗi local, và ghi rõ cách đã chọn trong báo cáo task.
  - Cách đã chọn (thiết kế mục (a)): chứng minh trên bundle cộng một ca khởi động, không dùng listener ở `127.0.0.1:5432`. Nhánh rơi về chuỗi local chỉ có một cửa là `allowsLocalDefaults()`, tắt khi `isProductionBuild()` là hằng `true`; quét R3-G2 phủ mọi bản sao của `resolveDatabaseUrl` (đánh dấu bằng `DATABASE_URL is not set`), nên chứng minh cửa này đóng ở mọi chunk. Ca khởi động chạy trên bản sao trong chunk instrumentation, với `NODE_ENV` nằm trong allowlist.
  - R4-G2: phần "chứng minh không bao giờ kết nối `localhost:5432`" do R3-G2 + R5-G8 ở trên đảm nhận. Phần "gọi route dùng DB, cổng đóng → 500" chuyển sang T036 (Q2 (A), 2026-12-09).
- **Việc 10.** Cập nhật `docs/architecture.md` (Server Action wrapper, trang đăng nhập giả chỉ ở dev) nếu chưa có; báo cáo task ghi cách chứng minh R3-G2/R5-G8 đã chọn.
- **Yêu cầu:** NFR-001, NFR-004, FR-016 (1)(3) (giao diện, gọi thẳng Server Action), FR-004 (3), NFR-002 (gọi thẳng Server Action), QĐ-G2-1, TM-05, TM-06 (dev-login, R3-G2), TM-09 (chỉ Server Actions, không mở route handler ghi), GA-11.
- **File chạm** (\* = file thiết kế mục (e) đánh dấu, chưa có trong "File chạm" cũ của T035):
  - Sửa: `src/app/(admin)/admin/layout.tsx`, `package.json` (script `test:e2e`), `tests/unit/tooling.test.ts` (P5), `tests/smoke/th1-prod-start.mjs`\*, `docs/architecture.md`.
  - Mới: `src/app/(admin)/admin/page.tsx`, `src/app/(admin)/admin/dev-login/page.tsx`, `src/app/(admin)/admin/dev-login/actions.ts`\*, `src/app/(admin)/admin/barbers/actions.ts`\* (Q3 (A)), `playwright.config.ts`, `tests/e2e/global-setup.ts`, `tests/e2e/helpers.ts`, `tests/e2e/admin-shell.spec.ts`, `tests/integration/admin-actions.test.ts`.
  - Báo cáo task ở `docs/reports/6-catalog/`.
- **Test cần viết:**
  - integration `tests/integration/admin-actions.test.ts` (Postgres thật, vì kiểm quyền cần tra `location_id` ở DB; khung, mỗi màn hình ở T036-T041 thêm dòng): gọi trực tiếp hàm Server Action như hàm async với `FormData` giả mạo, `vi.mock('next/headers')` cho cookie và `vi.mock('next/cache')` cho `revalidatePath` (không cần dependency mới) › `FR-016 (3) no dev_actor cookie → { ok:false, code:'UNAUTHENTICATED', status:401 }`; `FR-016 (1) manager B1 cookie + barberId of B2 → 403`; `FR-004 (3) extra locationId field → 422`; `missing expectedVersion field → 400 VERSION_REQUIRED`. Bốn ca chạy trên `createBarberAction`/`renameBarberAction` (Q3 (A)). Đây là lớp kiểm "gửi thẳng tới Server Action" ổn định, không phụ thuộc định dạng giao thức nội bộ của Next.js (thay phần phát lại request ở T042).
  - integration `admin-actions.test.ts` (từ việc 3 của T035a) › `dev stub actor writes service_audit (actor_user_id is a UUID)`.
  - unit `tests/unit/tooling.test.ts` (bổ sung) › `P5 package.json defines test:e2e` (cùng lý do với `test:smoke` ở T014).
  - **Điều kiện để test được (áp cho T036-T041):** id thực thể và `expectedVersion` đi trong form dưới dạng `<input type="hidden">` (có trong `FormData`), không truyền qua `action.bind(...)`. Nhờ vậy e2e ở T042 sửa được giá trị trong DOM để giả mạo yêu cầu bằng chính cơ chế gửi của Next.js.
  - e2e `admin-shell.spec.ts` › `FR-016 (3) without dev login, admin shows "Vui lòng đăng nhập"`; `owner sees all menu items; manager does not see "Cơ sở", "Dịch vụ" management or "Nhật ký"`; `NFR-001 shell labels are Vietnamese`.
  - smoke `tests/smoke/th1-prod-start.mjs` › `R3-G2 every server chunk that holds the dev stub, test hooks or DB config has process.env.NODE_ENV replaced`; `R5-G8 production build with NODE_ENV=development (and test) without DATABASE_URL exits with non-zero code`.
- **Tiêu chí xong:** DoD-T; `npm run test:e2e` xanh local; `npm run test:smoke` xanh; docs: cập nhật `docs/architecture.md` (Server Action wrapper, trang đăng nhập giả chỉ ở dev) nếu chưa có; báo cáo task ghi cách chứng minh R3-G2/R5-G8.
- **Phụ thuộc:** T035a · **Độ lớn/rủi ro:** M / TB. Ghi chú review kiểm thử (từ T035): thêm file `admin-actions.test.ts` (khung + 4 ca) và một ca tooling; vẫn M.

#### T036. Màn hình cơ sở
- **Mục tiêu:** danh sách, tạo, sửa, ngừng/kích hoạt lại, xóa cơ sở (chỉ owner).
- **Yêu cầu:** FR-001 (1)(2)(3)(5), FR-006 (1), FR-007 (2), NFR-001, QĐ-G2-1, FR-016 (2) (giao diện).
- **Chuyển từ T035: R4-G2 phần route dùng DB** (quyết định chủ dự án 2026-12-09, Q2 (A); APPROVED G2 amend F1 2026-12-09 trên #6; thiết kế `P4-T035-design.md` mục (a)): T036 có route dùng DB đầu tiên, nên làm ca smoke TH-1: `next start` bản build với `NODE_ENV=development` và `DATABASE_URL` hợp lệ cú pháp nhưng trỏ cổng đóng (ví dụ `127.0.0.1:1`); gọi route dùng DB → `INTERNAL_ERROR` (500, thông báo chung, C1). Phần "không bao giờ kết nối chuỗi local mặc định `localhost:5432`" đã chứng minh ở T035b (R3-G2 + R5-G8), không làm lại. Ghi cách làm vào báo cáo task.
  - Câu hỏi mở: trong bản build production, `getActor()` luôn trả `null`, nên route quản trị có thể trả 401 trước khi chạm DB. Trước khi viết ca này, xác nhận route được gọi thật sự tới DB (hoặc chọn route khác) và báo lại nếu không làm được.
- **File chạm:** `src/app/(admin)/admin/locations/**`, `tests/e2e/locations.spec.ts`, `tests/smoke/th1-prod-start.mjs` (R4-G2).
- **Test cần viết (e2e):** `FR-001 (1) create "Cơ sở Quận 1" appears active`; `FR-001 (2) duplicate name shows "đã tồn tại"`; `FR-001 (3) missing field message names the field`; `FR-001 (5) invalid phone message`; `FR-006 (1) deactivated location shows "Ngừng hoạt động" badge`; `FR-007 (2) delete with barber shows "phải xóa thợ trước"`; `QĐ-G2-1 two browser contexts edit the same location: second save shows "Dữ liệu đã bị người khác thay đổi, vui lòng tải lại" with "Tải lại" button`.
- **Test cần viết (smoke, R4-G2):** `R4-G2 production build, DATABASE_URL to a closed port: a DB route returns 500 with the generic message`.
- **Tiêu chí xong:** DoD-T; `npm run test:e2e` xanh; `npm run test:smoke` xanh; docs: báo cáo task ghi cách làm R4-G2.
- **Phụ thuộc:** T035b · **Độ lớn/rủi ro:** M / thấp.

#### T037. Màn hình dịch vụ và nhật ký
- **Mục tiêu:** danh sách (owner và manager xem), tạo/sửa/ngừng/kích hoạt/xóa (owner), trang nhật ký của dịch vụ (owner).
- **Yêu cầu:** FR-002 (1)(4)(5), FR-003 (1)(3), G-11, NFR-001 (giá, ngày giờ), FR-016 (2).
- **File chạm:** `src/app/(admin)/admin/services/**`, `tests/e2e/services.spec.ts`.
- **Bổ sung sau review đợt 7 (chủ dự án, 2026-11-29):**
  - R7-G2: `description` lưu xuống dòng thật (LF). Hiển thị bằng CSS `white-space: pre-line` trên phần tử chứa văn bản React thường; không dùng `dangerouslySetInnerHTML`, không thay `\n` bằng `<br>` qua HTML.
  - Nhật ký: `service_audit.changes[].field` lưu khóa theo tên cột (`name`, `description`, `duration_min`, `price_vnd`), không lưu nhãn. Màn nhật ký đổi khóa → nhãn bằng `serviceAuditFieldLabel` / `SERVICE_AUDIT_FIELD_LABELS` (`src/lib/service-audit.ts`): `name` → "Tên", `description` → "Mô tả", `duration_min` → "Thời lượng", `price_vnd` → "Giá"; khóa lạ hiện nguyên văn. Giá trị lưu thô (đồng, phút), định dạng khi hiển thị (`formatPrice`, "N phút").
  - Form sửa dịch vụ luôn gửi khóa `description` (rỗng khi không có mô tả), theo R7-3.
- **Bổ sung sau review đợt 8 (chủ dự án, 2026-11-29):**
  - `listServices` trả danh sách đã sắp bằng `compareVi` (`Intl.Collator('vi')`, GA-10); giao diện giữ nguyên thứ tự server trả, không sắp lại (R9-G5). DB chỉ cắt 500 dòng theo `ORDER BY name_key, id` (R7-G3, R8-G3) rồi server mới sắp. `Intl.Collator('vi')` chỉ dùng ở giao diện cho danh sách không do server sắp (nếu có).
  - Câu "Thiếu trường mô tả (gửi rỗng nếu không có mô tả)" (`SERVICE_MESSAGES.descriptionRequired`, R7-3) đã được chủ dự án duyệt; form luôn gửi khóa `description` nên người dùng bình thường không gặp câu này.
- **Test cần viết (e2e):** `FR-002 (1) shows "30 phút", "100.000 đ"`; `FR-002 (4) duration 45 shows the 30-240 message`; `FR-003 (1) price change appears in audit with actor name, dd/mm/yyyy HH:mm, "Giá", "100.000 đ" → "120.000 đ"`; `FR-003 (3) manager has no audit link and direct URL shows "Bạn không có quyền thực hiện thao tác này"`; `G-11 manager sees service list read-only`.
- **Tiêu chí xong:** DoD-T; `npm run test:e2e` xanh; docs: không cần.
- **Phụ thuộc:** T035b · **Độ lớn/rủi ro:** M / thấp.

#### T038. Màn hình thợ và gán dịch vụ
- **Mục tiêu:** danh sách thợ theo cơ sở (manager: cơ sở mình), tạo/đổi tên/ngừng/kích hoạt/xóa; ô chọn dịch vụ (chỉ dịch vụ đang hoạt động được chọn thêm).
- **Yêu cầu:** FR-004 (1)(4), FR-005 (1)(3), FR-006 (5), FR-016 (1) (giao diện), NFR-001.
- **File chạm:** `src/app/(admin)/admin/barbers/**`, `tests/e2e/barbers.spec.ts`.
- **Test cần viết (e2e):** `FR-004 (1) create "Minh" in B`; `FR-004 (4) "minh" duplicate message`; `FR-005 (1) tick "Uốn" and save`; `FR-005 (3) inactive service cannot be ticked`; `FR-016 (1) manager of B1 sees only B1 barbers`.
- **Tiêu chí xong:** DoD-T; `npm run test:e2e` xanh; docs: không cần.
- **Phụ thuộc:** T036, T037 · **Độ lớn/rủi ro:** M / thấp.

#### T039. Màn hình giờ mở cửa và ngày nghỉ cơ sở
- **Mục tiêu:** một màn hình theo cơ sở: giờ từng thứ (đóng cửa / một khoảng), danh sách ca vướng khi đổi giờ (D19), thêm/sửa/xóa ngày nghỉ cơ sở kèm lý do.
- **Yêu cầu:** FR-008 (1)(6)(9), FR-011 (1)(4), G-6, G-9, NFR-001, plan mục Giao diện (nhãn "Mẫu tuần, Thứ Hai", "14/12/2026").
- **File chạm:** `src/app/(admin)/admin/locations/[id]/hours/**`, `tests/e2e/opening-hours.spec.ts`.
- **Test cần viết (e2e):** `FR-008 (1) set Monday 08:00-20:00, Sunday closed`; `FR-008 (6)(9) narrowing shows one message listing shifts of two barbers sorted by name, labels "Mẫu tuần, Thứ Hai" and a dd/mm/yyyy date`; `FR-011 (1) add closure with reason "sửa điện" shown to staff`; `FR-011 (4) past date cannot be chosen and server rejects`.
- **Tiêu chí xong:** DoD-T; `npm run test:e2e` xanh; docs: không cần.
- **Phụ thuộc:** T036 · **Độ lớn/rủi ro:** M / thấp.

#### T040. Màn hình lịch của thợ
- **Mục tiêu:** chỉnh mẫu tuần từng thứ (nhiều ca), ngoại lệ theo ngày, ngày nghỉ thợ; dùng chung `barber.schedule_version`.
- **Yêu cầu:** FR-009 (2)(4), FR-010 (2)(4), FR-011 (3), RP-10/VC-10 (thông báo tải lại), NFR-001.
- **File chạm:** `src/app/(admin)/admin/barbers/[id]/schedule/**`, `tests/e2e/barber-schedule.spec.ts`.
- **Test cần viết (e2e):** `FR-009 (2) exception for a Tuesday replaces template that day`; `FR-009 (4) saving exception without shifts shows error`; `FR-010 (2) overlapping shifts show "trùng ca"`; `FR-010 (4) shift outside hours shows the opening hours`; `FR-011 (3) add barber time off range`; `VC-10 two contexts editing different dates: second gets "Tải lại"`.
- **Tiêu chí xong:** DoD-T; `npm run test:e2e` xanh; docs: không cần.
- **Phụ thuộc:** T038, T039 · **Độ lớn/rủi ro:** M / thấp.

#### T041. Màn hình lịch tuần
- **Mục tiêu:** lịch tuần của cơ sở và của từng thợ; chuyển tuần trước/sau; ngày có ngoại lệ có nhãn "Ngoại lệ" và kiểu hiển thị khác; ngày nghỉ hiển thị rõ.
- **Yêu cầu:** FR-012 (1)(2), NFR-003 (1), NFR-001, plan mục Giao diện.
- **File chạm:** `src/app/(admin)/admin/schedule/**`, `tests/e2e/week-schedule.spec.ts`.
- **Test cần viết (e2e):** `FR-012 (1) location week shows shifts and time off per barber/day`; `FR-012 (2) navigating forward reaches the week containing day 30`; `exception day shows "Ngoại lệ"`; `NFR-003 (1) with timezoneId 'UTC' and 'Asia/Ho_Chi_Minh', shift 09:00-17:00 on 08/12/2026 renders identically` (hai project Playwright).
- **Tiêu chí xong:** DoD-T; `npm run test:e2e` xanh; docs: không cần.
- **Phụ thuộc:** T040 · **Độ lớn/rủi ro:** M / thấp.

### H. E2E, hiệu năng, tài liệu

#### T042. E2E xuyên suốt và yêu cầu giả mạo
- **Mục tiêu:** một luồng nhập liệu ban đầu đầy đủ; gửi thẳng Server Action với dữ liệu/quyền giả mạo; rà chuỗi hiển thị.
- **Yêu cầu:** NFR-002 (gửi thẳng tới máy chủ qua endpoint), FR-016 (1)(3)(5) (kể cả gửi thẳng), FR-004 (3) (gửi thẳng), NFR-001 (1), NFR-004, R6 của spec, QĐ-G2-1. (NFR-003 (1) kiểm ở T041.)
- **File chạm:** `tests/e2e/onboarding.spec.ts`, `tests/e2e/forged-requests.spec.ts`, `tests/e2e/vietnamese-strings.spec.ts`.
- **Test cần viết (e2e):** `R6 onboarding: create location → hours → service → barber → assign → template → week view shows it, then service appears in publicCatalog`; `NFR-001 (1) visible text on main screens contains no English UI words from a denylist` (ngoài dữ liệu người dùng); `FR-016 (5) after adding a closure with reason "sửa điện", the HTML of every public route (hiện là "/") does not contain "sửa điện"`; chụp màn hình chính đính kèm cho rà tay ở G4.
- **Yêu cầu giả mạo (đổi cách làm ở review kiểm thử):** **không** bắt lại rồi phát lại request Server Action thô (header `Next-Action`, id action đổi theo bản build, định dạng payload/router state là nội bộ của Next.js, dễ vỡ khi nâng phiên bản). Thay bằng **sửa DOM rồi gửi bằng chính form thật**, để Next.js tự mã hóa request:
  - `FR-016 (1) manager of B1 opens a B1 barber form, page.evaluate sets hidden barberId to a B2 barber id, submits → "Bạn không có quyền thực hiện thao tác này", B2 barber unchanged (kiểm bằng truy vấn DB của helper e2e)`.
  - `FR-016 (3) owner opens a form, context.clearCookies(), submits → "Vui lòng đăng nhập", DB unchanged`.
  - `FR-004 (3) page.evaluate appends <input name="locationId" value=B2> to the rename form, submits → validation error, barber still in B1`.
  - `QĐ-G2-1 hidden expectedVersion removed from the form → "Thiếu thông tin phiên bản dữ liệu, vui lòng tải lại trang", DB unchanged`.
  - Phạm vi bằng chứng NFR-002 "gửi thẳng tới máy chủ": tuyến chính là integration gọi thẳng lớp dịch vụ (T013b, T033) và integration gọi thẳng hàm Server Action (`admin-actions.test.ts`, T035b); các ca e2e trên chỉ chứng minh đường HTTP thật cũng chặn, không thay hai lớp kia.
- **Tiêu chí xong:** DoD-T; `npm run test:e2e` xanh; docs: không cần.
- **Phụ thuộc:** T041 · **Độ lớn/rủi ro:** M / thấp-TB (đã bỏ phần phát lại request thô; còn phụ thuộc quy ước hidden input ở T035b).

#### T043. Đo NFR-005
- **Mục tiêu:** sinh dữ liệu mẫu theo A1 (3 cơ sở, 4 thợ/cơ sở, mỗi thợ có mẫu tuần, vài ngoại lệ và ngày nghỉ trong 30 ngày); bộ đo 100 lần mỗi loại: đọc danh mục (`publicCatalog`, danh sách quản trị), tính khả dụng và mốc khả dĩ của mọi thợ một cơ sở cho 30 ngày, lưu thay đổi gồm `setOpeningHours` có kiểm D19; báo p50/p95.
- **Cách đo (quyết định G3 cho QT-1):** script đo **gọi thẳng lớp dịch vụ** (`src/server/catalog`) với `Actor` owner tạo trong script, **không qua giao diện và không qua đăng nhập** (không dùng `AUTH_DEV_STUB`, không dev-login, không HTTP). Chạy hai lần với cùng bộ đo: (1) DB local; (2) **DB staging**, chuỗi kết nối do chủ dự án cung cấp qua biến môi trường lúc chạy (không ghi vào file, không in ra log, không commit). Agent không tự dựng staging. Script seed chỉ chạy trên DB rỗng hoặc DB có tiền tố/đánh dấu dữ liệu perf, và từ chối chạy khi thiếu cờ xác nhận rõ ràng để tránh ghi nhầm DB.
- **Yêu cầu:** NFR-005, D13, G-4, RP-4.
- **File chạm:** `tests/perf/seed-a1.ts`, `tests/perf/nfr005.perf.ts` (Vitest, chạy riêng bằng `npm run test:perf`, đọc chuỗi kết nối từ biến môi trường, không đưa vào `check.sh`), `package.json` (script `test:perf`), `docs/reports/6-catalog/nfr-005-perf.md`.
- **Test cần viết (perf):** `NFR-005 p95 < 1000 ms for catalog read`; `NFR-005 p95 < 1000 ms for 30-day availability of all barbers of one location`; `NFR-005 p95 < 1000 ms for setOpeningHours incl. D19 check`.
- **Tiêu chí xong:** DoD-T; kết quả đo local và đo trên DB staging ghi ở báo cáo (ghi rõ đo ở lớp dịch vụ, không gồm thời gian render và mạng tới trình duyệt; có lần đo đầu tiên sau khi DB staging nghỉ để thấy RP-4); docs: báo cáo ở `docs/reports/6-catalog/`.
- **Phụ thuộc:** T031, T023 · **Độ lớn/rủi ro:** M / TB (RP-4 chỉ thấy được trên Neon).

#### T044. Cập nhật tài liệu (giao agent `tech-writer`)
- **Mục tiêu:** điền mục "Lệnh" trong `CLAUDE.md` (cài đặt, `docker compose up -d`, `npm run db:migrate`, `npm run dev`, `test:e2e`, `test:smoke`, `test:perf`); `CLAUDE.md` cho module `src/server/catalog/` và `src/server/db/` theo `docs/templates/module-CLAUDE.md` (quy tắc: mọi hàm ghi qua `defineWriteOp` + `withLocationLock`, thêm dòng vào `cases.ts`); bỏ dòng "chưa có code" ở `docs/architecture.md`, cập nhật trạng thái; bổ sung glossary nếu còn thiếu.
- **Yêu cầu:** DoD "Tài liệu đã cập nhật"; ADR-0001 "Việc phải làm thêm" (điền mục "Lệnh"); RP-2 (quy tắc module nhắc helper bắt buộc).
- **File chạm:** `CLAUDE.md` (chỉ mục "Lệnh"), `src/server/catalog/CLAUDE.md`, `src/server/db/CLAUDE.md`, `docs/architecture.md`, `docs/glossary.md`.
- **Test cần viết:** không có test code. Kiểm chứng: làm theo mục "Lệnh" trên máy sạch (clone mới) thì `bash scripts/check.sh` xanh.
- **Tiêu chí xong:** DoD-T; docs: chính là task này.
- **Phụ thuộc:** T042, T043 · **Độ lớn/rủi ro:** S / thấp.

## Giả định
Phương án đơn giản nhất cho các điểm nhỏ; chủ dự án duyệt cùng G3.

| ID | Giả định |
| --- | --- |
| GT-1 | **Nhánh và commit:** mọi task commit trên `feat/6-catalog` (đúng quy tắc "mỗi issue một nhánh" của `CLAUDE.md`), mỗi task một commit nhỏ ghi ID task. Không tạo nhánh con. **Quyết định G3:** một PR nháp duy nhất `feat/6-catalog` → `main` mở ngay sau T003; các commit sau đẩy lên cùng PR; chuyển "ready for review" ở G4; chỉ chủ dự án merge. Không mở PR nháp riêng theo mốc A..H. |
| GT-2 | GA-6 nói "sửa ngày nghỉ = xóa + thêm trong một giao dịch". Bảng API của plan chỉ có `add`/`delete`, nên thêm hai hàm `updateLocationClosure`, `updateBarberTimeOff` làm đúng việc đó (T027, T028) và đưa vào danh mục VC-14 (T033). Không đổi quy tắc nào của plan. (sửa sau G2, TĐ-4: hai hàm này nay theo GA-6 đã sửa: giữ ngày bắt đầu thì sửa tại chỗ, đổi ngày bắt đầu thì xóa + thêm; trả thêm `id`.) |
| GT-3 | Không cài `drizzle-kit` (ADR-0001 cho phép bỏ): migration là file SQL viết tay `NNNN_*.up.sql`/`.down.sql`, chạy bằng `scripts/migrate.mjs` dùng `postgres`; `schema.ts` của Drizzle viết tay khớp SQL. |
| GT-4 | Không cài `tsx`: script ngoài `src/` viết `.mjs`; code TypeScript chạy qua Next.js và Vitest. |
| GT-5 | `scripts/check.sh` chạy lint, typecheck, unit và integration (cần Docker Postgres local). Test đồng thời trong integration lặp **5 lần** ở chế độ mặc định (hook Stop) và **50 lần** với `check.sh --full`; CI gọi `check.sh --full` (T003). Ngân sách `check.sh` mặc định tối đa 2 phút (quyết định G3, QT-3). E2E (`test:e2e`), smoke TH-1 (`test:smoke`) chạy ở CI qua bước thêm ở T003 và chạy tay trước G4; perf (`test:perf`) chạy tay. Lý do: hook Stop gọi `check.sh` sau mỗi lượt, build Next.js mỗi lần quá chậm. Test integration thiếu DB thì **đỏ**, không tự bỏ qua. |
| GT-6 | Bản giả `getActor()` đọc cookie `dev_actor` (vai trò, `locationId`, tên) do trang `/admin/dev-login` đặt; trang và cookie chỉ có tác dụng khi `NODE_ENV ∈ {development, test}` (allowlist, so khớp chính xác) và `AUTH_DEV_STUB=1`. E2E chạy trên `next dev` vì bản build production luôn bị `assertSafeRuntimeConfig` chặn theo chế độ build, bất kể `NODE_ENV` lúc chạy (`next start` giữ `NODE_ENV` có sẵn, R2-1, T014); trong bản build production `getActor()` luôn trả `null`. |
| GT-7 | F1 không làm trang khách (plan cho phép "chỉ cung cấp hàm đọc"). FR-016 (5) kiểm trên kết quả `publicCatalog` (T031) và trang chủ giữ chỗ không hiện dữ liệu danh mục (T014). |
| GT-8 | Mỗi file test integration dùng một DB nhân bản từ DB mẫu đã migrate (`CREATE DATABASE ... TEMPLATE`), để không phải `TRUNCATE` (trigger nhật ký chặn `TRUNCATE`) và để test song song không giẫm nhau. |
| GT-9 | "Hôm nay" luôn tính ở DB; test giả lập thời điểm bằng `ctx.now` do code test truyền vào lớp dịch vụ, không bao giờ lấy từ input người dùng. Đây không phải móc test nên chạy được ở mọi môi trường nhưng Server Actions không bao giờ đặt nó. |
| GT-10 | Role `app_migrator`/`app_runtime` ở local và CI do globalSetup tạo; ở môi trường thật do chủ dự án/`release-engineer` tạo (P6), ghi trong `migrations/README.md`. |
| GT-11 | Image Docker `postgres:17` (chính thức) dùng ở local (T004) và CI (T003) được coi là một phần của ADR-0001 ("Docker local", "service container"), không xin phép riêng ngoài T003. |
| GT-12 | (Review kiểm thử) D19 tính cả ca của **thợ đang ngừng** thuộc cơ sở: spec không loại họ, và ca của họ có lại tác dụng khi kích hoạt lại (FR-006 (6)), nên để chúng nằm ngoài giờ mở cửa sẽ phá bất biến "không ca nào ngoài giờ mở cửa". Kiểm ở T023. |
| GT-13 | (Review kiểm thử) Form quản trị truyền id thực thể và `expectedVersion` bằng hidden input, không qua `action.bind`, để test giả mạo ở T042 và test gọi thẳng Server Action ở T035b làm được mà không phụ thuộc giao thức nội bộ của Next.js. |
| GT-14 | (Review kiểm thử, sửa theo quyết định G3 cho QT-3) Test đồng thời nằm trong `npm test`, tức luôn chạy trong `check.sh` và CI, không tách ra lệnh riêng. Số lần lặp do `check.sh` đặt qua `CONCURRENCY_RUNS`: **5** mặc định, **50** ở `--full` và CI; chỉ nhận hai giá trị này; không đặt thì 50. Không có cờ bỏ qua hay giảm dưới 5. Ngân sách: `check.sh` mặc định tối đa 2 phút; ở `--full` mỗi test 50x khoảng 5-15 s (barrier + độ trễ ≤ 50 ms). Đo thật ở T025; vượt ngân sách thì báo lại. |

## Câu hỏi mở
Quyết định của chủ dự án ở review G3 (2026-11-29), đã áp vào các task nêu trong ngoặc:
- **QT-1:** T043 đo bằng script gọi lớp dịch vụ trên DB staging, không qua giao diện đăng nhập (T043).
- **QT-3:** `check.sh` mặc định chạy 5 lần mỗi cặp; 50 lần chỉ ở CI và `check.sh --full`; ngân sách `check.sh` mặc định tối đa 2 phút (quy ước test đồng thời mục 7, GT-5, GT-14, T002, T003, T011b, T014, T025).
- **QT-4:** móc `skipVersionCheck` chỉ bỏ so version và khóa hàng `barber`, không được đụng `withLocationLock`; móc vẫn nằm sau TH-1 (T025).
- **GT-1:** một PR nháp mở sau T003 (quy ước chung, GT-1, T003).
- **QT-2:** đã quyết ở T001 (chủ dự án cho phép cài các gói khi duyệt T001) (sửa câu chữ 2026-12-09, B-60).
- Ngoài ra: tách T011 → T011b + T011, T013 → T013 + T013b; T034 sửa thẳng working tree rồi khôi phục bằng bản sao lưu (ban đầu ghi `git checkout -- <file>`, đổi theo C8, B-60); T004 ghi tiền đề Docker Desktop và Node >= 24.

Bảng dưới giữ nguyên câu hỏi gốc để truy vết.

| ID | Câu hỏi | Vì sao khó đảo ngược / cần chủ dự án | Đề xuất |
| --- | --- | --- | --- |
| QT-1 | **NFR-005 đo "trên staging"**: staging (Render Free + nhánh Neon) chưa có và việc dựng/triển khai là của P6 (`release-engineer`, chủ dự án duyệt). Có chấp nhận T043 đo ở local trong P4, còn lần đo staging làm khi staging sẵn sàng (trước G4 hoặc ở P5) không? | Tiêu chí NFR-005 ghi rõ staging; RP-4 (cold start Neon) chỉ thấy được trên Neon. Không đo staging thì G4 thiếu bằng chứng | Đo local ở T043; chủ dự án cho phép dựng staging không công khai (đúng NFR-008) trước G4 để chạy lại cùng bộ đo |
| QT-2 | **Gói ngoài danh sách ADR-0001** ở T001: `@types/node`, `@types/react`, `@types/react-dom`, `typescript-eslint`, `@eslint/js`. Có đồng ý không? | Thiếu chúng thì không typecheck/lint được TSX (luật TM-08); thay thế bằng cách khác sẽ tốn công và lệch ADR | Đồng ý cùng lần duyệt T001 |
| QT-3 | (Review kiểm thử) **Nếu test đồng thời làm `check.sh` quá chậm** cho hook Stop (chạy mỗi lượt): giữ trong `check.sh` (GT-14), hay tách thành `npm run test:concurrency` chạy **bắt buộc** ở CI bằng một bước riêng (không `--if-present`) và chạy tay trước mỗi commit chạm `src/server/db` hoặc `src/server/catalog`? | Tách ra cần thêm một dòng vào `ci.yml`, tức phải gộp vào lần xin phép T003; nếu tách mà không có bước CI bắt buộc thì test thành tùy chọn, trái POLICIES P5 | Giữ trong `check.sh` (GT-14). Chỉ khi đo thực tế ở T025 vượt ngân sách mới xin tách, và khi đó thêm bước CI bắt buộc vào cùng lần duyệt `ci.yml` |
| QT-4 | (Review kiểm thử) **Phạm vi của móc `skipVersionCheck`** cho NFR-007 (c2): plan chỉ nói "bỏ qua kiểm phiên bản". Nếu móc chỉ bỏ phép so sánh mà vẫn khóa hàng `barber` (bước 6) và tăng version trước khi ghi hàng con (bước 9), thì hai lời gọi cùng thợ đã bị tuần tự hóa trên hàng `barber`, và (c2) xanh cả khi bỏ `withLocationLock`, tức không chứng minh được điều ADR-0002 (c)/(d) yêu cầu. Có đồng ý định nghĩa móc là bỏ cả bước 6 và lệnh tăng version ở bước 9 của đơn vị đó (chỉ khi `NODE_ENV=test` và `TEST_HOOKS=1`) không? | Ảnh hưởng ý nghĩa của test bắt buộc trong ADR-0002; chọn sai thì bằng chứng T034 không có giá trị mà vẫn trông như "đạt" | Đồng ý. Móc vẫn bị `assertSafeRuntimeConfig` chặn ở production (TH-1). Bằng chứng chính của khóa giữa nhiều bảng vẫn là VC-9 (hai đơn vị version khác nhau nên chỉ khóa cơ sở quyết định), cộng `rp02-lock-required` chạy liên tục |

Câu hỏi mở Q1 của plan (pháp lý hosting) không chặn F1, không cần task.

## Điều kiện trước khi mở đường gọi công khai (F3)
Quyết định chủ dự án (2026-12-09): các điều kiện dưới đây phải xong **trước khi** bất kỳ trang khách hay route công khai nào của F3 gọi lớp dịch vụ F1 (`publicCatalog`, `eligibleBarbers`, `loadScheduleData`, ...). F1 không làm trang khách (GT-7), nên các điều kiện này chưa gắn task F1; F3 phải đưa chúng vào spec/plan của mình. Chi tiết gốc ở `docs/reports/6-catalog/backlog.md`.

| ID | Điều kiện | Cách chứng minh (test) | Trạng thái |
| --- | --- | --- | --- |
| B-52 | Đường công khai (không đăng nhập) không được chiếm hết pool dùng chung `max: 10` và làm nghẽn quản trị: dùng pool kết nối riêng nhỏ cho đường công khai, hoặc rate limit theo IP (và/hoặc semaphore). Cân nhắc thời hạn cho cả lời gọi (`transaction_timeout` của PG 17 hoặc thời hạn ở tầng ứng dụng), vì `statement_timeout` tính theo từng câu (`getWeekSchedule` 3 câu, tối đa khoảng 15 s; `publicCatalog` khoảng 10 s). Cập nhật TM-17 ở hồ sơ G4. | Test integration: dồn nhiều lời gọi công khai đồng thời (vượt hạn mức) thì lời gọi quản trị vẫn lấy được kết nối và trả kết quả trong thời hạn; lời gọi công khai vượt hạn mức bị từ chối (ví dụ `BUSY`/429) thay vì xếp hàng vô hạn. | Chưa xong |
| B-54 | `statement_timeout` cho các hàm đọc còn lại: `runRead` quản trị, `loadScheduleData`, `eligibleBarbers`. `publicCatalog` và `getWeekSchedule` đã có (T031, T032). | Test integration cho từng hàm, theo mẫu `public-catalog.test.ts` (T031) và `week-schedule.test.ts` (T032): câu đọc bị chặn lâu hơn `statement_timeout` (đặt nhỏ qua `ctx.statementTimeoutMs`) → `BUSY` (57014, không thử lại), kết nối trả về sạch (`SHOW statement_timeout` = `0`); kèm ca kiểm câu `set_config('statement_timeout', ...)` được gửi trong giao dịch READ ONLY. | Chưa xong |
| CSP (T035a) | CSP dùng nonce (qua proxy/middleware) thay `'unsafe-inline'` cho script. Nguồn: tồn dư CSP của T035a (thiết kế `P4-T035-design.md` mục (d), (f); threat model TM-08, sửa sau G2, TĐ-5). Đụng TM-05: proxy/middleware chỉ sinh nonce và đặt header, không kiểm quyền. Quyết định chủ dự án 2026-12-09 (APPROVED G2 amend F1 2026-12-09 trên #6). | Test header CSP: `script-src` không còn `'unsafe-inline'`. | Chưa xong |

B-58 và B-25 không thuộc mục này: vẫn để ở hồ sơ G4.

## Bảng truy vết

### Yêu cầu → task
| Yêu cầu | Task |
| --- | --- |
| FR-001 | T005, T008, T015, T036 |
| FR-002 | T005, T008, T017, T018, T030 (8), T031 (7), T037 |
| FR-003 | T007, T008 (định dạng thời điểm), T017, T018, T037 |
| FR-004 | T005, T019, T020, T031 (6), T038, T042 (3) |
| FR-005 | T005, T021, T030, T038 |
| FR-006 | T016, T018, T020, T021, T030, T031, T036, T038 |
| FR-007 | T005, T006, T009, T016, T018, T020, T036 |
| FR-008 | T006, T022, T023, T029 (5), T030 (5), T032 (1), T039 |
| FR-009 | T024, T026, T029, T030, T032, T040 |
| FR-010 | T006, T024, T025, T026, T040 |
| FR-011 | T006, T026, T027, T028, T029, T030, T039, T040 |
| FR-012 | T032, T041 |
| FR-013 | **Chuyển F3**, không có task chức năng. F1 chỉ chừa: `UNIQUE (id, location_id)` trên `barber` ở **T005** (cho FK kép của `appointment`), ánh xạ `23503` từ bảng khác `barber` → "chỉ có thể ngừng hoạt động" ở **T009** (kiểm bằng bảng tham chiếu chỉ có trong test ở T009, T016) |
| FR-014 | T029, T030 |
| FR-015 | T030, T031 |
| FR-016 | T012, T013b, T015-T028 (dòng quyền của từng hàm), T031 (5), T032, T033, T035b (gọi thẳng Server Action), T038, T042 (1)(3)(5) |
| NFR-001 | T008, T009, T014, T035a (`ActionError`), T035b-T042 |
| NFR-002 | T005, T006, T013b, T015-T028, T033, T042 |
| NFR-003 | T002, T008, T011, T023, T026, T027, T041 |
| NFR-004 | T014, T015, T017, T022, T030, T031, T035b |
| NFR-005 | T023, T030, T043 (đo staging: QT-1) |
| NFR-006 | T005 (kiểm cột `barber`), T007 (không cột dữ liệu khách ở mọi bảng F1); rà dữ liệu thật ở G4 |
| NFR-007 (1) chung | T005, T006, T011b (`race.ts`, số lần lặp QT-3), T011, T013 (`rp02-lock-required`), T019, T021, T025, T026, T034 |
| NFR-007 (a) | T005 (UNIQUE tên), T006 (`23P01` ca chồng lấn, ngày nghỉ) |
| NFR-007 (b) | T011 (mức helper), T025 (cụ thể giờ mở cửa ↔ ca) |
| NFR-007 (c1) | T025 |
| NFR-007 (c2) | T025, T026 (ngoại lệ cùng ngày), T034 (bằng chứng bỏ khóa thì đỏ) |
| NFR-007 (d) móc chèn độ trễ | T010 (móc), T025, T026, T034 |
| NFR-007 (2) | Chuyển F3 (F3-6), không có task |
| NFR-008 | T010, T012, T014, T003 (smoke ở CI); kế hoạch phát hành gộp F2 kiểm ở G5 (ngoài P4) |
| TH-1 | T010 (unit `assertSafeRuntimeConfig`, `testHooks.run`), T014 (instrumentation + smoke bản build production), T003 (bước CI) |
| QĐ-G2-1 | T005 (cột version), T010 (schema), T011 (khóa hàng version), T013 (`versionUnit`), T013b (khung test), T015-T028, T033 |
| QĐ-G2-2 | T005 (UUID v4), T012 (trình tự 404 → 403), T013b (dòng 404 trước 403 cho mọi hàm), T019 (VC-8 (1)(2)) |
| VC-1 | T019 |
| VC-2 | T017 |
| VC-3 | T013b (khung), dòng ở T015-T028, chốt ở T033 |
| VC-4 | T010 (schema), T011b (`query-spy`), T013b (khung), dòng ở T015-T028, chốt ở T033 |
| VC-5 | (a) T019, (b) T022, (c) T025, (d) T020 |
| VC-6 | T016 (xóa cơ sở), T018 (ngừng dịch vụ), T020 (kích hoạt lại, xóa thợ) |
| VC-7 | T022 |
| VC-8 | (1)(2) T019, (3) T025, (4) T020 (thợ), T022 (biến thể cơ sở) |
| VC-9 | T025, T034 (bỏ khóa thì đỏ) |
| VC-10 | T026, T040 |
| VC-11 | T011 (mức helper), T019 (`renameBarber`) |
| VC-12 | T017 (`updateService`), T019 (`renameBarber`), T024 (`saveTemplateDay`) |
| VC-13 | T013b (khung (b)), T017 ((a)(c)(d) dịch vụ), T019 ((c) "minh" → "Minh"), dòng (b) ở T015, T016, T018, T020-T028 |
| VC-14 | T013 (`defineWriteOp`, `READ_OPS`, `CREATE_OPS`), T013b (khung, đỏ ngay khi hàm xuất ra chưa khai báo), T033 (chốt danh sách hàm ghi đầy đủ) |

### Tiêu chí chấp nhận → test (bổ sung ở review kiểm thử P3)
Ký hiệu loại: **U** unit, **I** integration (Postgres thật), **E** e2e, **S** smoke, **P** perf. Tên file rút gọn theo thư mục của task. Mỗi ô chỉ nêu test chính; các test tham số hóa VC-3/VC-4/VC-13/FR-016 (T013b) và RP-2 (T013) áp thêm cho mọi hàm ghi.

| Yêu cầu | Tiêu chí → test |
| --- | --- |
| FR-001 | (1) I T015 `locations` › FR-001 (1); E T036. (2) I T005 `catalog-constraints` (UNIQUE `name_key`, "Đ"/"đ"), I T015 (NFD, khoảng trắng); E T036. (3) I T015 (thiếu trường, chỉ khoảng trắng); E T036. (4)(5) U T008 `phone`; I T005 CHECK; I T015; E T036 (5). (6) I T015. (7) I T015 |
| FR-002 | (1) U T008 `format`; I T017 `services`; I T031 (mọi cơ sở như nhau); E T037. (2) I T017. (3) U T017 `service` (30, 240); I T005 biên. (4) U T017; I T005 CHECK; E T037. (5) U T008. (6) U T017; I T005. (7) I T017; I T031. (8) I T030 `availability-db` |
| FR-003 | (1) I T017 (đúng một mục, người, trường, trước/sau); U T008 ("01/12/2026 10:15"); E T037. (2) I T007, I T018. (3) U T012; I T018 (manager 403, khách 401); E T037. (4) I T007 (quyền DB + trigger); I T018 (không có hàm sửa/xóa) |
| FR-004 | (1) I T019; E T038. (2) I T019. (3) I T005 trigger; I T019 (strict schema, mảng `locationIds`); I T035b `admin-actions`; E T042 (sửa DOM). (4) I T005; I T019 (tạo và đổi tên); I T019 concurrency 50x; E T038. (5) I T005, I T019. (6) I T019; I T031 |
| FR-005 | (1)(2) I T021 `assignments`; I T030 (đủ điều kiện); E T038 (1). (3) I T021; E T038 |
| FR-006 | (1) I T016; I T031; E T036. (2) I T016; I T031. (3)(4) I T018, I T021, I T030, I T031. (5) I T030, I T031; E T038. (6) I T020 |
| FR-007 | (1) I T006 cascade; I T016; I T031. (2) I T005 FK; I T016 (thợ đang hoạt động và đang ngừng); E T036. (3) I T005 cascade; I T018; I T031. (4) I T005/T006 cascade; I T020 (tên dùng lại được); I T031 |
| FR-008 | (1) I T022; I T032 (nhiều tuần, ngày nghỉ thay giờ); E T039. (2)(3)(4) U T022 `schedule`; I T006 CHECK/PK; I T022 gọi thẳng (DB không đổi). (5) U T029; I T022; I T030. (6) I T023; E T039. (7) I T023. (8) I T023 (+ biên "hôm nay", NFR-003 (2)). (9) I T023; E T039 |
| FR-009 | (1) I T024; I T030; I T032. (2) I T026; I T030; I T032; E T040. (3) I T026; I T030; I T032. (4) I T026; E T040. (5) U T029; I T030 |
| FR-010 | (1) I T006 CHECK; I T024 (mẫu tuần); I T026 (ngoại lệ). (2) I T006 `23P01`; I T024; I T026; E T040. (3) I T006; I T024; I T026. (4) I T024; I T026; E T040. (5) I T024; I T026 |
| FR-011 | (1) U T029; I T027; I T030. (2) I T027; I T030. (3) U T029; I T028; I T030; E T040. (4) I T026, I T027, I T028 (thêm/sửa/xóa ngày đã qua; biên "hôm nay" được chấp nhận); E T039 |
| FR-012 | (1) I T032; E T041. (2) I T032 (tới hết ngày thứ 30); E T041 |
| FR-013 | Chuyển F3. Phần F1 chừa: I T005 (`UNIQUE (id, location_id)`), I T009 + I T016 (ánh xạ `23503` → "chỉ có thể ngừng hoạt động" bằng bảng chỉ có trong test) |
| FR-014 | (1)-(6) U T029 đúng từng ví dụ số + biên; I T030 (qua DB, khớp hàm thuần; mốc rỗng khi T không đủ điều kiện) |
| FR-015 | (1) I T030. (2) I T031 |
| FR-016 | (1) U T012; I T013b `fr016-permissions` (mọi hàm ghi và đọc); I từng task E (dòng quyền); I T035b `admin-actions`; E T038; E T042 (sửa DOM). (2) U T012; I T013b; I T015, T017; E T037. (3) U T012; I T013b (null → 401); I T035b; E T035b, E T042 (xóa cookie). (4) U T012; I T013b; I T024. (5) I T031 (JSON), E T042 (HTML trang công khai) |
| NFR-001 | (1) E T035b-T042, E T042 (denylist + ảnh chụp cho rà tay G4). (2) U T008 |
| NFR-002 | I T013b (VC-3/VC-4/FR-016 gọi thẳng lớp dịch vụ, DB không đổi); I T033 `nfr002-checklist` (mọi ID ràng buộc có ca vi phạm); I T035b (gọi thẳng Server Action); E T042 |
| NFR-003 | (1) U T008 (`TZ=UTC`); E T041 (hai `timezoneId`). (2) I T011 `todayVN`; I T023, T026, T027 (23:30Z ngày 09/12) |
| NFR-004 | I T015 (1)(6), T017 (7), T030 (FR-002 (8)), T031 (giá, tên ngay sau khi lưu) |
| NFR-005 | P T043 (local); staging chờ QT-1 |
| NFR-006 | I T005 (cột `barber`), I T007 (không cột dữ liệu khách ở mọi bảng F1); rà dữ liệu thật ở G4 |
| NFR-007 (1) | (a) I T005, T006 (DB trực tiếp). (b) I T011 (helper), I T025 (giờ mở cửa ↔ ca), quan sát chờ khóa. (c1) I T025 50x. (c2) I T025 50x + điều kiện tiên quyết (QT-4); I T026 (ngoại lệ). (d) U T010 (móc), I T025/T026; bằng chứng bỏ khóa T034. Nền: I T011b (self-test `race.ts`, số lần lặp 5/50). Liên tục: I T013 `rp02-lock-required`. Khác: tên thợ trùng, xóa cơ sở ↔ thêm thợ (T019), gán ↔ ngừng dịch vụ (T021, thứ tự xác định) |
| NFR-008 | U T010 `runtime-config`, `test-hooks`; U T012 `actor`; U T014 `instrumentation`; S T014 `th1-prod-start` (CI qua T003); kế hoạch phát hành ở G5 |
| TH-1 | U T010, U T014, S T014; U T014 `tooling` (script `test:smoke` tồn tại) |
| VC-1..VC-14 | VC-1 I T019; VC-2 I T017; VC-3 I T013b + dòng T015-T028; VC-4 U T010 + I T013b (query-spy của T011b + `onTxAttempt` + ca đối chứng); VC-5 (a) T019, (b) T022, (c) T025, (d) T020 (50x + hai thứ tự xác định); VC-6 I T016, T018, T020; VC-7 I T022; VC-8 (1)(2) I T019, (3) I T025, (4) I T020, T022; VC-9 I T025 (hai thứ tự xác định + 50x), T034; VC-10 I T026, E T040; VC-11 I T011, T019; VC-12 I T017, T019, T024; VC-13 I T013b + T017, T019; VC-14 I T013b, T033 |

### Threat model, giả định và rủi ro của plan → task (tham khảo)
| Mục | Task |
| --- | --- |
| TM-03 | T012, T013b, T032, T033, T035a (luật lint B-49) |
| TM-04 | T012 |
| TM-05 | T012, T035a, T035b |
| TM-06 | T010, T012, T014, T035a (R3-G1, `getActor` UUID), T035b (dev-login, smoke R3-G2/R5-G8) |
| TM-07 | T005, T006, T011, T025 |
| TM-08 | T002, T008 (độ dài), T035a (CSP) |
| TM-09 | T035b |
| TM-10 | T007, T017 |
| TM-11 | T031 |
| TM-14 | T009, T035a |
| TM-15 | T004 |
| TM-17 | T030, T032 |
| TM-21 | T001 |
| TM-24 | T004, T007 |
| TM-30 | T011, T013 và các task VC |
| GA-1 / GA-2 / GA-3 / GA-4 | T008, T015 / T008, T015-T019, T027 / T008, T022 / T017 |
| GA-5 | Thay bằng QĐ-G2-1 (xem trên) |
| GA-6 / GA-7 / GA-8 | T027, T028 / T026 / T007 |
| GA-9 | Đề xuất cho F3, không có task |
| GA-10 / GA-11 | T008, T015, T031 / T012, T035a, T035b |
| GA-12 | Hosting, thuộc P6, không có task |
| RP-1 / RP-2 / RP-3 / RP-4 | T029 / T011b, T011, T013, T033, T034, T044 / T004, T008, T015 / T043 |
| RP-7, RP-11 / RP-8 / RP-10 | T010, T014 / T003 / T026, T033 |

### Task → yêu cầu (kiểm chiều ngược)
| Task | Trỏ về |
| --- | --- |
| T001 | ADR-0001, POLICIES P3, TM-21 |
| T002 | DoD (lint), TM-08, NFR-003 |
| T003 | RP-8, NFR-007, VC-1..VC-14 (cần Postgres ở CI), TH-1, NFR-008 |
| T004 | ADR-0001, RP-3, TM-15, TM-24 |
| T005 | FR-001, FR-002, FR-004, FR-005, FR-007, FR-013 (chừa khóa), NFR-002, NFR-006, NFR-007 (a), QĐ-G2-1, QĐ-G2-2 |
| T006 | FR-007, FR-008, FR-010, FR-011, NFR-007 (a) |
| T007 | FR-003, NFR-006, TM-10, TM-24 |
| T008 | NFR-001, NFR-003, FR-001, FR-002, GA-1..GA-4, GA-10 |
| T009 | FR-007, FR-013 (ánh xạ `23503`), NFR-001, TM-14 |
| T010 | TH-1, NFR-008, QĐ-G2-1, VC-4 |
| T011b | NFR-007 (1) (quy ước test đồng thời, số lần lặp QT-3), VC-4 (`query-spy`), RP-2 |
| T011 | NFR-007 (b), QĐ-G2-1, VC-11, NFR-003 |
| T012 | FR-016, QĐ-G2-2, TM-03, TM-04, TM-06 |
| T013 | NFR-007 / RP-2 (`rp02-lock-required`), VC-14 (nền), QĐ-G2-1 (`versionUnit`), TM-30 |
| T013b | VC-3, VC-4, VC-13, VC-14, FR-016, NFR-002, QĐ-G2-1, QĐ-G2-2 |
| T014 | TH-1, NFR-008, NFR-001, NFR-004 |
| T015 | FR-001, FR-016, NFR-002, NFR-004 |
| T016 | FR-006, FR-007, VC-6 |
| T017 | FR-002, FR-003, VC-2, VC-12, VC-13 |
| T018 | FR-003, FR-006, FR-007, VC-6 |
| T019 | FR-004, FR-016, NFR-007, VC-1, VC-5 (a), VC-8 (1)(2), VC-11, VC-12, VC-13 (c) |
| T020 | FR-006, FR-007, VC-5 (d), VC-6, VC-8 (4) |
| T021 | FR-005, FR-006, NFR-007 |
| T022 | FR-008, VC-5 (b), VC-7, VC-8 (4) |
| T023 | FR-008 (6)-(9), NFR-003 (2), NFR-005 |
| T024 | FR-009, FR-010, VC-12 |
| T025 | NFR-007 (b)(c1)(c2)(d), VC-5 (c), VC-8 (3), VC-9 |
| T026 | FR-009, FR-010, FR-011, NFR-003, NFR-007, VC-10 |
| T027 | FR-011, FR-016 |
| T028 | FR-011, FR-016 |
| T029 | FR-014, FR-008, FR-009, FR-011 |
| T030 | FR-014, FR-015, FR-005, FR-006, FR-002, FR-008 (5), FR-009, FR-011, NFR-004, NFR-005 |
| T031 | FR-015, FR-016 (5), FR-006, FR-002, FR-004 |
| T032 | FR-012, FR-008 (1), FR-009, FR-016 |
| T033 | VC-14, VC-3, VC-4, VC-13, FR-016, NFR-002 |
| T034 | NFR-007 (c2)(d), VC-9 |
| T035a | Plan "Bảng mã lỗi", QĐ-G2-1, NFR-001, TM-03 (B-49), TM-05, TM-06, TM-08, TM-14, GA-11 |
| T035b | NFR-001, NFR-002, NFR-004, FR-004 (3), FR-016 (1)(3), QĐ-G2-1, TM-06, TM-09 |
| T036 | FR-001, FR-006, FR-007, QĐ-G2-1 |
| T037 | FR-002, FR-003 |
| T038 | FR-004, FR-005, FR-006, FR-016 |
| T039 | FR-008, FR-011 |
| T040 | FR-009, FR-010, FR-011, VC-10 |
| T041 | FR-012, NFR-003 |
| T042 | NFR-002, FR-016 (1)(3)(5), FR-004, NFR-001, QĐ-G2-1 |
| T043 | NFR-005 |
| T044 | DoD (tài liệu), ADR-0001 |

Kết quả kiểm: mọi FR-001..FR-016 (FR-013 chuyển F3, có ghi rõ phần F1 chừa sẵn), mọi NFR-001..NFR-008 (NFR-007 (2) chuyển F3), NFR-007 (a)/(b)/(c1)/(c2), VC-1..VC-14, TH-1, QĐ-G2-1, QĐ-G2-2 đều có ít nhất một task. Mọi task (47 task: T001..T044 cùng T011b, T013b, trong đó T035 tách thành T035a, T035b ngày 2026-12-09) đều trỏ về ít nhất một yêu cầu, quyết định hoặc chính sách. Review kiểm thử P3 (test-engineer, 2026-11-28) đã đối chiếu từng tiêu chí đánh số của FR-001..FR-016 và NFR-001..NFR-008 với test cụ thể (bảng "Tiêu chí chấp nhận → test"): mọi tiêu chí có ít nhất một test có loại; các chỗ còn thiếu trước review (FR-003 (1) định dạng thời điểm, FR-003 (3) khách, FR-008 (1) qua lịch tuần, FR-008 (2)-(4) gọi thẳng, FR-009 (5) qua DB, FR-010 cho ngoại lệ, FR-011 (4) phần "sửa" và biên "hôm nay", NFR-003 (2) cho ngày nghỉ, NFR-006 cột dữ liệu khách, FR-016 (5) trên HTML) đã được bổ sung vào task tương ứng. Chi tiết: `docs/reports/6-catalog/P3-test-review.md`. Hai yêu cầu chỉ phủ một phần trong P4: NFR-005 (đo trên DB staging cần chủ dự án cung cấp chuỗi kết nối, QT-1) và NFR-006/NFR-008 (phần rà dữ liệu thật ở G4, kế hoạch phát hành ở G5), vì đó là bước kiểm ở cổng sau, không phải việc cài đặt.
