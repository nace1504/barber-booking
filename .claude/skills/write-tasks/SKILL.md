---
name: write-tasks
description: "Chia plan đã duyệt thành tasks.md nhỏ, có thứ tự, kèm bảng truy vết yêu cầu-task. Dùng ở phase P3 trước cổng G3."
---
# Chia task (P3)

Đầu vào: `spec.md` và `plan.md` đã qua G1, G2. Đầu ra: `docs/features/<id>-<tên>/tasks.md`.

1. Dùng mẫu `docs/templates/tasks.md`. Mỗi task: ID (T001...), việc cụ thể, file dự kiến chạm, yêu cầu liên quan (FR/NFR), cách kiểm chứng.
2. Task đủ nhỏ để một commit; có thứ tự phụ thuộc; việc test đi cùng hoặc trước việc cài đặt.
3. **Kiểm tra truy vết:** lập bảng yêu cầu ↔ task. Yêu cầu không có task, hoặc task không trỏ về yêu cầu nào, là lỗi cần sửa trước khi trình.
4. Kiểm tra task không mâu thuẫn với plan hay `POLICIES.md`.
5. Chạy `/handoff` để xin duyệt G3.
