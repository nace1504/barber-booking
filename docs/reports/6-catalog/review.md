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

## Đợt 3: sửa sau review đợt 2 (`git diff 01faf5f..4abb644`, 2026-11-29)
Phạm vi: `1f66042` (R2-1), `76c27d9` (R2-2), `4855b6d` (R2-3), `c567324` (R2-4), `ce6ea89` (R2-5), `abaa706` (R2-G2), `5fcfd32` (R2-G5), `e38944c` (R2-G8), `5b6ff1f` (R2-G10), `4abb644` (docs). Hai reviewer xác nhận các mục đợt 2 đã làm đúng quyết định của chủ dự án; security-reviewer không tìm thấy đường nào để bản build production bật bản giả hay móc test với Next 16.4.6.

### Phải sửa
Không có.

### Nên sửa
| # | Nguồn | Vị trí | Vấn đề | Xử lý |
| --- | --- | --- | --- | --- |
| R3-1 | code + security | `src/server/db/config.ts:49-51` (ngoài diff) | `allowsLocalDefaults` đọc `NODE_ENV` lúc chạy (cùng gốc R2-1): bản build chạy `next start` với `NODE_ENV=development` mà thiếu `DATABASE_URL` thì lặng lẽ dùng chuỗi kết nối local (mật khẩu công khai) thay vì báo lỗi. Dòng 64 còn in giá trị `NODE_ENV`. | Chờ chủ dự án (bảo mật). Đề xuất: thêm `!isProductionBuild()`, bỏ giá trị `NODE_ENV` khỏi thông báo, kèm test. |
| R3-2 | code + security | `tests/smoke/th1-prod-start.mjs:90-110` | Thư mục tạm (kèm junction tới `node_modules`) có thể bị bỏ lại khi bước chuẩn bị lỗi; nhánh "không phải link" vẫn `rmSync`; `rmSync` thiếu `maxRetries` (EBUSY trên Windows). Không xóa nhầm `node_modules` (đã kiểm). | Đề xuất làm cùng đợt sửa kế: try/catch quanh phần chuẩn bị, ném khi `node_modules` không phải link, `maxRetries`. |

### Gợi ý
| # | Nguồn | Vấn đề | Xử lý |
| --- | --- | --- | --- |
| R3-G1 | security | Chặn `experimental.allowDevelopmentBuild` mới là comment. | Đã đề xuất làm ở T035 cùng test header. |
| R3-G2 | security | Smoke chỉ chứng minh phép thay hằng trong chunk instrumentation; nên quét `.next/server/**` khi T035 có route dùng `getActor`/`testHooks`. | Làm ở T035. |
| R3-G3 | security | `next dev` trên server thật với `AUTH_DEV_STUB=1` vẫn bật bản giả (đã chấp nhận, G9). | Cần ghi vào tài liệu vận hành (`docs/process/` cần chủ dự án cho phép). |
| R3-G4 | code | `define-op.ts:167` dùng literal `NODE_ENV === 'development'` chưa ghim bằng test như `build-mode.ts`. | Đề xuất thêm `!isProductionBuild() &&`, làm cùng đợt sửa kế. |
| R3-G5 | code | `TARGETLESS_CREATE_OPS` trùng nội dung `LOCK_EXEMPT_OPS`. | Đề xuất ghi chú cố ý tách nghĩa. |
| R3-G6 | code | `resolve.test.ts:73-75` so đúng danh sách export, giòn. | Giữ: cố ý nghiêm để export mới phải được xem xét. |
| R3-G7 | code | Smoke bị ngắt (Ctrl+C) thì junction ở lại `%TEMP%`; `child.kill()` có thể không dừng process con. | Đề xuất bắt SIGINT/SIGTERM cùng R3-2. |
| R3-G8 | code | Comment dài 128 ký tự ở `instrumentation.ts:7`; nên đặt import trong khối `if (... !== 'edge')` theo mẫu Next. | Đề xuất làm cùng đợt sửa kế (không đổi hành vi). |

### Bất đồng
Không có.

