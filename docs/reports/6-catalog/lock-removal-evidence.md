# Bằng chứng "bỏ khóa thì test đỏ" (T034)
Người làm: phiên chính (Điều phối viên, chạy tiền cảnh theo yêu cầu chủ dự án 2026-12-09) · Ngày: 2026-12-09 · Nhánh: `feat/6-catalog` · Commit gốc: `c5dd1b67ab9d022b7987f8b7ed871b0b3a30994e`

Yêu cầu: NFR-007 (c2), (d), VC-9, ADR-0002 "Kiểm thử bắt buộc (d)", RP-2. Không viết test mới, không commit phần bỏ khóa.

## Cách chạy
- Thứ tự: chạy cả ba biến thể **trước**, sau đó mới tạo hai file báo cáo này và sửa dòng 568 của tasks.md. Vì vậy trước mỗi biến thể `git status --short` thật sự rỗng, HEAD = `c5dd1b6`.
- Trước khi sửa, sao lưu đúng file sẽ sửa (`src/server/db/tx.ts`; ở V2 thêm `tests/integration/helpers/race.ts`) ra scratchpad của phiên, ngoài repo.
- Mỗi biến thể **một lượt** (B-38: timeout cứng 300 s):
  ```
  CONCURRENCY_RUNS=50 timeout 300 npx vitest run --project integration \
    tests/integration/concurrency/template.test.ts \
    tests/integration/concurrency/exceptions.test.ts \
    tests/integration/write-ops/rp02-lock-required.test.ts \
    --reporter=json --outputFile=<scratchpad>/vN.json
  ```
  `CONCURRENCY_RUNS=50` làm mỗi test "50x" tự lặp 50 vòng (`runs()` trong `race.ts`); không cần lặp cả lượt chạy.
- Ngay sau lượt chạy, trong cùng lệnh shell:
  - chép mọi bản sao lưu về (V2: cả `tx.ts` và `race.ts`);
  - `git diff --exit-code` thoát 0, `git status --short` rỗng, HEAD không đổi;
  - chỉ khi đạt cả ba thì mới sang biến thể kế.
- Khôi phục bằng bản sao lưu, không dùng `git checkout --` như tasks.md (dòng 560, 563, 569) ghi. Lý do:
  - Quy tắc C8 (tasks.md "Quy tắc vận hành" mục 8: không dùng `git checkout --`/`git restore`/`git reset --hard`/`git clean`; cách áp dụng xem P4-T015-T016.md, P4-T017.md, P4-T021.md, P4-T022.md) cấm lệnh này.
  - Hai nguồn mâu thuẫn nhau; chủ dự án đã chốt sửa câu chữ T034 theo C8 (B-60, 2026-12-09).
- Các test dừng ở vòng đỏ đầu tiên (`expect` ném lỗi). Vì vậy:
  - Số liệu ghi là "đỏ ở vòng k / 50", không phải "số vòng đỏ / 50".
  - Mỗi test đỏ chỉ cho **một mẫu**: vòng đầu tiên đỏ.
  - Đếm đủ 50 vòng cần sửa test, ngoài phạm vi T034.

## Diff tạm đã áp (không commit)
V1 và V2, `src/server/db/tx.ts` (đúng một chỗ: câu khóa của `withLocationLock`; giao dịch, thứ tự bước, móc giữ nguyên):
```diff
 /** withLocationLock (step 5). */
-export const LOCATION_LOCK_SQL = 'SELECT id FROM location WHERE id = $1 FOR UPDATE';
+export const LOCATION_LOCK_SQL = 'SELECT id FROM location WHERE id = $1';
```
Chỉ V2, thêm `tests/integration/helpers/race.ts`. Diff này bỏ barrier, giữ `passed.add` để `assertBothPassedBarrier` không đỏ giả. Độ trễ vẫn giữ: V2 chỉ là biến thể "bỏ khóa + bỏ barrier" chủ dự án đã duyệt cho lần này (xem "Phần chưa làm").
```diff
       if (!current || !isSide(callTag)) return;
       const iteration = current;
-      await iteration.barrier.arrive(callTag);
+      // T034 V2: barrier removed
       iteration.passed.add(callTag);
```

## Kết quả
| Biến thể | Lệnh thoát | Thời gian | Xanh / đỏ (44 test) |
| --- | --- | --- | --- |
| V0 có khóa (commit gốc) | 0 | 22 s | 44 / 0 |
| V1 bỏ khóa | 1 | 31 s | 17 / 27 |
| V2 bỏ khóa + bỏ barrier | 1 | 32 s | 17 / 27 (cùng tập test đỏ với V1) |
| V3 bỏ khóa + bỏ barrier + bỏ độ trễ (chạy 2026-12-09, HEAD `66d784c`) | 1 | 31 s | 17 / 27 (cùng tập test đỏ với V1) |

