---
name: code-review
description: "Chạy review đầy đủ cho thay đổi hiện tại bằng hai reviewer độc lập và tổng hợp kết quả. Dùng trước khi mở PR."
---
1. Lấy phạm vi thay đổi bằng `git diff` so với nhánh chính.
2. Giao cho agent `code-reviewer` và `security-reviewer`, mỗi agent làm độc lập.
3. Tổng hợp thành một danh sách: phải sửa / nên sửa / gợi ý; loại bỏ trùng lặp.
4. Ghi vào `docs/reports/<feature>/review.md`.
5. Có mục "phải sửa" thì giao `implementer` sửa rồi review lại. Không tự bỏ qua mục nào.
6. Chỉ khi hết mục "phải sửa" mới đề nghị chủ dự án duyệt G4.
