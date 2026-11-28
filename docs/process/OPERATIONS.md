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

## 5. Cảnh báo: không chạy chế độ dev trên môi trường thật
- Không bao giờ chạy `next dev` (hay bất kỳ chế độ nào không phải bản `next build`) trên server thật hoặc staging công khai. Với `NODE_ENV=development` và `AUTH_DEV_STUB=1`, bản giả đăng nhập bật: ai gửi cookie `dev_actor` (không ký) cũng có quyền chủ thương hiệu. Code chỉ chặn được trong bản `next build` (`src/server/build-mode.ts`), không chặn được `next dev`.
- Môi trường thật không khai báo `AUTH_DEV_STUB`, `TEST_HOOKS` (kể cả để trống). Không bind `next dev` ra `0.0.0.0` ngoài máy cá nhân.
- Không bật `experimental.allowDevelopmentBuild` trong `next.config.ts`: khi đó `next build` không còn là bản production và lớp chặn trên mất tác dụng.
- Nguồn: `docs/reports/6-catalog/review.md` (G9, R3-G3), TM-06.
