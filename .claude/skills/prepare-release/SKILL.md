---
name: prepare-release
description: "Chuẩn bị phát hành: kiểm tra điều kiện, soạn changelog và ghi chú phiên bản. Chỉ chuẩn bị, không triển khai."
---
1. Kiểm tra điều kiện (theo `docs/process/RELEASE.md`): CI xanh, các PR đã duyệt, không còn mục "phải sửa", tài liệu đã cập nhật.
2. Liệt kê thay đổi từ lần phát hành trước bằng `git log`; nhóm theo feat / fix / chore.
3. Đề xuất số phiên bản theo SemVer và nêu lý do.
4. Soạn `CHANGELOG.md` và ghi chú phiên bản; nêu rõ thay đổi phá vỡ tương thích và rủi ro.
5. Ghi kế hoạch rollback.
6. Lưu `docs/reports/<release>/release-readiness.md`, dừng và xin duyệt G5. Không tạo tag, release hay deploy.
