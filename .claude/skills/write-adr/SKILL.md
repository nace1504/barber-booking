---
name: write-adr
description: "Ghi một quyết định thiết kế quan trọng thành ADR. Dùng khi chọn công nghệ, kiến trúc hay đánh đổi đáng kể."
---
1. Xem `docs/adr/` để lấy số thứ tự tiếp theo và tránh trùng quyết định cũ.
2. Chép `docs/adr/0000-template.md` thành `docs/adr/NNNN-<tên-ngắn>.md`.
3. Điền: bối cảnh, quyết định, ít nhất 2 phương án đã loại kèm lý do, hệ quả.
4. Trạng thái ban đầu là "Đề xuất". Chỉ chủ dự án được chuyển sang "Chấp nhận".
5. Nếu thay thế ADR cũ, ghi liên kết hai chiều.
6. Cập nhật `docs/architecture.md` nếu quyết định đổi cấu trúc.
