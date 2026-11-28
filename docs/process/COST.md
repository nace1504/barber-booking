# Kiểm soát chi phí và quota

- Thói quen: gõ `/usage` đầu và cuối buổi; ghi vào `docs/reports/metrics.md` khi đáng chú ý.
- Giữ ngữ cảnh gọn: dùng `/clear` giữa các việc không liên quan; `/compact` khi phiên dài; giữ `CLAUDE.md` dưới 200 dòng.
- Giao việc nặng đọc nhiều file cho subagent để không làm đầy phiên chính.
- Việc đơn giản dùng model nhẹ hơn; việc thiết kế khó dùng model mạnh hơn (`/model`).
- Chạy tự động/không giám sát (chế độ `-p`): luôn đặt trần, ví dụ `claude -p "..." --max-turns 20 --max-budget-usd 5`. Kiểm tra cờ còn đúng bằng `claude --help` vì có thể đổi theo phiên bản.
- Lặp quá 3 vòng sửa mà vẫn fail: dừng, báo chủ dự án thay vì đốt thêm lượt.
- Tính chi phí CI (GitHub Actions) và hạ tầng riêng; đặt budget alert ở nhà cung cấp cloud.
