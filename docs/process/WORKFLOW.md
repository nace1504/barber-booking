# Quy trình làm việc

Chủ dự án là người duy nhất duyệt các cổng (G1-G6). Agent làm việc, bàn giao qua file, rồi **dừng chờ duyệt**.

## Tổng quan

| Phase | Người làm (agent) | Sản phẩm bàn giao | Cổng duyệt |
| --- | --- | --- | --- |
| P0 Tiếp nhận | Điều phối + `intake-request` | Issue có cấu trúc, phân loại, kích thước | G0: xác nhận làm |
| P1 Yêu cầu | `requirements-analyst` | `docs/features/<id>/spec.md`, tiêu chí chấp nhận có ID, câu hỏi mở | **G1** |
| P2 Thiết kế | `architect` | `docs/features/<id>/plan.md`, ADR, threat model, cập nhật architecture | **G2** |
| P3 Kế hoạch | Điều phối + `write-tasks` | `tasks.md`, bảng truy vết yêu cầu ↔ task | **G3** |
| P4 Cài đặt | `implementer` | Commit trên nhánh feature, test pass cục bộ | (không có cổng riêng, gộp vào G4) |
| P5 Kiểm thử và review | `test-engineer`, `code-reviewer`, `security-reviewer` | Báo cáo test, báo cáo review, PR mở | **G4** |
| P6 Phát hành | `release-engineer` | Changelog, ghi chú phiên bản, kế hoạch rollback | **G5** |
| P7 Vận hành và bảo trì | `bugfix`, `incident-response`, `update-docs` | Sửa lỗi, postmortem, tài liệu cập nhật | G6: đóng issue |

## Tiêu chí ra của từng cổng

**G0:** loại yêu cầu và kích thước đã rõ; chủ dự án xác nhận làm.
**G1:** mọi tiêu chí chấp nhận đo kiểm được và có ID; không còn câu hỏi mở chưa trả lời; phạm vi và ngoài phạm vi ghi rõ.
**G2:** có phương án đã so sánh; ADR cho quyết định quan trọng; threat model nếu có xác thực/dữ liệu nhạy cảm/mạng; không vi phạm `POLICIES.md`.
**G3:** mỗi task nhỏ, có thứ tự và liên kết tới yêu cầu; mọi yêu cầu có ít nhất một task và mọi task trỏ về một yêu cầu (bảng truy vết đầy đủ).
**G4:** CI xanh; mỗi tiêu chí chấp nhận có test; không còn mục "phải sửa" trong review; tài liệu đã cập nhật; PR đủ mô tả.
**G5:** điều kiện phát hành đạt; changelog và ghi chú phiên bản; có kế hoạch rollback.
**G6:** vấn đề đã xử lý, tài liệu và ADR cập nhật; nếu là sự cố thì có postmortem.

## Quy tắc bàn giao và duyệt

1. Cuối phase, Điều phối chạy `/handoff`: kiểm tra tiêu chí ra, viết `docs/reports/<feature>/<phase>-handoff.md`, trình tóm tắt rồi **dừng**.
2. Chủ dự án duyệt hoặc yêu cầu sửa. Duyệt ghi bằng bình luận trong issue: `APPROVED G2 <ngày>`.
3. Chỉ khi có bình luận duyệt thì phase tiếp theo mới bắt đầu. Bị yêu cầu sửa thì lặp lại phase.
4. Thay đổi phạm vi giữa chừng quay về G1; thay đổi thiết kế quay về G2.
5. Công việc nhỏ (sửa lỗi, đổi tên, chỉnh tài liệu): bỏ qua P1-P3 nhưng **vẫn phải qua G4**.

## Nhánh, commit, PR

- Mỗi issue một nhánh: `feat/<id>-<tên>`, `fix/<id>-<tên>`, `chore/<tên>`.
- Commit theo Conventional Commits, nhỏ và thường xuyên.
- PR luôn liên kết issue, dùng mẫu PR, và chỉ chủ dự án merge.
- Không đẩy trực tiếp lên `main`.

## Khẩn cấp (hotfix)

Sự cố nghiêm trọng: dùng skill `incident-response`; hotfix vẫn qua test và review, nhưng có thể rút gọn P1-P3. Chủ dự án duyệt G4 và G5 trực tiếp, và postmortem bắt buộc sau đó.
