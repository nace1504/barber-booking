# Quy trình sự cố

## Mức độ
- **S1:** lộ dữ liệu/secret, hệ thống ngừng hoạt động.
- **S2:** tính năng chính lỗi, có cách tạm thời.
- **S3:** lỗi nhỏ, ảnh hưởng ít.

## Các bước
1. Phát hiện và báo chủ dự án ngay (mức độ, tác động).
2. Ổn định: giảm thiểu, rollback hoặc tắt tính năng sau khi chủ dự án duyệt.
3. Điều tra: dòng thời gian, nguyên nhân gốc, phạm vi.
4. Khắc phục theo skill `bugfix`; hotfix vẫn qua test và review.
5. Postmortem tại `docs/reports/incidents/<ngày>-<tên>.md`: chuyện gì xảy ra, vì sao, việc cần làm, người phụ trách, hạn.
6. Cập nhật `RISK-REGISTER.md` và quy trình nếu cần.

Nghi ngờ lộ secret: thu hồi và đổi khóa **trước**, dọn lịch sử git sau.
