# Bàn giao P0 Tiếp nhận: Issue #6

- Issue: https://github.com/nace1504/barber-booking/issues/6
- Ngày: 2026-11-28
- Cổng xin duyệt: **G0** (xác nhận làm)

## Đã làm
- Tiếp nhận yêu cầu bằng skill `intake-request`.
- Phân loại, viết lại yêu cầu, ước lượng kích thước, liệt kê câu hỏi mở.
- Tạo issue #6 theo mẫu `.github/ISSUE_TEMPLATE/feature.yml`.

## Kiểm tra tiêu chí ra G0
| Tiêu chí | Trạng thái |
| --- | --- |
| Loại yêu cầu đã rõ | Đạt: feature (epic) |
| Kích thước đã rõ | Đạt: Lớn, tách thành 4 tính năng MVP, mỗi tính năng đi đủ G1-G5 |
| Chủ dự án xác nhận làm | **Chờ duyệt** |

## Sản phẩm
- Issue #6: nhu cầu, tiêu chí chấp nhận cấp epic (bản nháp), ngoài phạm vi, đề xuất chia tính năng, 18 câu hỏi mở.

## Đề xuất chia MVP
F1 Danh mục và giờ làm → F2 Đăng nhập, phân quyền nhân viên → F3 Khách đặt lịch → F4 Quản lý lịch cơ sở.
Sau MVP: thông báo, khách tự hủy/đổi, tài khoản khách, đặt cọc, báo cáo, đa ngôn ngữ.

## Quyết định
- Chưa chốt quyết định nào. Stack để P2 (cần ADR).
- Phạm vi MVP và ngoài phạm vi trong issue chỉ là đề xuất, chờ chủ dự án xác nhận.

## Rủi ro
- Có dữ liệu cá nhân (tên, SĐT) và đăng nhập nhân viên: cần threat model ở P2; cần tuân thủ Nghị định 13/2023/NĐ-CP.
- Đặt trùng lịch khi nhiều khách đặt cùng lúc: ràng buộc cốt lõi, phải xử lý ở thiết kế dữ liệu.
- Đặt ảo / spam nếu không xác thực SĐT.
- Kênh thông báo (SMS/Zalo) phát sinh chi phí vận hành.

## Câu hỏi mở
Xem 18 câu hỏi trong issue #6. Cần trả lời trước G1, đặc biệt: câu 5, 9, 10, 11, 12, 13, 14 (ảnh hưởng trực tiếp phạm vi MVP).

## Ghi chú
- Mẫu issue gắn nhãn `feature`, nhưng repo chưa có nhãn này nên issue tạm gắn `enhancement`.
- File bàn giao này chưa commit (đang ở `main`, quy định không commit trên main). Sẽ commit trên nhánh `feat/6-...` khi bắt đầu P1.
