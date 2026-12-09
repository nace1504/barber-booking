# Bàn giao P3 Kế hoạch: F1 Danh mục và giờ làm (issue #6)

- Ngày: 2026-11-28 (cập nhật 2026-11-29 sau review và duyệt G3)
- Nhánh: `feat/6-catalog`
- Cổng xin duyệt: **G3**, đã duyệt 2026-11-29
- Người làm: agent `implementer` soạn `tasks.md` bằng skill `write-tasks`. Sau đó agent `test-engineer` review và chỉnh phần kiểm thử. Điều phối viên kiểm tra truy vết.

## Việc làm trước P3 (sau khi G2 được duyệt)
- ADR-0001, ADR-0002: trạng thái đổi từ "Đề xuất" sang "Đã duyệt (G2, 2026-11-28)".
- `plan.md`: trạng thái "Đã duyệt G2 2026-11-28 (chọn a, kèm QĐ-G2-1, QĐ-G2-2)"; ghi phương án (a) đã chọn ở mục "Ảnh hưởng tới spec".
- Commit `4834247`.

## Sản phẩm
- `docs/features/6-catalog/tasks.md`: 46 task (T001-T044, cộng T011b, T013b tách ở review G3) gồm bảng tổng quan, quy ước chung, quy ước test đồng thời, chi tiết từng task, giả định GT-1..GT-14, câu hỏi mở QT-1..QT-4 và ba bảng truy vết (yêu cầu → task, tiêu chí chấp nhận → test, task → yêu cầu).
- `docs/reports/6-catalog/P3-test-review.md`: biên bản review kiểm thử của test-engineer.

## Tóm tắt kế hoạch
- **Độ lớn:** 11 task S, 35 task M, 0 task L. Việc lớn đã tách: migration (T005-T007), helper test (T011b, T011), khung test tham số hóa (T013, T013b), giờ mở cửa (T022, T023), ca mẫu tuần (T024, T025), tính khả dụng (T029, T030), giao diện (T035-T041).
- **Thứ tự:**
  - A. Dependency và công cụ (T001-T002)
  - B. CI (T003)
  - C. DB và migration (T004-T007)
  - D. Helper: lib, mã lỗi, móc test, `assertSafeRuntimeConfig`, helper test `race.ts`/`query-spy.ts` (T011b, làm trước T011), `withLocationLock`, `authorize`, `defineWriteOp` + `rp02-lock-required` (T013), khung test tham số hóa (T013b) (T008-T014)
  - E. Chức năng: cơ sở, dịch vụ + nhật ký, thợ, gán dịch vụ, giờ mở cửa, ca, ngoại lệ, ngày nghỉ
  - F. `computeAvailability`, đọc công khai, lịch tuần, chốt VC-14 (T033), bằng chứng bỏ khóa (T034)
  - G. Giao diện quản trị (T035-T041)
  - H. E2E, đo NFR-005, tài liệu (T042-T044)
- **Test đi cùng code:** mỗi task chức năng tự mang test integration của nó và thêm dòng vào bảng tham số hóa VC-3/VC-4/VC-13/FR-016 tạo ở T013. E2E ở cuối chỉ phủ luồng giao diện, không thay test integration.
- **Test đồng thời** dùng hai kết nối riêng và barrier ở móc, đồng thời quan sát phía thua đang chờ khóa, nên không trông vào may rủi. Test `rp02-lock-required` chạy ở mọi lượt `check.sh` để bắt hàm ghi quên khóa (RP-2).

## Task cần chủ dự án cho phép riêng
| Task | Việc | Ghi chú |
| --- | --- | --- |
| T001 | Cài dependency | Theo ADR-0001: next, react, react-dom, drizzle-orm, postgres, zod; dev: typescript, eslint, prettier, vitest, @playwright/test (kèm tải Chromium). Ngoài ADR, xin riêng (QT-2): @types/node, @types/react, @types/react-dom, typescript-eslint, @eslint/js |
| T003 | Sửa `.github/workflows/ci.yml` | Node 24, service `postgres:17`, `DATABASE_ADMIN_URL`, các bước playwright/smoke/e2e. Gom lại để chỉ sửa `ci.yml` một lần |

Không task nào tạo file cấu hình CI mới ngoài `ci.yml`.

## Kiểm tra tiêu chí ra G3
| Tiêu chí | Trạng thái |
| --- | --- |
| Mỗi task nhỏ, có thứ tự | Đạt: không có task L; mỗi task ghi phụ thuộc |
| Mỗi task liên kết tới yêu cầu | Đạt: bảng "Task → yêu cầu", cả 46 task đều trỏ về ít nhất một yêu cầu |
| Mọi yêu cầu có ít nhất một task | Đạt: FR-001..FR-016, NFR-001..NFR-008, NFR-007 (a)(b)(c1)(c2), VC-1..VC-14, TH-1, QĐ-G2-1, QĐ-G2-2. FR-013 chuyển F3; F1 chỉ chừa `UNIQUE (id, location_id)` ở T005 và ánh xạ `23503` ở T009. Điều phối đã kiểm bằng script: không ID nào của spec bị sót. FR-017+ chỉ là số cũ trong bảng đổi số của spec, không phải yêu cầu hiện hành |
| Không mâu thuẫn plan / POLICIES | Đạt, trừ hai điểm cần chủ dự án biết: GT-2 (thêm hai hàm) và QT-4 (xem dưới) |