## Đợt 4: sửa sau review đợt 3 (phần code, 2026-11-29)
Phạm vi: `737c64c` (R3-1), `52aaf12` (R3-2), `681dcda` (R3-G4), `0dea0f0` (R3-G5), `2ce084a` (R3-G7), `ccb0eb6` (R3-G8). Commit docs `f4611c0` (OPERATIONS.md), `ef1ed6a` (plan, threat-model, TĐ-1/TĐ-2), `9f237d9` (tasks, báo cáo) không thuộc phạm vi review code. Hai reviewer xác nhận các mục đợt 3 làm đúng quyết định; bản build production không còn đường dùng chuỗi kết nối local; `NEXT_RUNTIME` được thay hằng trong bundle nodejs.

### Phải sửa
Không có.

### Nên sửa
| # | Nguồn | Vị trí | Vấn đề | Xử lý |
| --- | --- | --- | --- | --- |
| R4-1 | code | `tests/smoke/th1-prod-start.mjs:171-172` | Handler tín hiệu đăng ký bằng `once`: Ctrl+C lần hai trong lúc dọn thì Node thoát mặc định, bỏ lại thư mục tạm và junction. | Đề xuất: `process.on` kèm cờ `stopping`. Làm ở đợt sửa kế. |
| R4-2 | code | `th1-prod-start.mjs:245-253` | Ctrl+C lúc `next build` cho mã thoát 1 thay vì 130/143 (chưa có thư mục tạm, không nuốt lỗi). | Đề xuất: thoát theo `build.signal`, hoặc ghi giới hạn ở comment đầu file. |
| R4-3 | security | `th1-prod-start.mjs:49-58, 204, 276, 293` | Smoke truyền gần như toàn bộ env của máy cho `next build`/`next start` và in nguyên output khi fail; nếu sau này output có chứa giá trị env thì lọt vào log CI. Hiện không có lỗ hổng. | Đề xuất: allowlist env cho process con; khi fail chỉ in vài dòng cuối hoặc dòng `startup.unsafe_runtime_config`. |

### Gợi ý
| # | Nguồn | Vấn đề | Xử lý |
| --- | --- | --- | --- |
| R4-G1 | security | `scripts/migrate.mjs:154`: `--local` nhận cả khi `NODE_ENV` không đặt hoặc lạ, chưa theo allowlist C5. | Đề xuất đổi sang allowlist, kèm test. |
| R4-G2 | security | Khi T035 có route dùng DB: thêm ca smoke `next start` với `NODE_ENV=development`, không `DATABASE_URL`, gọi route → `INTERNAL_ERROR`, không kết nối `localhost:5432`. | Ghi vào T035 cùng R3-G2. |
| R4-G3 | security | Thiếu `DATABASE_URL` chỉ phát hiện ở request đầu tiên. | Đề xuất gọi `readDbConfig()` trong kiểm lúc khởi động (sẵn sàng vận hành). |
| R4-G4 | security | Race rất nhỏ: PID bị cấp lại giữa `isRunning()` và `taskkill /T /F`. | Đề xuất chấp nhận, ghi chú. |
| R4-G5 | code | `resolveDatabaseUrl` giờ đọc thêm `process.env.NODE_ENV` toàn cục qua `isProductionBuild()`. | Đề xuất một dòng JSDoc. |
| R4-G6 | code | `define-op.ts:169`: `!isProductionBuild() &&` không đổi hành vi lúc chạy, chỉ là lớp ghim bằng test. | Không cần sửa. |
| R4-G7 | code | Comment ngắt dòng lệch ở `instrumentation.ts:10`; test R3-1 thứ hai gần trùng hành vi mặc định. | Thẩm mỹ, làm khi tiện. |
| R4-G8 | code | Thông báo `DbConfigError` tiếng Anh: dành cho người vận hành, không phải lỗi người dùng thấy, không vi phạm C3. | Đã quyết: giữ tiếng Anh (chủ dự án, sau báo cáo đợt 4). |

### Bất đồng
Không có.

