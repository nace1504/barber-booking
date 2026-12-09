# T035: bản thiết kế (chưa code)

Ngày: 2026-12-09. Theo quyết định của chủ dự án cùng ngày: "KHÔNG code T035. Viết một bản thiết kế ngắn".
Nguồn: `tasks.md` mục `#### T035` (dòng 580-610) và T014 (dòng 346-359); `plan.md` "Giao diện với F2" (dòng 62-70), "Cờ chỉ dành cho dev/test" (72-87), "Bảng mã lỗi" (215-228), "Thay đổi sau G2" TĐ-1, TĐ-2 (597-598); threat model TM-03, TM-05, TM-06, TM-09, TM-14; backlog B-08, B-16, B-30, B-49, B-59.

## (a) Đăng nhập giả: trang `/admin/dev-login` và Server Action đặt cookie `dev_actor`
- **Ai gọi được:** bất kỳ ai truy cập được một server `next dev` đang chạy với `AUTH_DEV_STUB=1` (máy dev, runner CI của e2e). Không có mật khẩu, đúng thiết kế (GT-6). Server Action `devLoginAction` gọi được trực tiếp bằng action id, không cần render trang, nên **trang và action đều tự kiểm**.
- **Điều kiện bật (đã có, không đổi):** `devStubEnabled()` (`src/server/auth/actor.ts:50-55`) = `devFlagsAllowed()` (`src/server/runtime-config.ts:31-33`: không phải bản build production **và** `NODE_ENV` đúng chính xác `development`/`test`, TĐ-1) **và** `AUTH_DEV_STUB === '1'`. `isProductionBuild()` (`src/server/build-mode.ts:22-24`) là hằng build (TĐ-2).
- **T035 thêm:**
  - `dev-login/page.tsx`: dòng đầu `if (!devStubEnabled()) notFound()` (404, không gợi ý gì).
  - `dev-login/actions.ts` (`'use server'`, file mới): `devLoginAction(formData)` kiểm lại `devStubEnabled()` trước mọi việc (sai → `notFound()`), parse bằng zod (vai trò, tên hiển thị, `locationId` UUID với quản lý), rồi đặt cookie `dev_actor` (`httpOnly`, `sameSite: 'lax'`, `path: '/'`, không `maxAge`). `devLogoutAction` xóa cookie, cùng điều kiện.
- **Production bị chặn ở ba lớp:**
  1. Lúc khởi động (đã có): `register()` (`src/instrumentation.ts:21-26`) gọi `assertSafeRuntimeConfig` (`runtime-config.ts:42-51`); bản build production mà có khai báo `AUTH_DEV_STUB` (kể cả rỗng) thì thoát mã 1, không trả lời request nào. Smoke đã có: `tests/smoke/th1-prod-start.mjs:342-382`.
  2. Lúc chạy: trong bản build, `devStubEnabled()` luôn `false`, nên trang trả 404 và action từ chối, kể cả khi lớp 1 bị bỏ qua.
  3. Trong bundle (R3-G2, mới): smoke quét `.next/server/**/*.js` (bỏ `.map`, `.nft.json`) sau `next build`. Mọi file chứa chuỗi đánh dấu của mã server (`AUTH_DEV_STUB`, `TEST_HOOKS`, `dev_actor`, `DATABASE_URL is not set`) không được còn `process.env.NODE_ENV`, `process.env["NODE_ENV"]`, `process.env['NODE_ENV']`. Ca chống rỗng: chuỗi `dev_actor` phải xuất hiện ở ít nhất một chunk **khác** chunk instrumentation, nếu không thì đỏ ("quét không thấy route"). Tên ca: `R3-G2 every server chunk that holds the dev stub, test hooks or DB config has process.env.NODE_ENV replaced`.
