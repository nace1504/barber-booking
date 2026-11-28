---
name: bugfix
description: "Quy trình sửa lỗi. Dùng khi có báo lỗi hoặc hành vi sai cần sửa."
---
Làm đúng thứ tự, không bỏ bước:
1. Tái hiện lỗi; ghi các bước, kết quả thực tế so với mong đợi.
2. Viết một test thất bại mô tả đúng lỗi; chạy để xác nhận nó fail.
3. Tìm nguyên nhân gốc, nói rõ trước khi sửa.
4. Sửa nhỏ nhất có thể; không refactor lan man.
5. Chạy test: test mới pass, test cũ không hỏng.
6. Nếu lỗi do thiết kế hoặc spec sai, cập nhật tài liệu tương ứng.
7. Commit `fix: <mô tả>` trên nhánh `fix/<id>-<tên>`, rồi chạy review (G4).
