---
name: status-report
description: "Báo cáo tiến độ cho chủ dự án. Dùng khi được yêu cầu cập nhật tình hình hoặc ở cuối mỗi phase."
---
Trình bày ngắn gọn theo mẫu:
1. **Đang ở đâu:** feature, phase, cổng tiếp theo.
2. **Đã xong:** liệt kê kèm liên kết (issue, PR, commit, báo cáo).
3. **Đang làm / bị chặn:** nêu lý do và cần ai quyết định gì.
4. **Rủi ro mới:** nếu có.
5. **Cần chủ dự án quyết định:** danh sách việc cần duyệt, mỗi mục một dòng.
Lấy số liệu từ `git log`, `gh issue list`, `gh pr list`, `docs/reports/`. Không bịa; thiếu dữ liệu thì nói thiếu.
