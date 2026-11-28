---
name: threat-model
description: "Phân tích mối đe dọa cho một thiết kế hoặc feature. Dùng ở phase Thiết kế, đặc biệt khi có xác thực, dữ liệu nhạy cảm hoặc giao tiếp mạng."
---
1. Xác định tài sản cần bảo vệ và ranh giới tin cậy (ai/cái gì được tin).
2. Vẽ luồng dữ liệu ngắn (điểm vào, xử lý, nơi lưu, điểm ra).
3. Với mỗi thành phần, xét theo STRIDE: giả mạo, can thiệp, chối bỏ, lộ thông tin, từ chối dịch vụ, nâng quyền.
4. Lập bảng: mối đe dọa | khả năng | tác động | biện pháp giảm thiểu | còn tồn dư.
5. Biện pháp nào cần code thì thêm thành yêu cầu phi chức năng (NFR-xxx).
6. Ghi rủi ro còn lại vào `docs/process/RISK-REGISTER.md` và trình chủ dự án duyệt.
Lưu kết quả ở `docs/reports/<feature>/threat-model.md`.
