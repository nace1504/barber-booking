# Kiến trúc

> Bản đồ để người và agent hiểu dự án nhanh. Cập nhật khi đổi module hoặc luồng dữ liệu.

## Tổng quan
<Hệ thống làm gì, ai dùng, chạy ở đâu. 3-5 câu.>

## Sơ đồ
```text
<người dùng> -> <thành phần A> -> <thành phần B> -> <kho dữ liệu>
```

## Module
| Module | Đường dẫn | Trách nhiệm | Phụ thuộc vào |
| --- | --- | --- | --- |
| <tên> | `<đường dẫn>/` | <1 dòng> | <module khác> |

Mỗi module lớn nên có `CLAUDE.md` riêng (mẫu: `docs/templates/module-CLAUDE.md`).

## Luồng dữ liệu chính
1. <bước 1>

## Ràng buộc và quy ước xuyên suốt
- <vd: mọi truy cập DB qua lớp repository>

## Quyết định thiết kế
Xem `docs/adr/`.
