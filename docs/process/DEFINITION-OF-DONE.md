# Định nghĩa "xong" (DoD)

Một feature/thay đổi chỉ được coi là xong khi **tất cả** mục sau đạt:

- [ ] Mọi tiêu chí chấp nhận (FR/NFR) có ít nhất một test, test pass.
- [ ] Lint và CI xanh.
- [ ] Review chất lượng và bảo mật xong, không còn mục "phải sửa".
- [ ] Không có secret trong diff; không thêm dependency chưa được duyệt.
- [ ] Tài liệu đã cập nhật (architecture, glossary, CLAUDE.md module, README nếu cần).
- [ ] Quyết định thiết kế quan trọng đã có ADR.
- [ ] Báo cáo từng phase đã lưu ở `docs/reports/<feature>/`.
- [ ] PR liên kết issue, đủ mô tả, đã được chủ dự án duyệt.

## Định nghĩa "sẵn sàng" (DoR) để bắt đầu cài đặt

- [ ] G1, G2, G3 đã được duyệt.
- [ ] Task nhỏ, có thứ tự, có liên kết yêu cầu.
- [ ] Không còn câu hỏi mở chặn việc làm.
