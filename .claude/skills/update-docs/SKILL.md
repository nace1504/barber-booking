---
name: update-docs
description: "Đồng bộ tài liệu với code hiện tại. Dùng sau khi hoàn thành feature hoặc khi nghi tài liệu lỗi thời."
---
1. Xem thay đổi (`git diff`, `git log`) và các tài liệu liên quan.
2. Cập nhật `docs/architecture.md` nếu module hoặc luồng dữ liệu đổi.
3. Cập nhật `docs/glossary.md` với thuật ngữ mới; README với cách cài/chạy nếu đổi.
4. Cập nhật `CLAUDE.md` của module bị ảnh hưởng.
5. Nếu có quyết định thiết kế chưa ghi, đề xuất ADR (dùng skill `write-adr`).
6. Chỗ không chắc: ghi câu hỏi mở, không đoán.