- **Không cho phép `allowDevelopmentBuild` (R3-G1):** unit `tooling.test.ts` › `R3-G1 next.config.ts never enables experimental.allowDevelopmentBuild` (gọi config với mọi phase).
- **R4-G2/R5-G8, phương án chọn:** chứng minh trên bundle cộng một ca khởi động. Không dùng listener ở `127.0.0.1:5432`.
  - Lý do: nhánh rơi về chuỗi local chỉ có một cửa là `allowsLocalDefaults()` (`src/server/db/config.ts:56-60`, gọi ở dòng 75), và cửa này tắt khi `isProductionBuild()` là hằng `true`. Quét R3-G2 phủ mọi bản sao của `resolveDatabaseUrl` (đánh dấu bằng chuỗi `DATABASE_URL is not set`), nên chứng minh cửa này đóng ở **mọi** chunk, kể cả chunk route. Cách "`DATABASE_URL` trỏ cổng 1" không đi qua nhánh đó (R5-G8). Cách "không đặt `DATABASE_URL`" thì bị `register()` chặn trước (R4-G3).
  - Ca smoke thêm: `R5-G8 production build with NODE_ENV=development (and test) without DATABASE_URL exits with non-zero code`. Đây là chứng minh lúc chạy trên bản sao trong chunk instrumentation, với `NODE_ENV` nằm trong allowlist. Ca hiện có ở dòng 384-403 chỉ dùng `NODE_ENV=production`.
  - Phần còn lại của R4-G2 (route dùng DB, cổng đóng, trả 500 với thông báo chung): chỉ làm được khi đã có route dùng DB. Xem câu hỏi Q2.

## (b) `getActor` giả: `userId` dạng UUID
- **Hiện có:** cookie là JSON (có thể URI-encode) `{ role, displayName, locationId? , userId? }`, parse bằng zod `discriminatedUnion` (`actor.ts:36-44`). Hiện `userId` là chuỗi tùy ý (dòng 34), còn mặc định `dev:${role}:${locationId ?? 'all'}` (dòng 74) làm `service_audit.actor_user_id uuid` lỗi 22P02.
- **T035 đổi:**
  - `userId` nếu có thì phải là UUID (`UUID_RE`, dòng 31); không phải UUID thì **từ chối (trả `null`)**, không âm thầm thay bằng id khác.
  - Thiếu `userId` thì dùng UUID cố định theo vai trò: owner dùng hằng `DEV_OWNER_USER_ID`; quản lý dùng UUID suy ra tất định từ `locationId` (băm SHA-1 bằng `node:crypto` kiểu UUID v5, không thêm dependency).
  - `devLoginAction` luôn ghi `userId` tường minh.
- **Không tin dữ liệu request:** cookie chỉ được đọc sau khi `devStubEnabled()` đúng (dòng 97-99, có test "read not called"). Không đọc header, query hay trường form nào khác. Mọi khóa lạ bị bỏ, `__proto__` bị chặn (đã có test N5).
- **Test:**
  - unit `tests/unit/auth/actor.test.ts`: sửa kỳ vọng `dev:…` ở dòng 43, 51, 151, 161, 166, 171. Thêm `cookie without userId → fixed UUID per role/location` và `non-UUID userId → null`.
  - integration (trong `admin-actions.test.ts`): `dev stub actor writes service_audit (actor_user_id is a UUID)`.

## (c) `runAction()` và luật cấm `src/app` import hàm nội bộ (B-49)
- **Chữ ký** (`src/app/(admin)/admin/_lib/run-action.ts`):
  `runAction<I, T>(op: string, fn: (actor: Actor | null, input: I) => Promise<T>, input: I): Promise<{ ok: true; data: T } | ErrorResult>`.
  - Thân hàm: `const actor = await getActor(); return { ok: true, data: await fn(actor, input) }`, đúng **hai** đối số. `ctx` không bao giờ được chuyển tiếp (R6-G1, B-30, B-49).
- **Ánh xạ lỗi:**
  - `AppError` → `e.toResult()` (`src/server/errors.ts:54-56`). Riêng `INTERNAL_ERROR` luôn dùng câu ở `ERROR_TABLE` (dòng 36).
  - Mọi lỗi khác (`RangeError`, lỗi Postgres thô, …) → `INTERNAL_ERROR` 500, "Đã có lỗi xảy ra, vui lòng thử lại sau" (C1).
  - Lỗi điều hướng của Next (`redirect`, `notFound`) được ném lại bằng `unstable_rethrow` trước khi ánh xạ.
