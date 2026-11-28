---
name: dependency-update
description: "Cập nhật dependency an toàn theo PR của Dependabot hoặc khi có cảnh báo lỗ hổng."
---
1. Đọc thay đổi: phiên bản cũ → mới, changelog, mức độ (patch/minor/major), lý do (lỗ hổng hay nâng cấp thường).
2. Đánh giá rủi ro: thay đổi phá vỡ tương thích, gói còn được bảo trì không, có tên gói lạ hoặc mới đổi chủ.
3. Cập nhật trên nhánh riêng `chore/deps-<tên>`; chạy toàn bộ test và lint.
4. Ghi kết quả và rủi ro vào mô tả PR.
5. Không merge. Bản major hoặc có rủi ro cao cần chủ dự án duyệt rõ ràng.
