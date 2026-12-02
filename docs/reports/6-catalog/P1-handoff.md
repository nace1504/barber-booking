# Bàn giao P1 Yêu cầu: F1 Danh mục và giờ làm (issue #6)

- Ngày: 2026-11-28 (lần 2, sau yêu cầu sửa của chủ dự án)
- Nhánh: `feat/6-catalog`
- Cổng xin duyệt: **G1**
- Người làm: agent `requirements-analyst` (skill `write-spec`), Điều phối tổng hợp.

## Lịch sử
- Lần 1: spec có 16 FR và 8 NFR (gộp từ 38 FR và 9 NFR). Chủ dự án chưa duyệt G1 và yêu cầu chuyển cơ chế chặn theo lịch hẹn sang F3, vì khi F1 phát hành (cùng F2) chưa có lịch hẹn nào.
- Lần 2 (bản này): đã chuyển như yêu cầu.

## Thay đổi ở lần 2
- **FR-013** gắn nhãn "Chuyển sang F3"; không dùng lại số 13. Các FR/NFR khác **giữ nguyên ID**.
- Bỏ các mệnh đề và tiêu chí phụ thuộc lịch hẹn ở FR-001, 002, 004, 005, 006, 007, 008, 009, 011; NFR-002, 005, 006; bỏ tiêu chí (2) của NFR-007.
- Mục mới **"Ghi chú chuyển cho F3"** (F3-1..F3-9) giữ nguyên nội dung đã gỡ: định nghĩa "lịch hẹn bị ảnh hưởng", bảng phân loại, lịch giữ giá/thời lượng lúc đặt, nhánh từ chối xóa khi đã có lịch hẹn, đồng thời khi kiểm chặn, R2/R3 cũ, G-2/G-12 cũ.
- Vẫn giữ trong F1: D19 (chặn đổi giờ mở cửa nếu có ca nằm ngoài giờ mới, FR-008), D20 (không xóa cơ sở còn thợ, FR-007), D8 (xóa chỉ khi chưa từng có lịch hẹn, FR-007).
- Bảng quyết định có thêm cột "Áp dụng ở" (F1 hoặc F3). Ngoài phạm vi có thêm 3 mục thuộc F3. Bảng ánh xạ có thêm phần "Lần 2".
- Ghi chú P2: bỏ "mô hình lịch hẹn tối thiểu".

## Kiểm tra tiêu chí ra G1
| Tiêu chí | Trạng thái |
| --- | --- |
| Mọi tiêu chí chấp nhận đo kiểm được và có ID | Đạt: 15 FR còn hiệu lực (FR-001..016, trừ FR-013), 8 NFR; không tiêu chí nào cần có lịch hẹn mới kiểm được |
| Không còn câu hỏi mở chưa trả lời | Đạt: mục Câu hỏi mở trống; các giả định G-5..G-11 **chờ chủ dự án duyệt cùng G1** |
| Phạm vi và ngoài phạm vi ghi rõ | Đạt |

## Cần chủ dự án xem kỹ khi duyệt
1. **D8 / FR-007:** trong F1 mọi thực thể đều "chưa từng có lịch hẹn", nên F1 chỉ kiểm được nhánh xóa thành công và nhánh D20. Nhánh "từ chối xóa vì đã có lịch hẹn" chuyển sang kiểm ở F3 (F3-5).
2. Cột "Áp dụng ở" của bảng quyết định D.
3. Các giả định G-5..G-11.
4. Mục "Ghi chú chuyển cho F3": đầu vào cho spec F3.

## Rủi ro
- R1 (cao): quy tắc thời gian khả dụng và mốc bắt đầu (FR-014) là nền của F3.
- R7 (thấp, mới): F3 có thể cần thêm thuộc tính hoặc ràng buộc cho danh mục. Giảm thiểu: P2 đọc trước "Ghi chú chuyển cho F3".
- F1 chỉ phát hành cùng F2 (NFR-008).

## Câu hỏi mở
Không còn.

## Việc sau G1
- Đưa thuật ngữ đề xuất vào `docs/glossary.md` (giao `tech-writer`).
- P2 (agent `architect`): plan.md cho F1, ADR chọn stack chung cho cả dự án (ưu tiên chi phí vận hành thấp), threat model, các mục trong "Ghi chú chuyển cho P2".
