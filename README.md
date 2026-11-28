# Barber Booking

<Mô tả 1-2 câu.>

Template dự án hoàn chỉnh cho làm việc với **Claude Code** theo kiểu doanh nghiệp: chủ dự án duyệt,
agent làm việc theo quy trình có cổng, chính sách, vai trò và dấu vết. Không phụ thuộc ngôn ngữ;
phần theo stack nằm trong `addons/` và bị xóa sau khi khởi tạo.

## Có gì trong template

| Nhóm | Nội dung | Vị trí |
| --- | --- | --- |
| Ngữ cảnh | Hiến chương cho agent, bản đồ kiến trúc, thuật ngữ, ADR, mẫu CLAUDE.md cho module | `CLAUDE.md`, `docs/architecture.md`, `docs/glossary.md`, `docs/adr/`, `docs/templates/` |
| Quy trình | 8 phase, cổng G0-G6, chính sách, vai trò (RACI), DoD, phát hành, sự cố, rủi ro | `docs/process/` |
| Nhân sự agent | 8 agent chuyên trách | `.claude/agents/` |
| Kỹ năng | 13 skill cho từng việc (tiếp nhận, spec, plan, tasks, ADR, threat model, bugfix, review, release, sự cố, docs, dependency, báo cáo) | `.claude/skills/` |
| Lệnh | `/status` `/handoff` `/gate` `/review` `/release-check` | `.claude/commands/` |
| Ép buộc | Quyền allow/ask/deny; hook chặn commit trên main, chặn ghi file bí mật, chạy check trước khi dừng | `.claude/settings.json`, `.claude/hooks/` |
| CI/CD | CI gọi `scripts/check.sh`; quét secret, dependency, CodeQL; deploy staging và production có duyệt | `.github/workflows/` |
| Quản trị GitHub | CODEOWNERS, issue và PR template, Dependabot | `.github/` |
| Cách ly | devcontainer, hướng dẫn worktree | `.devcontainer/`, `docs/process/ISOLATION.md` |
| Vận hành | Giám sát, sao lưu, runbook, chi phí, số đo, onboarding | `docs/process/`, `docs/runbooks/`, `docs/ONBOARDING.md` |
| Bảo mật | pre-commit (gitleaks), SECURITY.md, `.env.example`, deny secret | gốc repo |
| Stack | Add-on `python`, `node` (CI, format, lint, dependabot) | `addons/` |

## Dùng cho dự án mới
1. Đẩy lên GitHub, bật **Settings → Template repository**.
2. Tạo repo mới từ template, clone về.
3. Làm theo `docs/SETUP.md` (khoảng 30-45 phút).

## Nguyên tắc
- Điều bắt buộc đặt ở nơi **ép được** (quyền, hook, CI, branch protection); `CLAUDE.md` và skill chỉ là chỉ dẫn.
- Mọi thứ trong template là điểm khởi đầu: sửa theo dự án rồi cập nhật ngược lại template.
- Chưa kiểm thử trên Claude Code thật: chạy các bước kiểm thử ở `docs/SETUP.md` Bước 8 một lần.