44 test gồm: `template.test.ts` 12, `exceptions.test.ts` 4, `rp02-lock-required.test.ts` 28 (1 ca miễn khóa, 21 hàm, 6 ca đối chứng).

| Test | V0 | V1 bỏ khóa | V2 bỏ khóa + barrier |
| --- | --- | --- | --- |
| NFR-007 (c2) 50x `saveTemplateDay`, skipVersionCheck + delay | xanh 50/50 | **đỏ ở vòng 1/50**: trạng thái trộn | đỏ ở vòng 1/50 |
| NFR-007 50x `saveException` cùng ngày (exceptions.test.ts) | xanh 50/50 | **đỏ ở vòng 1/50**: trạng thái trộn | đỏ ở vòng 1/50 |
| VC-9 50x `setOpeningHours` ↔ `saveTemplateDay` | xanh 50/50 | **đỏ ở vòng 1/50**: cả hai cùng ok, ca 08:00-12:00 nằm ngoài giờ mở cửa 09:00-20:00 | đỏ ở vòng 1/50 |
| VC-9 xác định (i) | xanh | đỏ: `waitForLockWait: no session waited on a lock among pids … within 2000 ms` | đỏ, cùng thông báo |
| VC-9 xác định (ii) | xanh | đỏ: `waitForLockWait: no session waited on a lock among pids … within 2000 ms` | đỏ, cùng thông báo |
| NFR-007 (b) xác định | xanh | đỏ: `waitForLockWait: no session waited on a lock among pids … within 2000 ms` | đỏ, cùng thông báo |
| (c2) precondition "saveTemplateDay still waits on the location lock" | xanh | đỏ: `waitForLockWait: no session waited on a lock among pids … within 2000 ms` | đỏ, cùng thông báo |
| exceptions precondition "saveException still waits on the location lock" | xanh | đỏ: `waitForLockWait: no session waited on a lock among pids … within 2000 ms` | đỏ, cùng thông báo |
| `rp02-lock-required`: 18 hàm dùng `withLocationLock` | xanh 18/18 | **đỏ 18/18** | đỏ 18/18 |
| `rp02`: `updateService`, `setServiceActive`, `deleteService` (dùng `withServiceLock`) | xanh | xanh (đúng: không dùng khóa cơ sở) | xanh |
| `rp02` ca đối chứng "fake op takes withLocationLock passes" | xanh | đỏ (đúng: khóa giả cũng đã mất) | đỏ |
| `rp02` các ca đối chứng còn lại, ca miễn khóa | xanh | xanh | xanh |
| NFR-007 (c1), VC-5 (c) 50x (bật kiểm version) | xanh | xanh | xanh |
| (c2)/exceptions precondition "no barber lock conflict", "control: step-6 row lock", TH-1, VC-8 (3) | xanh | xanh | xanh |

Ví dụ trạng thái trộn (V1, (c2) vòng 1):
- Hai `expect` "cả hai ok" (`template.test.ts:464-465`) đã qua. Test đỏ ở `toContainEqual` (`template.test.ts:467-470`), trước `expect(r.delayed)`. Vậy lỗi đúng là trạng thái trộn, không phải lỗi phụ.
- Hai lời gọi `saveTemplateDay` thay cả ngày Thứ Hai bằng `[09:00-12:00]` và `[13:00-15:00]`. Ngày cuối cùng là `[[540,720],[780,900]]`, tức cả hai danh sách:
```
AssertionError: run 1: final [[540,720],[780,900]]: expected [ [ [ 540, 720 ] ], [ [ 780, 900 ] ] ] to deep equally contain [ [ 540, 720 ], [ 780, 900 ] ]
```
Ví dụ VC-9 (V1, vòng 1): `expected [ true, true ] to have a length of 1 but got 2` (`template.test.ts:547`). Cả đổi giờ mở cửa sang 09:00-20:00 và lưu ca 08:00-12:00 đều thành công, nên ca bắt đầu trước giờ mở cửa.

Ví dụ `rp02`:
- Hàm không còn khóa nào trên hàng `location`: `RP-2: saveTemplateDay finished without waiting for the location lock (missing withLocationLock / withServiceLock?)`.
- Hàm có khóa hàng `location` khác, ví dụ `setOpeningHours`: `waited on another locking statement, not on the lock of withLocationLock … SELECT "schedule_version" AS v FROM "location" WHERE id = $1 FOR UPDATE`.

