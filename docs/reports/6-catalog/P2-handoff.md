# Bàn giao P2 Thiết kế: F1 Danh mục và giờ làm (issue #6)

- Ngày: 2026-11-28
- Nhánh: `feat/6-catalog`
- Cổng xin duyệt: **G2**
- Người làm: agent `architect` (skill `write-plan`, `write-adr`, `threat-model`). Trước đó agent `tech-writer` đã cập nhật glossary sau G1.

## Sản phẩm
- `docs/features/6-catalog/plan.md`: phương án, thiết kế, mô hình dữ liệu, bảo mật, kiểm thử, giả định GA-1..GA-12, rollback, truy vết.
- `docs/adr/0001-tech-stack.md`: stack cho cả dự án (Đề xuất).
- `docs/adr/0002-concurrent-write-consistency.md`: cơ chế cho NFR-007, F3 dùng lại (Đề xuất).
- `docs/reports/6-catalog/threat-model.md`: STRIDE, TM-01..TM-29, đề xuất NFR bảo mật cho F2/F3.
- `docs/architecture.md`: cập nhật module, luồng dữ liệu.
- `docs/glossary.md`: thêm 22 thuật ngữ F1.

## Quyết định đề xuất
- **Stack (ADR-0001):** Next.js (Node runtime) + TypeScript, Drizzle ORM, PostgreSQL trên Neon, app trên Render Starter, vùng Singapore.
  - Chi phí ước tính: khoảng 8 USD/tháng khi phát hành F1+F2, khoảng 13-33 USD/tháng từ F3. Dev và staging miễn phí. Giá cần kiểm lại ở P6.
  - Phương án bị loại: Supabase + SPA, Laravel + MySQL trên shared hosting, Firebase, VPS tự quản (giữ làm dự phòng).
- **NFR-007 (ADR-0002):**
  - Ràng buộc trong một bảng khai báo ở DB: `UNIQUE`, `EXCLUDE` gist chống ca chồng lấn, khóa ngoại `RESTRICT`.
  - Ràng buộc nhiều bảng: khóa hàng `location FOR UPDATE` theo thứ tự cố định, qua helper duy nhất `withLocationLock`; có thời gian chờ khóa và thử lại.
  - F3 dùng lại: `location FOR SHARE` + `EXCLUDE` chống đặt trùng.
  - Test trên Postgres thật, gồm test song song và chứng minh bỏ khóa thì test đỏ.
- **Dữ liệu:** F1 tạo 10 bảng danh mục. Bảng `appointment` của F3 đã phác thảo và F1 chừa sẵn khóa: `UNIQUE(id, location_id)` ở `barber` để F3 dùng khóa ngoại kép. "Từng có lịch hẹn" (D8) dựa vào `RESTRICT` cộng ánh xạ lỗi chung, nên F3 không phải sửa code xóa của F1.

## Sửa theo yêu cầu chủ dự án (trước G2)
- **GA-5 "người lưu sau thắng" được thay bằng kiểm phiên bản, ghi thành QĐ-G2-1.**
  - Các bảng được sửa có cột `version`. Lưu với version cũ thì trả 409 `VERSION_CONFLICT` và không ghi gì; thiếu version thì trả 400.
  - Đơn vị phiên bản: `location.version`, `location.schedule_version`, `service.version`, `barber.version`, `barber.services_version`, `barber.schedule_version`.
  - Thứ tự kiểm: quyền → khóa → version → quy tắc nghiệp vụ.
  - Đã cập nhật plan (trục so sánh 4, ca kiểm thử VC-1..VC-9), ADR-0002 (mục Q5), threat model (TM-30), architecture.
- **Ảnh hưởng spec:** đây là hành vi mới ("Dữ liệu đã bị người khác thay đổi, vui lòng tải lại") nhưng không mâu thuẫn FR/NFR nào. Chủ dự án chọn một trong hai:
  - (a) chấp nhận như quyết định thiết kế ở G2 (architect đề xuất cách này);
  - (b) thêm NFR mới vào spec, khi đó phải qua lại G1.

## Kiểm tra tiêu chí ra G2
| Tiêu chí | Trạng thái |
| --- | --- |
| Có phương án đã so sánh | Đạt: stack (4 phương án + 2 biến thể), cơ chế đồng thời (4), cách tính khả dụng (2) |
| ADR cho quyết định quan trọng | Đạt: ADR-0001, ADR-0002 (Đề xuất) |
| Threat model (có xác thực, dữ liệu nhạy cảm, mạng) | Đạt: phủ dữ liệu khách F3, đăng nhập F2, IDOR theo cơ sở, đặt lịch ảo |
| Không vi phạm POLICIES.md | Đạt: chưa cài dependency, không đụng secret, không sửa vùng được bảo vệ |

## Câu hỏi mở
- **Q1 (pháp lý):** dữ liệu khách có được lưu ở máy chủ nước ngoài (Singapore) không? Liên quan NĐ 13/2023 Điều 25 và Luật Bảo vệ dữ liệu cá nhân 2025. **Không chặn F1/F2** vì chưa có dữ liệu khách, nhưng phải chốt trước G2 của F3. Nếu không được lưu ở nước ngoài thì phải đổi vùng hosting hoặc chuyển sang VPS trong nước.

## Rủi ro chính
- RP-1 (cao): quy tắc khả dụng sai.
- RP-2: một đường ghi mới quên giao thức khóa.
- RP-3: `lower()` hoặc chuẩn hóa Unicode sai với tiếng Việt.
- RP-4: Neon tự tắt compute làm p95 vượt 1 giây.
- RP-5: Q1 buộc đổi vùng hosting.
- RP-6: Next.js thay đổi nhanh hoặc có lỗ hổng.
- RP-7: bản giả đăng nhập lọt lên production.
- RP-8: CI chưa có Postgres.

## Việc cần chủ dự án cho phép (ngoài G2)
1. Ghi rủi ro tồn dư R-001..R-005 (đã soạn ở mục 6 của threat model) vào `docs/process/RISK-REGISTER.md`. Agent không được sửa `docs/process/`.
2. Ở P3/P4:
   - Thêm service Postgres vào `.github/workflows/ci.yml`.
   - Thêm dependency theo ADR-0001.
   - Về sau điền `OPERATIONS.md` và `INCIDENT.md`.
3. Ghi chú cho F2: khóa ngoại `staff_user.location_id` cần xử lý riêng, để việc xóa cơ sở có quản lý không bị báo sai thành "chỉ có thể ngừng hoạt động".
