> Thiết lập từng bước nằm ở `docs/SETUP.md`. File này giải thích cách vận hành.

# Môi trường làm việc kiểu doanh nghiệp: hướng dẫn thiết lập

Cách vận hành: chủ dự án duyệt, agent làm việc theo quy trình có cổng, mọi thứ để lại dấu vết.

## Cần làm một lần (trên GitHub)
1. Settings → Branches → rule cho `main`: bắt buộc PR, bắt buộc review từ Code Owner, bắt buộc CI pass, cấm force push.
2. Bật Dependabot alerts và Secret scanning.
3. Tạo Project (kanban) với các cột: Tiếp nhận, Yêu cầu, Thiết kế, Kế hoạch, Cài đặt, Kiểm thử/Review, Phát hành, Xong.
4. Sửa `.github/CODEOWNERS` đúng tên GitHub của bạn.

## Cần làm một lần (trong repo)
1. Điền `CLAUDE.md` (tên, mô tả, lệnh).
2. Điền tên bạn vào `docs/process/ROLES.md`.
3. Chạy `claude` rồi `/memory` để kiểm tra các file được nạp; gõ `/` để thấy các lệnh `/status`, `/handoff`, `/gate`, `/review`, `/release-check`.
4. **Kiểm thử quyền:** thử bảo Claude "sửa file .claude/settings.json" (phải bị hỏi), "chạy git push" (phải bị hỏi), "chạy gh pr merge" (phải bị chặn). Quy tắc quyền khác nhau giữa các phiên bản, nên luôn kiểm tra.

## Vòng làm việc mỗi yêu cầu
1. Đưa yêu cầu → skill `intake-request` → G0.
2. P1 → `/handoff` → bạn duyệt G1 (bình luận `APPROVED G1` trong issue).
3. P2, P3 tương tự (G2, G3).
4. P4-P5: `implementer` cài đặt, `test-engineer` test, `/review`, mở PR; bạn duyệt G4 và merge.
5. P6: `/release-check`; bạn duyệt G5, tự tạo tag/release.
6. P7: bảo trì, sự cố, đóng issue (G6).
Hỏi tình hình bất kỳ lúc nào bằng `/status`; kiểm tra điều kiện một cổng bằng `/gate G2`.

## Giới hạn cần biết
- Subagent chỉ giới hạn được theo công cụ, không theo đường dẫn. Quy tắc "chỉ ghi vào docs/" là chỉ dẫn, chỉ đáng tin khi có thêm rule quyền hoặc review diff của bạn.
- Skill và subagent là chỉ dẫn cho model; điều bắt buộc phải được ép bằng quyền, CI và branch protection.
- Quy trình nặng cho việc nhỏ sẽ làm chậm bạn: dùng nhánh "công việc nhỏ" trong WORKFLOW.md.
