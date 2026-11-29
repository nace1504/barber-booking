---
name: plan-night
description: "Quét tasks.md của tính năng đang làm, lọc các task đủ an toàn để chạy qua đêm không người giám sát, sắp thứ tự và ghi kế hoạch. Chỉ lập kế hoạch, không sửa code."
---
# Lập kế hoạch đêm

Đầu vào: `docs/features/<id>-<tên>/tasks.md` của tính năng đang làm (nhánh hiện tại trỏ về issue epic). Đầu ra: `.night/NIGHT-PLAN.json` (máy đọc, là thứ driver tin) và `.night/NIGHT-PLAN.md` (người đọc). Chỉ ghi hai file này. Không sửa code, `tasks.md`, không commit.

Thiết kế đầy đủ: `docs/process/night-design.md`.

## Bước 1. Xác định task đã xong

Lấy `git log --format=%s` của nhánh hiện tại. Task `Txxx` chỉ tính là **đã xong** khi có commit mà tiêu đề có dạng `feat|fix|test|build|ci|chore(...)?: ... (Txxx, ...` tức ID đầu tiên trong ngoặc cuối tiêu đề là Txxx. Commit `docs:` và commit nhắc nhiều ID (sửa theo review) không tính. Không chắc thì coi là chưa xong.

## Bước 2. Lọc theo 5 điều kiện (task loại nếu trượt bất kỳ điều kiện nào)

1. **Phụ thuộc đã xong** (theo bước 1) hoặc nằm trước nó trong chính danh sách đêm này. Xếp theo thứ tự phụ thuộc.
2. **Loại task được phép:** UI quản trị, test bổ sung, tài liệu, helper thuần (không DB, không khóa). **Luôn loại** task chạm: khóa hoặc giao dịch (`withLocationLock`, `runWriteTx`, `lock_timeout`), auth hoặc phân quyền, availability hoặc lịch, migration, CI hoặc workflows, `test-hooks`, `runtime-config`, hook hoặc cấu hình chạy, bất kỳ cổng G nào.
3. **Không chờ người:** loại task có ⚠ "Cần phép", cần dependency mới, cần tài khoản ngoài, cần quyết định chưa chốt trong mục "Câu hỏi mở", hoặc cần sửa `docs/process/`, `.claude/`, plan, spec, ADR.
4. **File chạm không trùng** với task khác đã được chọn trong cùng danh sách. Trùng thì task xếp sau chỉ được chọn nếu nó phụ thuộc task trước (chạy nối tiếp); nếu không thì loại với lý do "trùng file".
5. **Đã có khuôn và kiểm chứng được:** có ít nhất một task tương tự đã xong và đã được review, và tiêu chí xong kiểm được bằng test tự động. Task mô tả mơ hồ thì loại.

Quy tắc cắt: tối đa **6 task** mỗi đêm. Task cỡ `L` hoặc ước lượng vượt 45 phút thì loại. Hai điều kiện mâu thuẫn hoặc thiếu thông tin thì loại, ghi lý do. Loại nhầm an toàn hơn chọn nhầm.

## Bước 3. Ghi kế hoạch

`.night/NIGHT-PLAN.json`:

```json
{
  "generated": "YYYY-MM-DD",
  "base": "<nhánh hiện tại>",
  "featureDir": "docs/features/<id>-<tên>",
  "tasks": [
    {
      "id": "T036",
      "title": "<tên task>",
      "size": "M",
      "deps": ["T035"],
      "files": ["src/app/admin/locations/page.tsx"],
      "model": "sonnet"
    }
  ],
  "excluded": [{ "id": "T016", "reason": "chạm khóa/giao dịch" }]
}
```

Trường `model`: `sonnet` cho mọi task thường. Chỉ ghi `opus` khi task có logic khó mà vẫn qua được 5 điều kiện (hiếm).

`.night/NIGHT-PLAN.md`: bảng task được chọn (thứ tự chạy, phụ thuộc, file chạm, cỡ) và bảng task bị loại kèm lý do. Đầu file ghi ngày, nhánh gốc, số task, và dòng "Chỉ có `NIGHT-PLAN.json` là thứ driver đọc; sửa bằng cách chạy lại skill này".

## Bước 4. Báo cáo cho chủ dự án

In: số task được chọn, số task bị loại và 3 lý do loại phổ biến nhất, và nhắc chạy `scripts/night.ps1 -DryRun` trước khi chạy thật. Nếu danh sách rỗng thì nói thẳng là đêm nay không có gì an toàn để chạy, đừng nới điều kiện.
