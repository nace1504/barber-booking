# Vận hành, giám sát, sao lưu (cho sản phẩm chạy thật)

Dùng khi dự án có phần chạy thật (dịch vụ, ứng dụng, hạ tầng). Điền cột "Công cụ" theo thực tế.

## 1. Logging
- Log có cấu trúc (JSON), có mức (INFO/WARN/ERROR), có request/correlation ID.
- Không ghi secret, mật khẩu, dữ liệu cá nhân vào log.
- Thời gian lưu log: <điền> ngày. Nơi lưu: <điền>.

## 2. Giám sát và cảnh báo
| Tín hiệu | Ngưỡng | Cảnh báo tới | Công cụ |
| --- | --- | --- | --- |
| Tỉ lệ lỗi | <vd > 2% trong 5 phút> | <email/Telegram/Slack> | |
| Độ trễ p95 | <...> | | |
| Dịch vụ down (health check) | 3 lần liên tiếp | | |
| Dung lượng đĩa/DB | > 80% | | |
Mỗi cảnh báo phải có runbook trong `docs/runbooks/`.

## 3. Sao lưu và khôi phục
| Dữ liệu | Tần suất | Giữ | Nơi lưu | Mã hóa |
| --- | --- | --- | --- | --- |
| <DB / file / cấu hình> | <hằng ngày> | <30 ngày> | <nơi tách biệt> | có |
- **RPO** (mất tối đa bao nhiêu dữ liệu): <điền>. **RTO** (khôi phục trong bao lâu): <điền>.
- Diễn tập khôi phục ít nhất mỗi quý; ghi kết quả vào `docs/reports/restore-drills.md`. Bản sao lưu chưa từng khôi phục thử thì chưa được tính là có.

## 4. Khi có sự cố
Theo `docs/process/INCIDENT.md`; runbook từng loại sự cố theo `docs/runbooks/_template.md`.