## Đợt 5: sửa sau review đợt 4 (phần code, 2026-11-29)
Phạm vi: `ab861a0` (R4-1), `9c194ff` (R4-3), `bfd1c96` (R4-G1), `ecbe0b6` (R4-G3), `40f4df8` (R4-G5), `4bf8f2e` (R4-G7), `e0692f9` (R4-2, R4-G4). Commit docs `477e0df` (ADR-0002 dòng 184, TĐ-1, chủ dự án cho phép) và `42b717b` (tasks, báo cáo) chỉ đối chiếu. Security-reviewer chạy gitleaks 8.30.1 trên `main..HEAD` (83 commit): không có rò rỉ; `DATABASE_URL` giả của smoke không bị nhận là secret.

### Phải sửa
Không có.

### Nên sửa
| # | Nguồn | Vấn đề | Xử lý |
| --- | --- | --- | --- |
| R5-1 | code | Báo cáo T013b-T014 và bảng R4-G8 vẫn hỏi lại quyết định đã chốt (giữ `DbConfigError` tiếng Anh). | Đã sửa trong commit biên bản này. |

### Gợi ý
| # | Nguồn | Vấn đề | Xử lý |
| --- | --- | --- | --- |
| R5-G1 | security | `migrate.mjs`: có `--local` mà `DATABASE_MIGRATOR_URL` đã đặt thì vẫn dùng URL đó; tên `--local` dễ gây hiểu nhầm (ví dụ `db:migrate:down` trỏ nhầm production). | Đề xuất: báo lỗi hoặc cảnh báo (chỉ tên biến) khi cả hai cùng có. Chờ chủ dự án. |
| R5-G2 | security | Đuôi output smoke có thể chứa đường dẫn có tên user Windows trên máy dev. | Đề xuất chấp nhận. |
| R5-G3 | code | Comment smoke nói env được cách ly, nhưng `next build` chạy với `cwd` là repo nên vẫn nạp `.env*` của repo (chỉ `next start` được cách ly). | Đề xuất sửa comment. |
| R5-G4 | code | `outputTail()` chỉ giữ dòng `startup.unsafe_runtime_config`, không giữ `startup.invalid_db_config`. | Đề xuất nhận cả hai. |
| R5-G5 | code | `--node-env` không có `--local` bị bỏ qua lặng lẽ. | Đề xuất báo lỗi cú pháp (mã 2). |
| R5-G6 | code | `npm run db:migrate` trên máy không đặt `NODE_ENV` vẫn nhận `--local`; hậu quả thấp (chỉ rơi về `localhost:5432`). | Ghi nhận, kèm câu hỏi R4-G1 cho chủ dự án. |
| R5-G7 | code | Chưa có ca unit ghim `register()` chặn khi `DB_LOCK_TIMEOUT_MS` sai. | Đề xuất thêm một ca. |
| R5-G8 | code | Ca R4-G2 ở T035 dùng `DATABASE_URL` trỏ cổng 1 nên nhánh rơi về chuỗi local không thể xảy ra; phép chứng minh yếu. | Xem lại khi làm T035. |

### Bất đồng
Không có.

## Đợt 6: T015-T016 (`git diff 3a536fc..4b04358`, 2026-11-29)
Phạm vi: `e2b583d` (T015), `4b04358` (T016). Hai reviewer xác nhận: đúng giao thức 10 bước; manager không đọc/ghi được cơ sở khác; hàm chỉ owner chặn manager; 401 trước mọi truy vấn; zod strict chặn khóa lạ (kể cả `__proto__`); SQL tham số hóa; `deleteLocation` đếm thợ dưới khóa cơ sở, không lách được bằng race; tiêu chí FR-001 (1)-(7), FR-006 (1)(2), FR-007 (1)(2), VC-6, D8 có test thật.

### Phải sửa
Không có.

