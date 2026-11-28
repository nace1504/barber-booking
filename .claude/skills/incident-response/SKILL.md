---
name: incident-response
description: "Xử lý sự cố: ổn định, điều tra, khắc phục, rút kinh nghiệm. Dùng khi hệ thống lỗi nghiêm trọng hoặc nghi ngờ lộ dữ liệu."
---
1. Báo ngay chủ dự án: tác động và mức độ. Nghi ngờ lộ secret thì nêu việc cần thu hồi khóa.
2. Ổn định: đề xuất biện pháp giảm thiểu (tắt tính năng, rollback). Chờ chủ dự án duyệt trước khi thực hiện hành động ảnh hưởng ngoài repo.
3. Điều tra: ghi dòng thời gian, nguyên nhân gốc, phạm vi ảnh hưởng.
4. Khắc phục theo skill `bugfix`.
5. Rút kinh nghiệm: viết postmortem không đổ lỗi tại `docs/reports/incidents/<ngày>-<tên>.md` (điều gì xảy ra, vì sao, việc cần làm để không lặp lại).
6. Cập nhật `docs/process/RISK-REGISTER.md` và quy trình nếu cần.
