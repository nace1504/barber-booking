---
name: write-plan
description: "Viết plan.md thiết kế kỹ thuật cho tính năng đã có spec duyệt: phương án, kiến trúc, dữ liệu, rủi ro, kiểm thử. Dùng ở phase P2 trước cổng G2."
---
# Viết thiết kế (P2)

Đầu vào: `spec.md` đã qua G1. Đầu ra: `docs/features/<id>-<tên>/plan.md`.

1. Đọc spec, `docs/architecture.md`, `docs/adr/`, `docs/process/POLICIES.md`.
2. Dùng mẫu `docs/templates/plan.md`. Nêu tối thiểu 2 phương án với đánh đổi, rồi khuyến nghị một.
3. Quyết định quan trọng: gọi skill `write-adr`. Có xác thực, dữ liệu nhạy cảm hoặc mạng: gọi skill `threat-model`.
4. Nêu chiến lược kiểm thử cho từng tiêu chí chấp nhận và kế hoạch rollback nếu có thay đổi dữ liệu.
5. Cập nhật `docs/architecture.md` nếu đổi module hoặc luồng dữ liệu.
6. Chạy `/handoff` để xin duyệt G2.
