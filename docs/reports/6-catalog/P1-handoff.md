# Bàn giao P1 Yêu cầu: F1 Danh mục và giờ làm (issue #6)

- Ngày: 2026-11-28
- Nhánh: `feat/6-catalog`
- Cổng xin duyệt: **G1**
- Người làm: agent `requirements-analyst` (skill `write-spec`), Điều phối tổng hợp.

## Đã làm
- Viết `docs/features/6-catalog/spec.md` qua 3 vòng: bản nháp có 20 câu hỏi mở; cập nhật theo câu trả lời của chủ dự án (5 mục cắt khỏi MVP); chốt N1-N3 và hai điểm suy ra.
- Rà và gộp yêu cầu: **FR 38 → 16, NFR 9 → 8**. Bảng ánh xạ cũ → mới ở cuối spec cho thấy mọi tiêu chí cũ đều còn. Ngoại lệ duy nhất là tiêu chí "đánh dấu ngày có ngoại lệ trên lịch tuần", là chi tiết giao diện nên chuyển sang "Ghi chú chuyển cho P2".

## Kiểm tra tiêu chí ra G1
| Tiêu chí | Trạng thái |
| --- | --- |
| Mọi tiêu chí chấp nhận đo kiểm được và có ID | Đạt: FR-001..FR-016, NFR-001..NFR-008, tiêu chí dạng Given/When/Then |
| Không còn câu hỏi mở chưa trả lời | Đạt: mục Câu hỏi mở trống; các điểm nhỏ ghi thành giả định G-5..G-12, **chờ chủ dự án duyệt cùng G1** |
| Phạm vi và ngoài phạm vi ghi rõ | Đạt: có mục Phạm vi; mọi mục đã cắt nằm trong Ngoài phạm vi |

## Quyết định (ghi trong spec)
- Câu trả lời sau G0 (A1-A9), quyết định P1 D1-D22. Trong đó có các quyết định cắt MVP: chặn thay đổi khi có lịch bị ảnh hưởng (không đánh dấu "cần xử lý"), không có ngày hiệu lực, không có ngày lễ toàn chuỗi, không chuyển thợ sang cơ sở khác, cơ sở chỉ có tên, địa chỉ, SĐT.

## Cần chủ dự án xem kỹ khi duyệt
1. Giả định G-5..G-12 (BA tự chọn phương án đơn giản nhất).
2. Bảng phân loại thay đổi trong FR-013: mỗi loại thay đổi được ghi là "Có thể chặn" hoặc "Không chặn".

## Rủi ro
- R1 (cao): quy tắc thời gian khả dụng và mốc bắt đầu (FR-014) là nền của F3; hiểu sai sẽ gây đặt trùng hoặc hiện giờ không có thợ.
- R2 (cao): quy tắc chặn (FR-013) cần dữ liệu lịch hẹn trước khi có F3/F4, nên P2 phải thiết kế mô hình lịch hẹn tối thiểu.
- R3 (trung bình): chặn cứng làm quản lý thao tác chậm nếu F4 thiếu công cụ dời hoặc hủy lịch nhanh.
- Thêm: F1 chỉ phát hành cùng F2 (NFR-008), để phần quản trị không bị lộ khi chưa có đăng nhập.

## Câu hỏi mở
Không còn.

## Việc sau G1
- Đưa 17 thuật ngữ đề xuất vào `docs/glossary.md` (giao `tech-writer`).
- P2 (agent `architect`): plan.md cho F1, ADR chọn stack chung cho cả dự án (ưu tiên chi phí vận hành thấp), threat model, mô hình lịch hẹn tối thiểu, cùng các mục trong "Ghi chú chuyển cho P2".
