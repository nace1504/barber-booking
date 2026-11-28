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

## Đợt 2: N1-N5 đợt 1, T013b, T014 (`git diff 6d060b4..56f645e`, 2026-11-29)
Phạm vi: `0448021`, `5a33887`, `3d660ca`, `91caf34`, `50e6782`, `1df6b3d` (T013b), `56f645e` (T014). Hai reviewer làm độc lập, chỉ đọc. Các mục N1-N5, G1, G6, G7, G8 (phần `tasks.md`), G11 của đợt 1 đã làm và được reviewer xác nhận.

### Phải sửa
Không có.

### Nên sửa
| # | Nguồn | Vị trí | Vấn đề | Xử lý |
| --- | --- | --- | --- | --- |
| R2-1 | security | `node_modules/next/dist/bin/next:80`; `src/instrumentation.ts`, `src/server/auth/actor.ts:85-88`, `tests/smoke/th1-prod-start.mjs:2-3`, `tasks.md` (ghi chú T014, T035, GT-6) | Tiền đề "`next start` luôn là production" sai với Next 16.4.6: Next chỉ đặt `production` khi `NODE_ENV` chưa có (`process.env.NODE_ENV = process.env.NODE_ENV \|\| defaultEnv`, điều phối đã đọc xác nhận). Bản build chạy `next start` với `NODE_ENV=development` + `AUTH_DEV_STUB=1` (hoặc `test` + `TEST_HOOKS=1`) qua được cả `assertSafeRuntimeConfig` lẫn `devStubEnabled`. | Chờ chủ dự án quyết (bảo mật, mâu thuẫn ghi chú đã chốt). |
| R2-2 | code | `tests/integration/write-ops/fr016-permissions.test.ts:134`, `cases.ts:47` | fr016 bỏ kiểm 404-trước-403 cho mọi hàm `create`, kể cả `createBarber` (có đích là cơ sở). | Đề xuất làm cùng đợt sửa R2-1. |
| R2-3 | code | `vc14-registry.test.ts:51,61` | vc14 không bắt buộc hàm `create` ngoài `LOCK_EXEMPT_OPS` phải có dòng `cases.ts`, nên "`createBarber` vẫn phải có `lockTarget`" chưa được ép. | Đề xuất làm cùng đợt sửa R2-1. |
| R2-4 | code + security | `src/server/catalog/define-op.ts:111-119` | Định nghĩa lại cùng tên cùng metadata được nhận ở mọi môi trường, nên hai bản cài đặt trùng tên ở test/production lọt qua; `fn.writeOp` gán bằng `Object.assign` còn ghi đè được. | Đề xuất: chỉ nới khi `NODE_ENV === 'development'` (hoặc tùy chọn registry); gắn `writeOp` bằng `defineProperty` không ghi được. |
| R2-5 | code | `src/instrumentation.ts:14` | `register()` bỏ qua kiểm khi `NEXT_RUNTIME` khác `'nodejs'` (kể cả không đặt): fail-open. | Đề xuất: chỉ bỏ qua khi `=== 'edge'`; test đổi tương ứng. Lệch chữ "nhánh `nodejs`" ở T014 nên hỏi cùng R2-1. |

### Gợi ý
| # | Nguồn | Vấn đề | Xử lý |
| --- | --- | --- | --- |
| R2-G1 | security | Khoảng ~150 ms trước `register()`: Next giữ request tới khi `register()` xong, không route nào chạy trước. | Ghi nhận, giữ mức thấp. |
| R2-G2 | security | `resolveTarget` vẫn export, không đòi actor; gọi thẳng sẽ mở lại oracle 404/401. | Đề xuất bỏ export ra lớp dịch vụ, làm cùng đợt sửa. |
| R2-G3 | security | `next.config.ts` chưa có header bảo mật (frame-ancestors, nosniff, Referrer-Policy, CSP). | Làm ở T035 (trước khi có Server Action). |
| R2-G4 | security | `redact()` giữ `message` của mọi `Error`; mẫu `log.error({ error })` với lỗi Postgres sẽ vi phạm C1. | Làm ở T035 cùng test logger (C1 đã ghi ở T035). |
| R2-G5 | code | `instrumentation.test.ts:50` kiểm "không lộ giá trị" bằng giá trị quá ngắn. | Đề xuất dùng giá trị dấu hiệu, làm cùng đợt sửa. |
| R2-G6 | code | vc04 không bắt hàm gọi `getDbClient()` bỏ qua `ctx.db`. | Không làm đợt này; xem lại khi nhóm E có hàm thật. |
| R2-G7 | code | fr016 suy "cơ sở của manager" từ `lockTarget`; nên có `locationOf?` cho `WriteCase`. | Đề xuất làm cùng R2-2. |
| R2-G8 | code | Ca "D1 names every action" xanh vô điều kiện khi bảng rỗng. | Đề xuất so tập khóa D1 với `ACTION_RULES` (chỉ tên), làm cùng R2-2. |
| R2-G9 | code | Smoke ở máy có `.env` khai báo `AUTH_DEV_STUB`: ca `TEST_HOOKS` có thể bị chặn vì cờ khác. | Gắn với câu hỏi `.env` của T014 đang chờ quyết. |
| R2-G10 | code | `docs/architecture.md:79` chưa nêu `instrumentation.ts`/`startup-check.ts`. | Đề xuất thêm một câu, làm cùng đợt sửa. |

### Bất đồng
Không có giữa hai reviewer. Điều phối đồng ý R2-1 (đã tự đọc mã Next xác nhận).