### V3: bỏ khóa + bỏ barrier + bỏ độ trễ (đối chứng tasks.md:567)
Diff tạm: `tx.ts` như V1, cộng `race.ts`:
```diff
-      await iteration.barrier.arrive(callTag);
+      // T034 V3: barrier removed
       iteration.passed.add(callTag);
 ...
-  if (delay) {
+  if (delay && false) { // T034 V3: delay removed
```
Các test 50x đọc theo thứ tự `expect`, nên phân biệt được "có trộn/xung đột" với "không":

| Test 50x | V3 | Ý nghĩa |
| --- | --- | --- |
| NFR-007 (c2) `saveTemplateDay` | đỏ ở vòng 1/50, `template.test.ts:470`: trạng thái trộn `[[540,720],[780,900]]` | Vẫn bắt được lỗi thật, không cần barrier lẫn độ trễ |
| VC-9 `setOpeningHours` ↔ `saveTemplateDay` | đỏ ở vòng 1/50: `expected [ true, true ] to have a length of 1` | Vẫn bắt được lỗi thật (VC-9 không kiểm `delayed`) |
| NFR-007 `saveException` cùng ngày | đỏ ở vòng 1/50, `exceptions.test.ts:272`: `expected undefined to be defined` (`r.delayed`) | Vòng 1 **không** trộn (đã qua `toContainEqual`); đỏ chỉ vì không có bên bị trễ. Không có độ trễ thì cặp này không lộ lỗi ở vòng 1 |

Sau V3: `git diff --exit-code` thoát 0, `git status --short` rỗng, HEAD = `66d784c`.

## Nhận xét
- **(c2) đỏ khi bỏ khóa, nên (c2) chứng minh được khóa cơ sở.**
  - Khi bỏ khóa cơ sở và bật `skipVersionCheck`, bên thứ hai vẫn chờ khóa hàng `shift_template` mà câu DELETE của bên kia lấy (comment `template.test.ts:10-13`).
  - Khóa hàng đó không giữ được ngữ nghĩa "thay cả ngày": ở READ COMMITTED, câu DELETE của bên sau không thấy các hàng bên trước vừa INSERT, nên bên sau chèn thêm và ra trạng thái trộn.
  - Vì vậy bằng chứng của (c2) là kết quả cuối, không phải việc có chờ khóa.
- **NFR-007 (c1) và VC-5 (c) vẫn xanh khi bỏ khóa, đúng thiết kế.**
  - Khi kiểm version bật, `lockVersionRow` lấy `FOR UPDATE` trên hàng `barber` ở bước 6 (`version.ts`). Hai lời gọi cùng đơn vị version vì thế chạy tuần tự, bên sau nhận `VERSION_CONFLICT`.
  - Hai test này không dùng làm bằng chứng cho khóa cơ sở.
- **Phạm vi bằng chứng.**
  - Độ nhạy về hành vi chỉ được chứng minh cho (c2), cặp `saveException` cùng ngày và VC-9.
  - Các cặp khác đơn vị version còn lại (ví dụ ngoại lệ ↔ giờ mở cửa, gán dịch vụ ↔ ngừng dịch vụ) chỉ được bảo đảm về **cấu trúc** qua `rp02-lock-required`, tức kiểm 18/18 hàm có đi qua `withLocationLock`. Mức này đủ cho RP-2, nhưng T034 không phải bằng chứng hành vi cho mọi cặp.
- **Vai trò barrier.**
  - Số đo (V1, V2, V3; một mẫu mỗi test, vì test dừng ở vòng đỏ đầu):
    - Bỏ barrier (V2): cả ba test 50x vẫn đỏ ở vòng 1 vì lỗi thật. Barrier **không** cần cho độ nhạy khi đã có độ trễ.
    - Bỏ cả barrier lẫn độ trễ (V3): (c2) và VC-9 vẫn lộ lỗi thật ở vòng 1; `saveException` thì **không** lộ ở vòng 1. Phần tạo chồng lấn ở cặp này là **độ trễ**, không phải barrier.
    - Kết luận có số đo: trên máy này, độ nhạy khi bỏ khóa đến từ `Promise.all` với client mở sẵn, cộng độ trễ cho cặp `saveException`. Barrier không làm tăng độ nhạy đo được.
  - V2 chỉ ảnh hưởng tới các test dùng `createRace`: ba test 50x, (c1) và VC-5 (c). Các ca xác định và `rp02` không dùng barrier, nên "cùng tập test đỏ với V1" là điều hiển nhiên, không phải bằng chứng.
  - Vì sao vẫn giữ barrier (lý do thiết kế, phần này chưa có số đo riêng):
    - Barrier ở `afterResolveBeforeLock` bảo đảm không bên nào tới bước khóa, và do đó không bên nào commit, trước khi cả hai đã qua bước tra đích.
    - Không có barrier, lệch thời điểm khởi động có thể để một bên chạy xong cả giao dịch trước khi bên kia bắt đầu. Khi đó hai lời gọi thực chất chạy nối tiếp, nên khi bỏ khóa test có thể xanh giả. Ở trạng thái có khóa, test cũng không thấy được chờ khóa thật (`assertSawLockWait`, quy tắc 4).
    - Trên máy này không lộ hiện tượng đó (V3), nhưng nó phụ thuộc tải máy và độ trễ khởi động. Trên CI chậm hơn hoặc khác lịch thì barrier là thứ bảo đảm, không phải may mắn. Chưa đo trường hợp "có khóa, bỏ barrier" (barrier có cần cho `assertSawLockWait` không); việc này ngoài các biến thể chủ dự án yêu cầu.