### Nên sửa
| # | Nguồn | Vị trí | Vấn đề | Xử lý |
| --- | --- | --- | --- | --- |
| R6-1 | code + security | `src/server/catalog/schemas/location.ts` (`address`) | Địa chỉ không lọc ký tự điều khiển/ẩn: U+0000 làm Postgres báo 22021 → 500 thay vì 422; U+202E (bidi) có thể làm giả hiển thị trên trang công khai sau này; surrogate lẻ bị đổi âm thầm thành U+FFFD. | Chờ chủ dự án: đề xuất helper dùng chung cho văn bản tự do (địa chỉ, `description` ở T017, `reason` ở T027), từ chối Cc (trừ có thể `\n`), Cf, Cs; test U+0000 và U+202E → 422. |
| R6-2 | security | `schemas/location.ts:28,31,45`, `src/lib/normalize.ts:58` | Không giới hạn độ dài thô trước khi chuẩn hóa; `createLocation` parse trước authorize nên mọi người đã đăng nhập gửi được chuỗi rất lớn. | Đề xuất `.max(N)` UTF-16 trước `.transform` (tên ≤ 400, địa chỉ ≤ 800, SĐT ≤ 32, id ≤ 64); giới hạn body ở tầng Server Action (T035). |
| R6-3 | code | `src/server/catalog/schemas/parse.ts` | `parseInput` dùng chung cho nhóm E nhưng chưa có unit test (input không phải object, thứ tự lỗi đầu tiên). | Đề xuất thêm `tests/unit/catalog/parse.test.ts`. |
| R6-4 | code | `tests/integration/write-ops/rp02-lock-required.test.ts:93-96` | Implementer siết rp02: câu đang chờ phải đúng là câu khóa của `withLocationLock`/`withServiceLock` (bản cũ xanh sai khi `updateLocation` bỏ `withLocationLock` vì `lockVersionRow` cũng khóa hàng `location`). Reviewer đồng ý; điểm yếu: regex chép nguyên văn SQL của `tx.ts`. Lệch mô tả rp02 ở T013. | Chờ chủ dự án chấp nhận; đề xuất xuất hằng chuỗi câu khóa từ `tx.ts` để test so theo. |

### Gợi ý
| # | Nguồn | Vấn đề | Xử lý |
| --- | --- | --- | --- |
| R6-G1 | security | Hàm lớp dịch vụ nhận `ctx` ở tham số thứ ba; nếu sau này re-export thẳng làm Server Action thì client gửi được `ctx`. | Ghi vào T035: action phải là wrapper `fn(await getActor(), input)`, không chuyển tiếp `ctx`; cân nhắc test cấm export thẳng từ `src/server/catalog` trong file `'use server'`. |
| R6-G2 | security | Thiếu test chốt: `__proto__`/`constructor`, id không phải UUID với manager cho mọi hàm, manager `locationId` null gọi `listLocations`. | Đề xuất thêm. |
| R6-G3 | security | `getLocation` ba truy vấn không giao dịch: đúng hiện nay; cần xem lại nếu sau này cho đổi `location_id` của thực thể con. | Ghi nhận. |
| R6-G4 | code | C4 nhánh không xóa phủ bằng `runWriteTx` tự viết; tùy chọn `operation` áp cho cả giao dịch nên câu không xóa gây 23503 trong hàm xóa sẽ bị báo nhầm. | Ghi giới hạn vào báo cáo; lưu ý cho T018, T020. |
| R6-G5 | code | Nhánh 404 của `getLocation` khi hàng bị xóa giữa bước tìm và bước đọc chưa có test. | Đề xuất ghi "chưa phủ" hoặc phủ bằng client bọc. |
| R6-G6 | code | R2-G6 chỉ phủ hàm ghi; hàm đọc chưa kiểm không bỏ qua `ctx.db`. | Cân nhắc ở fr016/read-cases. |
| R6-G7 | code | Kiểu `CreateResult`, `WriteResult`, `DeleteResult`, `ReadContext` đặt trong `locations.ts` nhưng dùng chung nhóm E. | Đề xuất chuyển sang module chung trước T017. |
| R6-G8 | code | Comment lệch (`index.ts:3-4`, `cases.ts:581`); câu "Thiếu mã cơ sở" khi `locationId` sai kiểu. | Thẩm mỹ, làm khi tiện. |

### Bất đồng
Không có.

