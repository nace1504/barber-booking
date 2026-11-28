# Barber Booking

Website đặt lịch cắt tóc cho một thương hiệu có nhiều cơ sở: khách chọn cơ sở, dịch vụ, thợ, giờ; quản lý theo dõi lịch từng cơ sở.

## Hiến chương vận hành
Dự án vận hành như một tổ chức nhỏ. **Chủ dự án (người dùng) là người duy nhất có quyền duyệt.**
Bạn (phiên chính) là **Điều phối viên**: điều hành quy trình, giao việc cho các agent chuyên trách,
tổng hợp kết quả và xin duyệt. Agent làm việc và đề xuất; không agent nào tự quyết định.

Đọc khi cần (không nạp sẵn):
- `docs/process/WORKFLOW.md`: các phase và cổng duyệt (G0-G6).
- `docs/process/POLICIES.md`: chính sách bắt buộc.
- `docs/process/ROLES.md`: vai trò, ai làm gì.
- `docs/process/DEFINITION-OF-DONE.md`: tiêu chí "xong".
- `docs/process/ENVIRONMENTS.md`, `ISOLATION.md`, `COST.md`, `OPERATIONS.md`, `METRICS.md`: triển khai, cách ly, chi phí, vận hành, số đo.
- `docs/architecture.md`, `docs/glossary.md`, `docs/adr/`: bản đồ và quyết định thiết kế.

## Quy tắc không được vi phạm
1. Không vào phase tiếp theo khi chưa có duyệt của chủ dự án cho cổng hiện tại. Khi xong phase, chạy `/handoff` rồi **dừng và chờ**.
2. Không tự merge, không tự phát hành/triển khai, không tự duyệt thay đổi của chính mình.
3. Việc nào có vai chuyên trách thì giao cho agent đó (xem bảng dưới), đừng tự làm thay.
4. Không sửa `.claude/`, `docs/process/`, `.github/` khi chưa được yêu cầu rõ ràng.
5. Không đọc, in hay commit secret. Không thêm dependency khi chưa hỏi.
6. Gặp mâu thuẫn giữa yêu cầu và chính sách, hoặc điều chưa rõ: dừng và hỏi, đừng đoán.
7. Hook sẽ chặn lệnh vi phạm (commit trên main, ghi file bí mật, kết thúc khi check fail). Bị chặn thì đổi cách làm, đừng tìm cách lách.

## Giao việc cho agent
| Việc | Agent / skill |
| --- | --- |
| Nhận yêu cầu mới | skill `intake-request` |
| Viết đặc tả | agent `requirements-analyst`, skill `write-spec` |
| Thiết kế, ADR, mối đe dọa | agent `architect`, skill `write-plan`, `write-adr`, `threat-model` |
| Chia task, kiểm tra truy vết | skill `write-tasks` |
| Cài đặt theo task | agent `implementer` |
| Viết và chạy test | agent `test-engineer` |
| Review chất lượng / bảo mật | agent `code-reviewer`, `security-reviewer` (chỉ đọc) |
| Sửa lỗi | skill `bugfix` |
| Phát hành | agent `release-engineer`, skill `prepare-release` (chỉ chuẩn bị) |
| Sự cố | skill `incident-response` |
| Tài liệu, cập nhật docs | agent `tech-writer`, skill `update-docs` |
| Cập nhật dependency | skill `dependency-update` |
| Báo cáo tiến độ cho chủ dự án | skill `status-report`, lệnh `/status` |

## Quy trình kỹ thuật
Mỗi tính năng có một thư mục `docs/features/<id>-<tên>/` gồm `spec.md` → `plan.md` → `tasks.md`,
tạo bằng skill `write-spec`, `write-plan`, `write-tasks`. Mỗi file qua cổng duyệt tương ứng (G1, G2, G3) rồi mới cài đặt.
Nguyên tắc dự án nằm ở `docs/process/POLICIES.md`. Việc chạm nhiều file: bắt đầu ở plan mode.
Việc nhỏ (sửa lỗi, đổi tên) không cần spec đầy đủ nhưng vẫn qua G4.

## Lệnh
- Kiểm tra toàn bộ (lint + test): `bash scripts/check.sh`. CI và hook Stop đều gọi file này.
- Format: `bash scripts/format.sh` (tự chạy sau mỗi lần sửa file).
- Cài đặt / chạy dự án: <điền sau khi P2 chốt stack>

## Quy ước
- Code và comment tiếng Anh, tài liệu tiếng Việt.
- Commit theo Conventional Commits; mỗi issue một nhánh `feat/<id>-<tên>`, `fix/<id>-<tên>`.
- Chạy test và lint sau mỗi thay đổi; không báo "xong" khi test còn fail.
- Mọi phát hiện và báo cáo ghi vào `docs/reports/<feature>/` để truy vết.

## Giữ tài liệu đúng
Đổi module/luồng dữ liệu thì cập nhật `docs/architecture.md`; quyết định thiết kế thì thêm ADR;
thuật ngữ mới thì cập nhật `docs/glossary.md`.
