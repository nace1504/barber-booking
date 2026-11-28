# Chính sách bảo mật

- Không commit secret. Dùng biến môi trường; mẫu ở `.env.example`.
- Phát hiện lỗ hổng: báo riêng cho chủ repo, không mở issue công khai.
- Dependency được theo dõi bằng Dependabot; PR cập nhật cần được xem trước khi merge.
- MCP server, hook và template bên thứ ba chạy code trên máy: đọc kỹ trước khi cài.