## Đợt 7: sửa sau review đợt 5-6 và T017 (`git diff 9276078..80e66c6`, 2026-11-29)
Phạm vi: 17 commit (việc 7 "output `next build`" chỉ xác nhận, gộp vào `d3492e3`), gồm R6-4 `f13c899`, R6-1 `490e913`, R6-2 `af4a8c1`, R6-3 `6e92a6c`, R6-G7 `ba4505a`, R5-G1 `8c3b09f`, R5-G3..G7, R6-G2/G4/G5/G8, docs `689afad`, T017 `80e66c6`. Hai reviewer xác nhận: `sql.unsafe` chỉ ở `tx.ts` với hằng cố định, tham số bind `$1`; `normalizeFreeText` và giới hạn thô đúng quyết định, không lách được; T017 đúng giao thức và thứ tự khóa, audit chỉ thêm, người thao tác lấy từ actor (TM-10), quyền D1/G-11 đúng; FR-002 (1)-(7), FR-003 (1), VC-2, VC-12, VC-13 (a)(c)(d) có test thật.

### Phải sửa
Không có.

### Nên sửa
| # | Nguồn | Vị trí | Vấn đề | Xử lý |
| --- | --- | --- | --- | --- |
| R7-1 | code + security | `tests/unit/db/unsafe-sql.test.ts:34-66` | Test chốt `unsafe` lách được: phần kiểm `tx.ts` đếm cả lời gọi trong comment; che hằng bằng biến cục bộ cùng tên; bỏ comment bằng `//.*$` xóa cả code sau `://` trong chuỗi; `sql['uns'+'afe']`; thiếu `.cts`/`.cjs`. Code hiện tại vẫn an toàn. | Đề xuất: luật ESLint `no-restricted-properties`/`no-restricted-syntax` cấm `unsafe` ngoài `tx.ts` (AST); test chỉ còn kiểm hằng khai báo đúng một lần và rp02 khớp. |
| R7-2 | code | `tests/integration/catalog/services.test.ts` | Chưa có test chứng minh ghi `service_audit` nằm trong cùng giao dịch với UPDATE (chuyển ra sau COMMIT hay dùng client khác thì test vẫn xanh). | Đề xuất: ca làm INSERT audit ném lỗi (client bọc hoặc móc) → `INTERNAL_ERROR`, giá/version/số mục nhật ký không đổi. |
| R7-3 | code | `schemas/service.ts:290-333`, `services.ts:113-118` | Sửa mà không gửi `description` thì mô tả bị xóa âm thầm; chưa có test. | Chờ chủ dự án: (a) bắt buộc có khóa `description` khi sửa (cho `null`/`""`), thiếu → 422 (reviewer khuyến nghị); (b) giữ, thêm test chốt và ghi ràng buộc vào T037. |

### Gợi ý
| # | Nguồn | Vấn đề | Xử lý |
| --- | --- | --- | --- |
| R7-G1 | security | Ký tự vô hình không thuộc Cc/Cf vẫn lọt (Hangul filler U+3164/U+115F/U+FFA0, U+034F, U+FE00-FE0F, U+2800, dấu kết hợp chồng); hai tên trông giống nhau qua được UNIQUE. Chỉ owner ghi được. | Chủ dự án chấp nhận rủi ro (sau báo cáo T017): không lập danh sách đen. |
| R7-G2 | security | `description` lưu xuống dòng thật: hiển thị bằng CSS `white-space: pre-line`, không `dangerouslySetInnerHTML`, không thay `\n` bằng `<br>` qua HTML. | Ghi vào T037. |
| R7-G3 | security | `listServices` không giới hạn số dòng. | Đề xuất `LIMIT` an toàn (ví dụ 1000). |
| R7-G4 | security | `DATABASE_MIGRATOR_URL` rỗng/khoảng trắng coi như chưa đặt: không có kịch bản biến URL production thành local. | Chấp nhận. |
| R7-G5 | code | `normalizeOptionalText` không còn ai dùng, lại cho `\n` và Cc; T027/T028 có thể dùng nhầm. | Đề xuất bỏ hoặc `@deprecated`, sửa mô tả T008. |
| R7-G6 | code | Chưa có ca tạo dịch vụ không có mô tả (mục `create` của nhật ký bỏ trường `Mô tả`). | Đề xuất thêm. |
| R7-G7 | code | `updateService` bước 6 dùng hai câu thay vì một `SELECT ... FOR UPDATE` như plan; đúng về logic. | Ghi nhận; xem lại nếu đo thấy chậm. |
| R7-G8 | code | Comment quá dài ở `migrate.mjs:14`, `resolveMigratorUrl`, `rp02-lock-required.test.ts:19`. | Thẩm mỹ. |
| R7-G9 | code | R6-4 sửa `tx.ts` (khóa/giao dịch) nhưng đợt này chạy liền sang T017. | Theo chỉ thị của chủ dự án ("làm nốt ... rồi T017"); ghi nhận. |

