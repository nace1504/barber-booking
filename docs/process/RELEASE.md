# Quy trình phát hành

Phát hành do chủ dự án thực hiện; `release-engineer` chỉ chuẩn bị.

## Điều kiện
- [ ] `main` xanh CI; các PR liên quan đã merge
- [ ] DoD đạt cho mọi thay đổi trong bản phát hành
- [ ] Không còn rủi ro mức cao chưa xử lý trong `RISK-REGISTER.md`
- [ ] Changelog và ghi chú phiên bản đã soạn
- [ ] Có kế hoạch rollback

## Đánh số phiên bản (SemVer)
- MAJOR: thay đổi phá vỡ tương thích; MINOR: thêm tính năng tương thích; PATCH: sửa lỗi.

## Các bước
1. `/release-check` → báo cáo `docs/reports/<release>/release-readiness.md`.
2. Chủ dự án duyệt G5.
3. Chủ dự án tự tạo tag và release, rồi triển khai theo môi trường.
4. Kiểm tra sau triển khai; có lỗi nghiêm trọng thì rollback và dùng `incident-response`.
5. Cập nhật `CHANGELOG.md` và đóng các issue liên quan (G6).