- **Log (TM-14):** một dòng `action.failed` gồm `{ op, code, sqlstate, constraint, table, errorName }`, lấy qua `findPgError` (`src/server/db/errors.ts:21-28`). Không có input, không có `message`/`detail` của lỗi Postgres hay `DrizzleQueryError` (chuỗi SQL kèm tham số).
- **Chuyển `FormData` sang input:** helper `_lib/form.ts`.
  - Giữ mọi khóa, trừ khóa nội bộ `$ACTION_…` của Next, để zod `.strict()` bắt khóa lạ (ca `extra locationId → 422`).
  - Khóa lặp → 422.
  - `expectedVersion` dạng `/^[1-9][0-9]*$/` thì đổi sang number; còn lại giữ nguyên để `parseExpectedVersion` trả 400.
  - Kết quả là object thường, nên lưu ý B-16 không phát sinh.
- **Chặn import (khuyến nghị: luật lint, không dùng test quét):**
  - Thêm một khối `files: ['src/app/**']` trong `eslint.config.mjs` với `no-restricted-imports`. Khối này phải **lặp lại** pattern `tests/` của khối `src/**` (dòng 178-195), vì flat config ghi đè tùy chọn.
  - (1) `regex` cấm mọi đường dẫn sâu `server[\\/]catalog[\\/]` (gồm `internal`, `availability`, `eligibility`, `schedule-data`; alias `@/` lẫn tương đối). `src/app` chỉ import barrel `@/server/catalog`.
  - (2) pattern `importNames` cho mọi module: `loadScheduleData`, `eligibleBarbers`, `computeAvailability`, `possibleStarts`, `MAX_SCHEDULE_RANGE_DAYS`, `DayRange`, `Interval`, `ScheduleData` (đúng danh sách `src/server/catalog/internal.ts:7-10`).
  - (3) đề xuất thêm: cấm `server/db` và `server/test-hooks` trong `src/app`, để không dựng được `ctx`.
  - Thêm `no-restricted-syntax` cho `ExportAllDeclaration` và `ExportNamedDeclaration[source]` trong `src/app` (R6-G1: không xuất lại). Phải lặp các selector `noDangerousHtml`, `unsafe`, `file`.
  - Lý do chọn lint: kiểm theo cây cú pháp (bắt cả `import type`, `export … from`, nhiều dòng), chạy trong `check.sh` và editor, `noInlineConfig` (dòng 165) đã chặn `eslint-disable`. Repo đã có tiền lệ kiểm ngược bằng `ESLint.lintText` với file probe (`tests/unit/tooling.test.ts:56-78`). Test quét bằng regex thì dễ lọt.
  - Giới hạn: `import()` động, `require`, và file trung gian ngoài `src/app` xuất lại tên nội bộ không bị bắt. Ghi vào tồn dư TM-03.
- **Test:**
  - unit `tooling.test.ts` › `TM-03 src/app never imports or re-exports catalog internal functions`. Probe `src/app/__lint_probe__.ts` với từng dạng cấm: alias, tương đối, `internal.ts`, `eligibility`, `import type`, `export {…} from`, `export *`. Mỗi dạng phải đỏ; `import { renameBarber } from '@/server/catalog'` phải xanh.
  - unit `run-action.test.ts`: 5 ca của tasks (dòng 603, 606), thêm `runAction passes exactly two arguments to the service function`.

## (d) Header bảo mật (R2-G3) và logger (R2-G4)
- **Header:** `next.config.ts` (hiện chỉ có dòng 5-8) chuyển sang dạng hàm `(phase) => config`, với `headers()` cho `/:path*`:
  - `Content-Security-Policy`: `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`.
  - `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`.
  - Chỉ ở `PHASE_DEVELOPMENT_SERVER` mới thêm `'unsafe-eval'` và `ws:` cho HMR. Dựa vào `phase`, không dựa `NODE_ENV`, vì `next start` giữ `NODE_ENV` có sẵn (R2-1).
  - Test: unit mới `tests/unit/next-config.test.ts` › `R2-G3 headers() sets anti-framing, nosniff, referrer policy and CSP for every path` (phase build/start, không có `unsafe-eval`) và `dev phase adds only unsafe-eval and ws:`.