### Bất đồng
Không có.

## Đợt 8: merge `main` và sửa sau review đợt 7 (`git diff 711f4ca..85340f4`, 2026-11-29)
Phạm vi: merge `711f4ca` (gộp `main` có công cụ `/night`; chỉ thêm 6 file `/night` và 4 dòng `.gitignore`, không đổi file nào của F1; `.gitignore` vẫn bỏ qua `.env*`, `.next/`, `.night/`), rồi `121244d` (R7-1), `8eb1257` (R7-2), `299b525` (R7-3), `d561a89` (khóa nhật ký theo tên cột thật `name`, `description`, `duration_min`, `price_vnd`), `073f767` (R7-G3 LIMIT 500), `c67ccf1` (R7-G5), `9ffa42d` (R7-G6), `ff33eb0` (R7-G8), `2b81974` (tasks), `85340f4` (báo cáo). Hai reviewer xác nhận các mục đợt 7 làm đúng quyết định; luật ESLint bắt đủ các dạng truy cập `unsafe` thường gặp và có ca đối chứng; khóa nhật ký lấy từ hằng phía server, không giả mạo được từ ứng dụng.

### Phải sửa
Không có.

### Nên sửa
| # | Nguồn | Vị trí | Vấn đề | Xử lý |
| --- | --- | --- | --- | --- |
| R8-1 | security | `eslint.config.mjs:31-68` | Luật R7-1 không chặn `sql.file(path)` của postgres.js, cũng chạy SQL thô (đã thử: lint không báo). | Đề xuất: thêm `file` vào cùng bộ selector, kèm ca test. |
| R8-2 | security | `eslint.config.mjs:98-126` | Một dòng `eslint-disable` tắt được luật; hiện `src/`, `scripts/` không có comment nào như vậy. | Chờ chủ dự án: bật `linterOptions.noInlineConfig` cho `src/`, `scripts/` (security khuyến nghị bật), kèm ca test. |
| R8-3 | code | `tests/integration/catalog/services.test.ts:450`, `P4-T017.md` | Tên test và báo cáo nói kiểm `updated_at` nhưng `serviceSnapshot` không đọc cột này. | Đề xuất: đọc `updated_at` trước/sau trong ca này. |
| R8-4 | code | `rp02-lock-required.test.ts:21` | Comment R7-G8 vẫn dài 130 ký tự (ghép nhầm). | Thẩm mỹ. |

### Gợi ý
| # | Nguồn | Vấn đề | Xử lý |
| --- | --- | --- | --- |
| R8-G1 | security | `.jsx` và file `.ts` ngoài `src/`, `scripts/` không được lint (thoát cả luật `unsafe` lẫn TM-08). | Đề xuất: thêm `jsx`, áp luật cho toàn repo trừ `tests/**` và file cấu hình. |
| R8-G2 | code + security | Ngoại lệ `migrate.mjs` chỉ đòi tham số là lời gọi hàm tên `readFileSync`; `import { unsafe }` (ImportSpecifier) không bị bắt. Code hiện không có nguồn SQL ngoài thư mục migration. | Đề xuất: siết selector (đối số `upPath`/`downPath` hoặc một helper duy nhất), thêm selector `ImportSpecifier`. |
| R8-G3 | code + security | `listServices` cắt ở 500 dòng mà không báo; không ảnh hưởng quyền. | Chờ chủ dự án: thêm cờ `truncated` hoặc `log.warn`, hay giữ. |
| R8-G4 | code | `tasks.md` T017 chưa đồng bộ "File chạm" và danh sách test (còn `field "Giá"`). | Đề xuất đồng bộ. |
| R8-G5 | code | Comment `migrate.mjs:127` "the only unsafe call" sai (có hai lời gọi). | Đề xuất sửa chữ. |
| R8-G6 | code | `docs/architecture.md:38` chưa nhắc `src/lib/service-audit.ts`. | Đề xuất cập nhật (tech-writer). |