- **Sai khác so với B-38 (2), chưa xử lý.**
  - B-38 bắt buộc kết nối phụ trong test đặt `SET lock_timeout = '5s'`. Các kết nối `a`, `b`, `observer` (`openRaceClients`) và kết nối `other` (vai migrator, giữ khóa `holdRow`) trong `rp02-lock-required` **chưa** đặt.
  - Client `a`/`b` đi qua giao dịch ghi nên đã có `lock_timeout` 3 s. Chỗ hở là `observer` và `other`: nếu một giao dịch sót còn giữ hàng, chúng có thể chờ vô hạn. Khi đó `scripts/check.sh` (CI, hook Stop) không có timeout cứng.
  - Lần chạy T034 được che bởi `timeout 300`.
  - T034 không được sửa test, nên mục này chuyển thành backlog B-59.
  - **Cập nhật 2026-12-09:** đã xử lý ở B-59 (commit `547bd02`, xem `P4-B059.md`).

## Phần chưa làm so với tasks.md
- Không còn. Đối chứng "bỏ cả barrier lẫn độ trễ" (tasks.md:567) đã chạy ở V3 theo quyết định chủ dự án 2026-12-09.

## Khôi phục và kiểm lại
- Sau V1 và sau V2: `git diff --exit-code` thoát 0, `git status --short` rỗng, HEAD = `c5dd1b6`.
- Sau khi khôi phục và viết báo cáo, chạy `bash scripts/check.sh --full`:
  - thoát **0**;
  - unit 27 file / 300 test xanh (3,9 s), integration 40 file / 833 test xanh (39,1 s);
  - bắt đầu 21:45:50.

## Sự cố lần chạy đầu
**Diễn biến**
- Lần đầu, T034 được giao cho agent `implementer` chạy nền.
- Agent đọc sai `CONCURRENCY_RUNS`: viết script lặp cả lượt vitest 50 lần, mỗi lượt lại đặt `CONCURRENCY_RUNS=50`, tức khoảng 50 vòng × 50 lượt cho mỗi trạng thái (khoảng 20 phút một trạng thái).
- Agent kết thúc lượt để chờ script nền và bị dừng giữa chừng, không có báo cáo.
- Script chạy được 17 lượt ở trạng thái **có khóa**, đều thoát 0 (theo `exits.txt` do script ghi). Nó bị giết trong lượt 18.

**Kiểm tra sau sự cố**
- `tx.ts` chưa từng bị sửa: `git status --short` và `git diff --stat` rỗng.
- Hai bản sao lưu còn sót trong scratchpad trùng byte với HEAD (`cmp` với `src/server/db/tx.ts` và `tests/integration/helpers/race.ts`).
- Không còn tiến trình node nào: `Get-CimInstance Win32_Process` lọc `node.exe`, `bash.exe`, `timeout.exe`; chỉ thấy shell của chính lệnh kiểm.
- Không có kết nối Postgres nào: truy vấn `pg_stat_activity` lọc `backend_type = 'client backend'` (trừ phiên kiểm) trả 0 dòng.

**Xử lý**
- Chủ dự án cho phép xóa các file sót và chạy lại ở tiền cảnh, mỗi trạng thái một lượt. Đó là lần chạy ghi trong báo cáo này.
- Câu chữ tasks.md T034 về `CONCURRENCY_RUNS=50` (dòng 568) đã sửa để tránh hiểu nhầm. Các dòng còn lại (khôi phục, cách đếm) đã sửa theo B-60 ngày 2026-12-09.