- **Logger:** `src/server/log.ts:23-29` (`redact` của `Error`).
  - Lỗi có SQLSTATE (`name === 'PostgresError'` hoặc có `code` dạng 5 ký tự): bỏ `message` và `detail`, chỉ giữ `code`, `constraint`, `table`.
  - `DrizzleQueryError` cũng bỏ `message`.
  - `cause` tiếp tục không được ghi (giữ như hiện tại).
  - Test: `tests/unit/log.test.ts` › `R2-G4 redact drops message and detail of a Postgres error`; ca `TM-14 logging a wrapped Postgres error …` ở `run-action.test.ts`.

## (e) Thứ tự việc con, commit và file chạm
Nhóm 1, nền an toàn, không có UI:
1. `fix(log)` R2-G4.
2. `feat(config)` R2-G3 + R3-G1.
3. `fix(auth)` getActor UUID.
4. `chore(lint)` B-49 + B-08: thêm `playwright.config.ts` vào `ROOT_CONFIG_FILES`, dòng 24.
5. `feat(admin)` `runAction` + helper form + `ActionError`.

Nhóm 2, giao diện và hạ tầng test:

6. Layout, trang chủ quản trị, dev-login.
7. Action thật đầu tiên + `admin-actions.test.ts`.
8. Playwright + e2e + `test:e2e`.
9. Smoke R3-G2, R5-G8.
10. `docs/architecture.md` + báo cáo task.

File chạm (M = mới, S = sửa; \* = **không có** trong "File chạm" của tasks.md dòng 601):
- Sửa: `src/server/log.ts`\*, `tests/unit/log.test.ts`\*, `next.config.ts`\*, `src/server/auth/actor.ts`\*, `tests/unit/auth/actor.test.ts`\*, `eslint.config.mjs`, `tests/unit/tooling.test.ts`, `src/app/(admin)/admin/layout.tsx`, `package.json`, `tests/smoke/th1-prod-start.mjs`\*, `docs/architecture.md`.
- Mới: `tests/unit/next-config.test.ts`\*, `src/app/(admin)/admin/page.tsx`, `src/app/(admin)/admin/dev-login/page.tsx`, `src/app/(admin)/admin/dev-login/actions.ts`\*, `src/app/(admin)/admin/_lib/run-action.ts`, `src/app/(admin)/admin/_lib/form.ts`\*, `src/app/(admin)/admin/_components/ActionError.tsx`, `src/app/(admin)/admin/barbers/actions.ts`\* (tùy Q3), `playwright.config.ts`, `tests/e2e/global-setup.ts`, `tests/e2e/helpers.ts`, `tests/e2e/admin-shell.spec.ts`, `tests/unit/run-action.test.ts`, `tests/integration/admin-actions.test.ts`.
- Không chạm: `.github/workflows/ci.yml`. Bước e2e (dòng 37-41) đã cài chromium và đặt `AUTH_DEV_STUB=1`. `.gitignore` đã có `test-results/`, `playwright-report/`.

## (f) Những điểm có thể lệch khỏi plan/tasks
- **Dependency:** không thêm. `@playwright/test` 1.65.1 đã có (`package.json:49`). Trình duyệt chromium tải bằng `npx playwright install` (local cần chạy một lần; CI đã có).
- **Độ lớn vượt M:** 10 việc con, khoảng 25 file, gồm hạ tầng e2e và smoke. Đề xuất tách:
  - **T035a** "nền an toàn": nhóm 1, việc 1-5, kèm `run-action.test.ts`.
  - **T035b** "khung giao diện + Playwright + smoke": việc 6-10.
  - Mỗi phần cỡ M. Điều kiện B-49 vẫn xong trước Server Action đầu tiên, vì `devLoginAction` thuộc T035b.
