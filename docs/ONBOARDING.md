# Hướng dẫn cho người mới (và cho chính bạn sau 3 tháng)

## 15 phút đầu
1. Đọc `README.md`, rồi `docs/architecture.md` và `docs/glossary.md`.
2. Đọc `docs/process/WORKFLOW.md` (phase, cổng) và `docs/process/POLICIES.md` (điều không được làm).
3. Cài công cụ: git, GitHub CLI (`gh auth login`), Claude Code, Docker nếu dùng devcontainer, và pre-commit (`pre-commit install`).
4. Chạy `bash scripts/check.sh`; phải xanh trước khi làm gì khác.

## Làm việc hằng ngày
- Mở `claude` ở thư mục dự án (hoặc trong devcontainer). Gõ `/status` để biết đang ở đâu.
- Một việc = một issue = một nhánh = (nếu song song) một worktree. Xem `docs/process/ISOLATION.md`.
- Hết phase: `/handoff`, đọc báo cáo, trả lời `APPROVED Gx <ngày>` trong issue hoặc yêu cầu sửa.
- Cuối buổi: `/usage`, commit, cập nhật tài liệu nếu đổi thiết kế.

## Khi gặp sự cố
- Agent làm sai điều đã dặn: ghi vào `docs/reports/metrics.md` cột "Điều agent hay làm sai" rồi bổ sung `CLAUDE.md` hoặc chính sách.
- Sự cố sản phẩm: `docs/process/INCIDENT.md` và `docs/runbooks/`.

## Bản đồ tài liệu
| Cần gì | Xem |
| --- | --- |
| Quy trình, cổng | `docs/process/WORKFLOW.md` |
| Vai trò | `docs/process/ROLES.md` |
| Môi trường, triển khai | `docs/process/ENVIRONMENTS.md` |
| Vận hành, sao lưu | `docs/process/OPERATIONS.md` |
| Chi phí | `docs/process/COST.md` |
| Số đo | `docs/process/METRICS.md` |
| Quyết định thiết kế | `docs/adr/` |
