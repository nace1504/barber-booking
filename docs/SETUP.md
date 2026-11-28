# Hướng dẫn setup dự án mới (Windows / PowerShell)

Làm lần lượt, xong mỗi bước thì commit. Phần `<...>` là chỗ bạn tự điền.
Hook dùng `bash`: trên Windows cần cài **Git for Windows** (có Git Bash).

## Bước 0: Điều kiện
Git, GitHub CLI (`gh auth login`), Claude Code, Docker (nếu dùng devcontainer), runtime của stack
(Python 3.11+ hoặc Node 20+). Kiểm tra: `git --version`, `gh --version`, `claude --version`.

## Bước 1: Tạo dự án từ template
```powershell
gh repo create ten-du-an --private --template <user>/project-template --clone
cd ten-du-an
git config user.name "<tên>" ; git config user.email "<email>"
```
Không dùng `gh`: bấm **Use this template** trên GitHub rồi `git clone`.

## Bước 2: Khởi tạo theo stack
```powershell
.\scripts\init-project.ps1 -Name "Ten Du An" -GitHubUser "<ten-github>" -Stack python   # hoặc node, none
git add . ; git commit -m "chore: init project from template"
```
Script chép add-on, điền tên dự án, CODEOWNERS, ngôn ngữ CodeQL, rồi xóa `addons/`.
Nếu PowerShell chặn: `Set-ExecutionPolicy -Scope Process Bypass`. Stack khác (go, java...): chọn `none`,
rồi tự điền `scripts/check.sh`, `scripts/format.sh`, bước setup trong `.github/workflows/ci.yml`, ngôn ngữ trong `security.yml`, và `dependabot.yml`.

## Bước 3: Điền thông tin dự án
- `CLAUDE.md`: mô tả, lệnh cài đặt/chạy.
- `docs/architecture.md`: tổng quan, module (điền dần).
- `docs/process/POLICIES.md`: đọc và sửa chính sách cho khớp dự án (ví dụ ngưỡng coverage).
- `docs/process/OPERATIONS.md`: bỏ qua nếu dự án chưa chạy thật.
- `.env.example` là mẫu (commit); tự tạo `.env` thật từ mẫu (git bỏ qua).

## Bước 4: Công cụ kiểm chứng
Python:
```powershell
python -m venv .venv ; .venv\Scripts\activate
pip install -e ".[dev]"
pre-commit autoupdate ; pre-commit install
mkdir src, tests
bash scripts/check.sh
```
Node: `npm init -y`, thêm script `lint`, `test` (và `format` nếu có) vào `package.json`, rồi `bash scripts/check.sh`.
Với `none`: viết `scripts/check.sh` rồi chạy thử cho tới khi xanh. Hook Stop và CI đều dựa vào file này.

## Bước 5: Thiết lập GitHub (một lần)
1. **Branch protection** cho `main`: bắt buộc PR, bắt buộc review từ Code Owner, bắt buộc status check (`ci`, `security / secrets`, `security / dependency-review`, `security / codeql`), cấm force push.
2. **Code security:** bật Dependabot alerts, Secret scanning + Push protection, Code scanning.
3. **Environments:** tạo `staging` và `production`; `production` đặt Required reviewers = bạn. Chi tiết: `docs/process/ENVIRONMENTS.md`.
4. **Project (kanban)** với cột: Tiếp nhận, Yêu cầu, Thiết kế, Kế hoạch, Cài đặt, Kiểm thử/Review, Phát hành, Xong.
5. Điền lệnh triển khai thật trong `.github/workflows/deploy.yml` khi sẵn sàng phát hành.
Lưu ý: `gitleaks-action` cần license nếu repo thuộc organization.

## Bước 6 (tùy chọn): MCP
Khi thật sự cần: `Copy-Item .mcp.example.json .mcp.json`, giữ server cần dùng, `claude mcp list` để kiểm tra.
Trên Windows nếu `npx` lỗi: `"command": "cmd", "args": ["/c", "npx", "-y", "..."]`. Chỉ cài MCP từ nguồn tin cậy, quyền tối thiểu.

## Bước 7 (tùy chọn): Cách ly
Việc rủi ro hoặc chạy tự động: mở trong devcontainer. Nhiều việc song song: dùng worktree. Xem `docs/process/ISOLATION.md`.

## Bước 8: Kiểm thử môi trường (bắt buộc, một lần)
Mở `claude` trong thư mục dự án rồi thử:
1. `/memory` thấy `CLAUDE.md`; gõ `/` thấy `/status /handoff /gate /review /release-check` và các skill.
2. `/hooks` thấy 3 loại hook (PreToolUse, PostToolUse, Stop).
3. Ở nhánh `main`, bảo Claude commit một file thử: phải bị CHẶN.
4. Bảo Claude ghi vào `.env`: phải bị CHẶN. Ghi `.env.example`: được.
5. Bảo Claude sửa `.claude/settings.json` hoặc chạy `git push`: phải bị HỎI. `gh pr merge`: phải bị CHẶN.
6. Làm hỏng một test, bảo Claude sửa file rồi dừng: hook Stop phải ép nó sửa tiếp.
Quy tắc quyền có thể khác giữa các phiên bản; nếu lệch, sửa `.claude/settings.json`.
Cuối cùng: `git commit -m "chore: environment verified"`.

## Vòng làm việc mỗi yêu cầu
1. Đưa yêu cầu cho Claude (skill `intake-request`) → bạn xác nhận G0.
2. P1 `write-spec` → `/handoff` → bạn bình luận `APPROVED G1 <ngày>` trong issue.
3. P2 `write-plan` (+ ADR, threat model) → G2. P3 `write-tasks` → G3.
4. P4-P5: `implementer` làm từng task trên nhánh `feat/<id>-<tên>`, `test-engineer` test, `/review`, mở PR → bạn duyệt G4 và tự merge.
5. P6: `/release-check` → G5 → bạn tạo tag; production chờ bạn duyệt trên GitHub.
6. P7: bảo trì, sự cố, đóng issue (G6).
Hỏi tình hình bất kỳ lúc nào: `/status`. Kiểm tra điều kiện một cổng: `/gate G2`. Việc nhỏ: xem nhánh "công việc nhỏ" trong `docs/process/WORKFLOW.md`.

## Quy tắc vàng
- Điều bắt buộc đặt vào quyền, hook, CI, branch protection; đừng chỉ viết trong CLAUDE.md.
- Không merge code AI viết mà chưa đọc và chưa có test.
- Mỗi lần thấy mình lặp một việc, biến nó thành skill/hook rồi cập nhật lại template.
- Khi dự án xong hoặc sau mỗi vài tính năng: xem `docs/process/METRICS.md`, cải tiến quy trình.