## Điểm lệch so với plan, cần chủ dự án biết
- **GT-2:** thêm `updateLocationClosure` và `updateBarberTimeOff` để làm đúng GA-6 ("sửa = xóa + thêm trong một giao dịch"). Bảng API của plan không có hai hàm này. Đây là bổ sung theo đúng ý thiết kế; nhóm kế hoạch không coi là đổi thiết kế.

## Câu hỏi mở lúc xin duyệt (đã quyết, xem "Kết quả review và duyệt G3")
- **QT-1:** NFR-005 yêu cầu đo "trên staging", nhưng staging thuộc P6. Đề xuất: T043 đo ở local, rồi xin phép dựng staging không công khai trước G4 để chạy lại cùng bộ đo.
- **QT-2:** có đồng ý 5 gói ngoài ADR-0001 không (đều là gói type/lint chính thức, cần để typecheck/lint)? Có thể trả lời lúc duyệt T001.
- **QT-3:** chỉ cần quyết nếu test đồng thời làm `check.sh` quá chậm. Đề xuất giữ trong `check.sh` (GT-14). Nếu tách ra thì phải có bước CI bắt buộc, tức gộp vào lần xin phép T003; không được để thành tùy chọn (POLICIES P5).
- **QT-4 (quan trọng):** móc chỉ có trong test `skipVersionCheck` có được bỏ cả khóa hàng mang version (`barber FOR UPDATE`) và lệnh tăng version không? Nếu không, hai lần `saveTemplateDay` đã bị xếp hàng trên hàng `barber`, nên (c2) vẫn xanh cả khi bỏ `withLocationLock` và không chứng minh được khóa cơ sở như ADR-0002 yêu cầu. Test-engineer đề xuất đồng ý. Việc này chỉ làm rõ phạm vi móc test, không đổi hành vi production. Điều phối đề xuất ghi quyết định ở G3 trong `tasks.md` và không quay lại G2. Nếu chủ dự án coi đây là đổi thiết kế thì cập nhật plan/ADR-0002 qua architect.
- **Giả định mới từ review kiểm thử, duyệt cùng G3:**
  - GT-12: D19 tính cả ca của thợ đang ngừng.
  - GT-13: form gửi id và `expectedVersion` bằng hidden input.
  - GT-14: test đồng thời 50 lần nằm trong `check.sh`.
- **GT-1:** mỗi task một commit trên `feat/6-catalog`, một PR vào `main` ở G4. Có thể mở PR nháp theo mốc A..H nếu chủ dự án muốn review từng phần.

## Kết quả review và duyệt G3 (2026-11-29)
Chủ dự án review `tasks.md`, yêu cầu 4 điểm sửa (commit `1f8df1b`), rồi duyệt: `APPROVED G3 F1 2026-11-29` trên issue #6.
- **Tách task:** T011 → T011b (helper test `race.ts`, `query-spy.ts` kèm self-test, làm trước T011) + T011 (code giao dịch, khóa version, `todayVN`); T013 → T013 (`defineWriteOp`, barrel, bất biến, `rp02-lock-required`) + T013b (test tham số hóa VC-3, VC-4, VC-13, FR-016, VC-14). Tổng 46 task.
- **QT-1:** T043 đo bằng script gọi lớp dịch vụ trên DB staging, không qua giao diện đăng nhập.
- **QT-2:** đồng ý 5 gói type/lint ngoài ADR-0001, phiên bản cố định.
- **QT-3:** không giữ đề xuất ban đầu. `check.sh` mặc định chạy 5 lần mỗi cặp; 50 lần ở CI và `check.sh --full`; ngân sách `check.sh` mặc định tối đa 2 phút. `CONCURRENCY_RUNS` không đặt (chạy `npm test` trực tiếp) thì 50.
- **QT-4:** đồng ý. Móc `skipVersionCheck` bỏ so version và khóa hàng `barber`, gồm cả lệnh tăng version ở bước 9; không được đụng `withLocationLock`; vẫn nằm sau TH-1.
- **GT-1:** một PR nháp duy nhất mở sau T003.
- **GT-2, GT-12, GT-13:** đồng ý.
- **T034:** sửa thẳng working tree rồi `git checkout -- <file>`, không tạo nhánh, không commit phần bỏ khóa.
- **T004:** tiền đề Docker Desktop và Node >= 24; thiếu thì dừng và báo.

## Rủi ro
- T011 và T013 đã tách (T011b, T013b), không còn ở cận trên của M.
- Thời gian chạy của test đồng thời (ngân sách `check.sh` mặc định 2 phút; ở `--full` khoảng 15 giây mỗi test) chỉ biết chắc khi đo ở T025.
- NFR-001 (1), NFR-006, NFR-008: một phần chỉ kiểm được bằng rà tay ở G4/G5.
- Các rủi ro RP-1..RP-11 của plan vẫn giữ nguyên.

## Việc chưa làm (đúng phạm vi P3)
Chưa có code ứng dụng, chưa cài dependency, chưa sửa `ci.yml`. `bash scripts/check.sh` xanh.
