# Sổ rủi ro

| ID | Rủi ro | Khả năng | Tác động | Biện pháp | Người phụ trách | Trạng thái |
| --- | --- | --- | --- | --- | --- | --- |
| R-001 | <mô tả> | Thấp/TB/Cao | Thấp/TB/Cao | <giảm thiểu> | <tên> | Mở / Đã xử lý / Chấp nhận |

| R-001 | Đặt lịch ảo bằng nhiều SĐT/IP vẫn có thể xảy ra vì MVP không dùng OTP (issue #6, TM-16) | TB | TB | Giới hạn lịch tương lai theo SĐT, giới hạn theo IP, honeypot, cảnh báo; F4 có hủy hàng loạt và chặn SĐT; nâng cấp CAPTCHA khi cần | Hữu | Chấp nhận |
| R-002 | Hosting ở nước ngoài (Singapore) chưa rõ nghĩa vụ pháp lý với dữ liệu khách theo NĐ 13/2023 và Luật BVDLCN 2025 (Q1 trong plan F1) | TB | Cao | Lấy kết luận pháp lý trước G2 của F3; stack đổi được vùng hosting; VPS trong nước làm dự phòng | Hữu | Mở |
| R-003 | Lộ tài khoản chủ thương hiệu do mật khẩu yếu hoặc bị lộ, MVP chưa có 2FA (TM-01, TM-02) | Thấp | Cao | argon2id, mật khẩu tối thiểu 12 ký tự, giới hạn lần thử, session lưu ở DB có thể thu hồi; xem xét 2FA sau MVP | Hữu | Chấp nhận |
| R-004 | Một đường ghi mới quên giao thức khóa, kiểm version hoặc kiểm quyền (ADR-0002, TM-03) | TB | TB | Helper bắt buộc withLocationLock và authorize tập trung, test bảng quyền, test VC-3/VC-4 tham số hóa trên mọi hàm ghi, review ở mỗi G4 | Hữu | Mở |
| R-005 | Nhân viên có quyền chép dữ liệu khách ra ngoài | Thấp | TB | Quyền theo cơ sở; MVP không có chức năng xuất file; quy định nội bộ của chủ thương hiệu | Hữu | Chấp nhận |