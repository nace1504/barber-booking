# Backlog F1 (issue #6): mục hoãn theo chính sách E

Mục "nên sửa"/gợi ý chưa làm ngay (C10, `tasks.md` "Quy tắc vận hành"). Mỗi dòng nêu lý do hoãn và task dự kiến xử lý.

| ID | Nguồn | Mô tả | Lý do hoãn | Task dự kiến |
| --- | --- | --- | --- | --- |
| B-01 | R9-G1 | Luật `file` lách được qua biến/alias (`const k = 'file'; sql[k]()`, `const R = Reflect; R.get(sql, 'file')`). Đã ghi vào comment luật. | Chặn triệt để cần typed lint (biết object là client postgres): công cụ mới, ngoài phạm vi (C10). Cần cố ý lách, review thấy được. | Khi có quyết định về typed lint (không gắn task) |
| B-02 | R9-G3 | Ngoại lệ `unsafe` của `migrate.mjs` so tên theo cú pháp: một `readFileSync` cục bộ che tên import, hoặc `X` dựng từ dữ liệu khác, vẫn qua. Đã ghi vào comment luật. | Kiểm nguồn gốc giá trị cần phân tích luồng dữ liệu; file nhỏ, được review. | Không gắn task (review) |
| B-03 | R9-G4 | `no-restricted-imports` không thấy `import()` động và `require` tới `tests/`. Đã ghi vào comment. | Thêm selector mới là luật mới ngoài phạm vi (C10); `src/` hiện không có `import()` động/`require` nào. | Không gắn task (review) |
| B-04 | T018 | `listServiceAudit` trả toàn bộ nhật ký của một dịch vụ, không phân trang. | Nhật ký mỗi dịch vụ nhỏ (vài mục mỗi lần sửa); phân trang là quyết định giao diện. | T037 (màn nhật ký) |
| B-05 | T018 | `deleteService` xóa phần gán (CASCADE) nhưng không tăng `barber.services_version` của thợ có gán dịch vụ đó; form gán đang mở sẽ gửi id dịch vụ đã xóa và nhận 404 khi khóa `service FOR SHARE`. Plan không nêu việc tăng version ở đây. | Hành vi hiện tại an toàn (404 "tải lại"); đổi thì là đổi plan. | T021 (xác nhận khi làm `setBarberServices`) |
| B-06 | T018 | `UUID_RE` lặp ở `src/server/auth/resolve.ts` và `src/server/catalog/services.ts` (`listServiceAudit` không đi qua `resolveAndAuthorize` vì phải đọc được nhật ký của dịch vụ đã xóa). | Gộp là refactor ngoài phạm vi task; hai chỗ cùng một biểu thức. | Khi có task chạm `resolve.ts` (T019/T020) |
| B-07 | R9-G7 | `check.sh` mặc định và `--full` cùng thời gian (đo ở T018: 23 s và 21 s). | Nhóm E chưa có test lặp 50x; sẽ khác từ T019. | T019 |