### Bất đồng
Không có.

## Đợt 9: sửa sau review đợt 8 (`git diff 5f36316..cc4a350`, 2026-11-29)
Phạm vi: `df6bfe8` (R8-1), `05cfe28` (R8-2), `ecf9f7f` (R8-G1), `fed3995` (R8-G2), `9eb720d` (R8-G5), `541449e` (R8-3), `8701509` (R8-4), `5973ecf` (R8-G3), `5581624` (R8-G6), `48dac39` (R8-G4), `cc4a350` (báo cáo). Security-reviewer thử bằng `eslint --stdin` với cấu hình thật: namespace import, `require`, escape `unsafe`, `Reflect['get']`, destructuring dạng chuỗi/computed, import/re-export có alias đều bị chặn; `eslint-disable` không còn tác dụng trong phạm vi lint. Code-reviewer chạy `eslint . --max-warnings 0` (mã 0) và các test liên quan (xanh); mẫu Next/React (`<input type="file">`, `form.get('file')`, `input.files`) không bị chặn nhầm.

### Phải sửa
Không có.

### Nên sửa
| # | Nguồn | Vị trí | Vấn đề | Xử lý |
| --- | --- | --- | --- | --- |
| R9-1 | security | `eslint.config.mjs:23` | Mẫu `*.config.*` loại khỏi lint mọi file như vậy ở gốc, kể cả file mới (ví dụ `db.config.ts` chứa `sql.unsafe` rồi `src/` import vào). Hiện an toàn. | Đề xuất: liệt kê đích danh `eslint.config.mjs`, `next.config.ts`, `vitest.config.ts`; kèm ca test. |
| R9-2 | code | `eslint.config.mjs:74-95` | Mọi `x.file` và `{ file }` bị cấm với mọi object, không có lối thoát (vì `noInlineConfig`); thông báo hiện nói về `sql.file` nên dễ khó hiểu khi component có prop `file`. | Đề xuất: sửa `FILE_MESSAGE` nói rõ phải đổi tên (`upload`, `attachment`); ghi vào quy ước nhóm giao diện trong `tasks.md`. |

### Gợi ý
| # | Nguồn | Vấn đề | Xử lý |
| --- | --- | --- | --- |
| R9-G1 | security | `file` lách được qua biến/alias (`const k = 'file'; sql[k]()`, `const R = Reflect; R.get(sql,'file')`); `unsafe` không bị ảnh hưởng. Cần cố ý lách, review sẽ thấy. | Đề xuất ghi giới hạn vào comment luật; chặn triệt để cần typed lint, để sau. |
| R9-G2 | code + security | `export { 'file' as x } from 'postgres'` chưa bị chặn (postgres.js không có export `file`, không khai thác được). | Đề xuất thêm selector cho đối xứng, hoặc bỏ cả hai selector chuỗi. |
| R9-G3 | code + security | Ngoại lệ `migrate.mjs` so tên `readFileSync`, `upPath`/`downPath` theo cú pháp, không theo nguồn gốc (che tên hoặc object literal vẫn qua). Code hiện tại không có SQL từ nguồn ngoài. | Đề xuất ràng buộc `object.type='Identifier'`, ghi giới hạn vào comment, thêm ca test che tên. |
| R9-G4 | security | `tests/**` ngoài phạm vi lint; `src/` hiện không import gì từ `tests/`. | Đề xuất `no-restricted-imports` trong `src/**` cấm đường dẫn chứa `tests/`. |
| R9-G5 | code | T037: câu "thứ tự trên màn hình là thứ tự của giao diện" dễ hiểu là phải tự sắp lại; thực tế `listServices` đã sắp bằng `compareVi`. | Đề xuất viết rõ "giữ nguyên thứ tự server trả". |
| R9-G6 | code | Thứ tự import `../log` lệch ở `services.ts:12`. | Thẩm mỹ. |
| R9-G7 | code | `check.sh` mặc định và `--full` cùng 21 s. | Ghi nhận: nhóm E chưa có test lặp 50x, nên hai chế độ chưa khác nhau; sẽ khác từ T019 (test đồng thời). |

### Bất đồng
Không có.
