# Biên bản review F1 (code-reviewer + security-reviewer)

Mỗi đợt review ghi một mục, mới nhất ở cuối.

## Đợt 1: T012-T013 (`git diff 04939cd..aa43dd2`, 2026-11-29)
Phạm vi: `ba9789d` (57014 → BUSY), `69be025` (allowlist `assertSafeRuntimeConfig`), `75f60e5` (T012), `aa43dd2` (T013). Hai reviewer làm độc lập, chỉ đọc.

### Phải sửa
Không có.

### Nên sửa
| # | Nguồn | Vị trí | Vấn đề | Xử lý |
| --- | --- | --- | --- | --- |
| N1 | code + security | `src/server/auth/resolve.ts:65-75` | `resolveAndAuthorize` tra DB trước khi chặn actor `null`: nếu hàm gọi quên `requireActor`, người chưa đăng nhập dò được id tồn tại (404 vs 401). Không thuộc tồn dư đã chấp nhận của QĐ-G2-2/TM-03 (chỉ cho người đã đăng nhập). | Làm cùng việc (b) bỏ tham số `check`: `requireActor` ở đầu hàm, test actor `null` × id có/không → 401, không truy vấn DB. |
| N2 | code | `tests/integration/helpers/invariants.ts:76` | Bất biến "gán dịch vụ sau khi ngừng" so `created_at`/`updated_at`, cả hai là `now()` = giờ **bắt đầu** giao dịch, nên bỏ sót khoảng một nửa số lần vi phạm khi race. | Làm cùng việc (c): ghi giới hạn trong JSDoc; test đồng thời FR-005 (T021) kiểm trực tiếp kết quả phía thua, không dựa vào bất biến này. |
| N3 | code | `tests/integration/write-ops/rp02-lock-required.test.ts:101-107` | Lời gọi kết thúc sớm vì lỗi khác (setup sai) bị báo nhầm là "thiếu khóa", mất lỗi gốc. | Làm cùng commit rp02/`LOCK_EXEMPT_OPS`. |
| N4 | code | `rp02-lock-required.test.ts:113` | Đường xanh sai: hàm quên `withLocationLock` nhưng có `UPDATE location ...` ở cuối vẫn "chờ khóa" ở câu `UPDATE`. | Làm cùng commit rp02: câu đang chờ phải là câu khóa `SELECT ... FOR UPDATE/SHARE`. |
| N5 | security | `src/server/auth/actor.ts:56-74`, `tests/unit/auth/actor.test.ts` | Parse cookie `dev_actor` hiện an toàn nhưng chưa có test khóa hành vi với payload độc hại (`__proto__`, `constructor`, role sai hoa thường, owner kèm `locationId`). | Thêm test (commit test riêng). |

### Gợi ý
| # | Nguồn | Vấn đề | Xử lý |
| --- | --- | --- | --- |
| G1 | code | Bất biến D21 và `barbersOfDeletedLocation` chỉ đỏ khi bỏ CHECK/FK. | Ghi chú cùng việc (c). |
| G2 | code | Ca 57014 tốn ~5 s mỗi lượt check. | Không làm: còn trong ngân sách 2 phút; ca này chứng minh đúng hằng số 5 s. |
| G3 | code | Regex UUID lặp ở `actor.ts:30` và `resolve.ts:23`. | Không làm đợt này (refactor nhỏ, không đổi hành vi); gộp khi có task chạm `src/lib`. |
| G4 | code | Kiểu `Queryable = { sql: unknown }` ép kiểu. | Không làm đợt này, cùng lý do G3. |
| G5 | code | `action: string` không bắt gõ sai lúc biên dịch. | Không làm đợt này: test FR-016 ở T013b phủ mọi action theo bảng D1 viết tay. |
| G6 | code | Re-export `LOCK_EXEMPT_OPS` từ file test. | Làm cùng commit rp02. |
| G7 | code | `listLocations`/`listBarbers` với đích `null` luôn cấm manager; cần quy ước truyền `actor.locationId`. | Làm cùng việc (b): JSDoc trong `authorize.ts`. |
| G8 | code + security | `plan.md:69,80`, `tasks.md` GT-6, `threat-model.md` TM-06 còn ghi `NODE_ENV !== 'production'`; code đã theo allowlist. | `tasks.md` sửa trong commit rp02. `plan.md` và `threat-model.md` cần chủ dự án cho phép (plan) hoặc giao `architect`/`tech-writer`. |
| G9 | security | Bản giả bật hợp lệ (`development` + `AUTH_DEV_STUB=1`) nhưng nếu `next dev -H 0.0.0.0` thì cả mạng có quyền owner (cookie không ký). | Chưa làm: cần chủ dự án quyết (ghi cảnh báo vào tài liệu chạy dev, hoặc thêm lớp chặn theo host DB). |
| G10 | security | `userId`/`displayName` trong cookie do client đặt, chưa giới hạn ký tự (log injection về sau). | Chưa làm: chỉ ảnh hưởng dev/test; xem lại khi F2 thay bản giả. |
| G11 | security | Comment `actor.ts:85` mô tả lớp chặn khởi động chưa có (T014). | Kiểm lại ở T014. |

### Bất đồng
Không có.