- **File chạm ngoài danh sách tasks** (đánh dấu \* ở (e)): do các bổ sung R2-G3, R2-G4, R3-G2, getActor UUID kéo theo nhưng chưa ghi vào dòng "File chạm". Cần cập nhật tasks.md.
- **Câu thông báo mới cho người dùng** (đề xuất nguyên văn, cần duyệt):
  - Điều hướng: "Tổng quan", "Cơ sở", "Dịch vụ", "Nhật ký", "Thợ", "Giờ mở cửa", "Ca làm việc", "Ngày nghỉ", "Lịch tuần", "Đăng xuất".
  - Đầu trang: "Xin chào, {tên hiển thị}", "Chủ thương hiệu", "Quản lý cơ sở".
  - Chưa đăng nhập: "Vui lòng đăng nhập" (đã có). Ở dev thêm liên kết "Đăng nhập thử".
  - Trang dev-login: "Đăng nhập thử (chỉ dùng khi phát triển)", "Vai trò", "Tên hiển thị", "Mã cơ sở", nút "Đăng nhập thử". Lỗi: "Mã cơ sở không hợp lệ".
  - Nút lỗi "Tải lại", "Thử lại" (plan dòng 228).
  - Menu ở T035 liệt kê đủ mục, nhưng trang của từng mục chỉ có từ T036-T041 (tạm thời 404).
- **Threat model** (sửa văn bản đã duyệt G2, cần duyệt theo lệ "sửa sau G2"):
  - TM-06 tồn dư: Server Action `devLoginAction` gọi được bằng id trên mọi `next dev` có cờ.
  - TM-03 tồn dư: giới hạn của luật lint B-49.
  - TM-14: logger bỏ `message`/`detail` lỗi Postgres.
  - Tồn dư mới: CSP còn `'unsafe-inline'` cho script, nên chống XSS chủ yếu nhờ React escape và TM-08. Muốn bỏ thì cần nonce qua proxy/middleware, đụng TM-05.
- **B-30:** T035 chỉ làm mức tối thiểu (Server Action không dựng `ctx`, bảo đảm bằng cấu trúc `runAction` và luật lint). Phương án mạnh ("`ctx.now` chỉ có tác dụng khi `TEST_HOOKS=1`") chạm `src/server/db/tx.ts`, ngoài phạm vi.
- **B-59:** thuộc test integration của T034, không chạm file của T035. Đề xuất **không gộp** vào T035 (giữ cỡ M). Nếu agent đang sửa `tests/integration/**` xử lý nó thì T035 không bị ảnh hưởng.
- **Ca R4-G2 "route dùng DB":** T035 không có route nào đọc DB, nên ca này chưa làm được trong T035 (Q2).
- **Bốn ca `admin-actions.test.ts`** (tasks dòng 604) cần Server Action thật cho thợ (403 với `barberId` của B2, 422 khi có `locationId` thừa, 400 khi thiếu version). Màn hình thợ là T038 (Q3).
- **Dạng trả thành công** `{ ok: true, data }`: plan chỉ định nghĩa dạng lỗi. Đây là giả định, chọn cách đơn giản nhất.

## Câu hỏi cho chủ dự án
- **Q1. Tách T035 thành T035a/T035b như (f)?** Khuyến nghị: có.
- **Q2. Ca R4-G2 "gọi route dùng DB, cổng đóng → 500 chung":**
  - (A) chuyển sang T036 (màn hình cơ sở, route DB đầu tiên). Khuyến nghị.
  - (B) T035 thêm một lần đọc DB giả tạo vào trang quản trị.
  - R5-G8 vẫn làm trong T035 theo cách ở mục (a).
- **Q3. Bốn ca `admin-actions.test.ts`:**
  - (A) T035 tạo `barbers/actions.ts` với `createBarberAction` và `renameBarberAction`, chưa có UI; T038 thêm UI. Khuyến nghị: luật B-49 được thử trên action thật.
  - (B) dời bốn ca sang T038; T035 chỉ dựng khung và ca cho `devLoginAction`.
- **Q4. Duyệt danh sách câu chữ** ở (f) và các sửa threat model (TM-03, TM-06, TM-14, tồn dư CSP `'unsafe-inline'`).
- **Q5. Mở rộng luật lint** cấm `src/app` import `server/db` và `server/test-hooks` (ngoài danh sách B-49)? Khuyến nghị: có.
