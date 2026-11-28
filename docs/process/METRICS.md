# Số đo quy trình

Xem lại mỗi tuần hoặc sau mỗi tính năng. Ghi vào `docs/reports/metrics.md` (bảng bên dưới).

| Số đo | Cách lấy | Dùng để |
| --- | --- | --- |
| Thời gian qua mỗi cổng (G1→G4) | ngày tạo issue/bình luận `APPROVED Gx` (chạy `scripts/metrics.sh`) | tìm phase nghẽn |
| Số vòng sửa mỗi cổng | đếm lần bị trả về trong issue | phase nào hay làm lại |
| Lead time (issue mở → merge) | `gh pr list --state merged --json createdAt,mergedAt` | tốc độ tổng |
| Tỉ lệ CI fail trên PR | `gh run list --json conclusion` | chất lượng trước review |
| Lỗi thoát ra production | số issue `bug` gắn nhãn `escaped` | chất lượng thật |
| Số lượt/chi phí mỗi tính năng | `/usage` cuối việc | chi phí |
| Điều agent hay làm sai | ghi tay sau mỗi review | bổ sung vào `CLAUDE.md`/chính sách |

## Mẫu `docs/reports/metrics.md`
| Tuần | Feature | G1 | G2 | G3 | G4 | Vòng sửa | CI fail | Chi phí | Ghi chú |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
