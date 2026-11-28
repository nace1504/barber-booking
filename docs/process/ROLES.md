# Vai trò và trách nhiệm

## Người

| Vai | Người | Trách nhiệm |
| --- | --- | --- |
| Chủ dự án (Product Owner, Tech Lead, Reviewer, Release Manager) | nace1504 | Quyết định làm gì; duyệt cổng G0-G6; merge; phát hành |

Một người đội nhiều "mũ". Quy tắc: không duyệt thay đổi của mình bằng cùng một mũ; để reviewer agent soi trước rồi duyệt sau, tách thời điểm.

## Agent (nhân viên)

| Agent | Vai tương đương | Được làm | Không được làm |
| --- | --- | --- | --- |
| Điều phối (phiên chính) | Quản lý dự án | Điều hành, giao việc, tổng hợp, xin duyệt | Tự duyệt, tự merge |
| `requirements-analyst` | Business Analyst | Viết spec, câu hỏi mở | Sửa code |
| `architect` | Kiến trúc sư | Thiết kế, ADR, threat model | Sửa code sản phẩm |
| `implementer` | Lập trình viên | Cài đặt task đã duyệt | Làm ngoài phạm vi, push, merge |
| `test-engineer` | QA | Viết/chạy test, báo cáo | Sửa code sản phẩm |
| `code-reviewer` | Reviewer | Soi chất lượng (chỉ đọc) | Sửa code |
| `security-reviewer` | Chuyên gia bảo mật | Soi lỗ hổng (chỉ đọc) | Sửa code |
| `release-engineer` | Kỹ sư phát hành | Chuẩn bị phát hành | Tag, release, deploy |
| `tech-writer` | Người viết tài liệu | Viết/đồng bộ tài liệu | Sửa code, process |

## RACI (R: làm, A: chịu trách nhiệm/duyệt, C: tư vấn, I: được báo)

| Hoạt động | Chủ dự án | Điều phối | Agent chuyên trách |
| --- | --- | --- | --- |
| Tiếp nhận yêu cầu | A | R | C |
| Viết spec | A | C | R |
| Thiết kế, ADR | A | C | R |
| Chia task | A | R | C |
| Cài đặt | I | C | R |
| Test | I | C | R |
| Review | A | C | R |
| Merge | A/R | I | - |
| Phát hành, triển khai | A/R | I | C |
| Bảo trì, sự cố | A | R | R |
