---
name: write-spec
description: "Viết đặc tả yêu cầu spec.md cho một tính năng: bối cảnh, phạm vi, yêu cầu có ID, tiêu chí chấp nhận, câu hỏi mở. Dùng ở phase P1 trước cổng G1."
---
# Viết đặc tả (P1)

Đầu vào: issue đã qua G0. Đầu ra: `docs/features/<id>-<tên>/spec.md`.

1. Đọc issue, `docs/architecture.md`, `docs/glossary.md`, spec liên quan.
2. Dùng mẫu `docs/templates/spec.md`. Mô tả cái gì và vì sao, **không** mô tả cài đặt.
3. Mỗi yêu cầu có ID (FR-001, NFR-001) và tiêu chí chấp nhận đo kiểm được dạng Given/When/Then.
4. Ghi rõ ngoài phạm vi. Mọi chỗ chưa chắc ghi vào "Câu hỏi mở" thay vì tự đoán.
5. Dừng và hỏi chủ dự án các câu hỏi mở. Khi trả lời xong thì cập nhật spec.
6. Chạy `/handoff` để xin duyệt G1.
