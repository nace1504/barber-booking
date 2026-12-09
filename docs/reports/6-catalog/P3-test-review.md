# Review kiểm thử P3 (test-engineer): F1 Danh mục và giờ làm
Ngày: 2026-11-28 · Nhánh: `feat/6-catalog` · Đối tượng: `docs/features/6-catalog/tasks.md` (chưa commit) · Trạng thái: chờ G3

Phạm vi: chỉ phần kiểm thử của tasks.md. Không viết test, không viết code, không sửa spec, plan, ADR, `.github/`, `.claude/`, `docs/process/`. Giữ nguyên ID task, nhãn "Cần phép", độ lớn S/M/L (không task nào lên L).

Đã đối chiếu với: `spec.md` (mọi tiêu chí đánh số), `plan.md` (Chiến lược kiểm thử, NFR-007 (a)(b)(c1)(c2)(d), VC-1..VC-14, TH-1, bảng mã lỗi, giao thức 10 bước), ADR-0002 (mục Kiểm thử bắt buộc), `threat-model.md`, `DEFINITION-OF-DONE.md`.

Kết quả chạy: `bash scripts/check.sh` xanh (exit 0). Chưa có code nên chưa có test để chạy; chỉ sửa tài liệu.

## 1. Phủ tiêu chí chấp nhận
Đã thêm bảng **"Tiêu chí chấp nhận → test"** vào phần truy vết của tasks.md: mỗi tiêu chí đánh số của FR-001..FR-016 và NFR-001..NFR-008 trỏ tới test cụ thể kèm loại (U/I/E/S/P). Chỗ thiếu trước review và cách bổ sung:

| Tiêu chí | Thiếu gì | Bổ sung ở |
| --- | --- | --- |
| FR-003 (1) | Không test định dạng "01/12/2026 10:15" | T008 unit `formatDateTime` (thêm biên qua nửa đêm UTC) |
| FR-003 (3) | Chỉ kiểm manager, thiếu "khách" | T018: null actor → 401 |
| FR-008 (1) | "Mọi Thứ Hai và Chủ Nhật hiện đúng" chỉ kiểm dòng DB | T032: nhiều tuần liên tiếp, ngày nghỉ thay giờ |
| FR-008 (2)(3)(4) | Chỉ unit schema, chưa gọi thẳng lớp dịch vụ (NFR-002) | T022 integration gọi thẳng, DB không đổi; biên 00:00-23:30, 24:00, open = close |
| FR-009 (5), FR-008 (5) | Chưa kiểm qua DB | T030 |
| FR-010 (1)(2)(3)(5) cho ngoại lệ | T026 chỉ có "ngoài giờ mở cửa" | T026 đủ 5 tiêu chí cho ngoại lệ |
| FR-011 (4) | Phần "sửa" ngày đã qua của thợ, biên "hôm nay" | T026, T027, T028 |
| NFR-003 (2) | Chưa áp cho ngày nghỉ và D19 | T023, T027 |
| NFR-006 | Chỉ kiểm cột `barber` | T007: quét mọi bảng F1, không có cột dữ liệu khách |
| FR-016 (5) | Chỉ JSON `publicCatalog`, spec nói "bất kỳ trang" | T042 e2e quét HTML trang công khai |
| FR-014 | Điều kiện "T đủ điều kiện cho S" chưa có test | T030 |

Thêm ca biên ở T005, T015, T017-T019, T021, T023, T024, T026-T029, T032 (độ dài 50/51, 100/101, 200/201; 30/240 phút; ngày hôm nay; 31/32 ngày; tuần qua năm mới; ca chạm biên giờ mở cửa).

## 2. Test đi cùng code
- Nhóm E/F: mọi task chức năng có test integration trong cùng commit. T025 là task chỉ có test, nhưng nằm ngay sau T024 và đã có từ trước. Đã bổ sung để khóa cơ sở của `saveTemplateDay` được kiểm **ngay ở T024** (qua dòng `lockTarget` của test mới `rp02-lock-required`), không phải chờ T025.
- Nhóm G: mỗi màn hình thêm dòng vào test integration gọi thẳng Server Action (`tests/integration/admin-actions.test.ts`, khung ở T035) trong cùng commit. E2E chỉ kiểm luồng giao diện, không thay integration.
- T042 (e2e cuối) chỉ còn luồng xuyên suốt và kiểm đường HTTP thật. Bằng chứng chính của NFR-002 nằm ở T013/T033 (lớp dịch vụ) và T035 (Server Action).
- Thêm test chống "test lặng lẽ không chạy": `npm test` phải gồm project integration và không cho "không có test vẫn xanh" (T002); script `test:smoke`/`test:e2e` phải tồn tại vì CI gọi chúng với `--if-present` (T014, T035).

## 3. Các điểm implementer chưa chắc

### 3.1 VC-4 "không mở giao dịch ghi": `onTxAttempt = 0` chưa đủ chặt
- **Vì sao chưa đủ:** `onTxAttempt` chỉ đếm khi đường đi qua `runWriteTx`. Một hàm lỡ mở giao dịch bằng cách khác, hoặc truy vấn DB trước khi validate, vẫn cho 0.
- **Đã sửa (T011, T013):** thêm `query-spy`, là client postgres.js tạo với tùy chọn `debug` có sẵn để ghi mọi câu lệnh. Không cần dependency mới. VC-4 kiểm 0 câu lệnh trên client của lời gọi, giữ `onTxAttempt = 0` làm lớp thứ hai, và có **ca đối chứng**: với input hợp lệ thì phải thấy `BEGIN` và `onTxAttempt ≥ 1`, để bộ đếm không xanh vô điều kiện.
- **Đã cân nhắc, không chọn:**
  - `pg_stat_database.xact_*`: số liệu được đẩy trễ, test sẽ chập chờn.
  - Bộ đếm xid (`pg_current_snapshot`): xid chung cả cụm, nên các file test chạy song song ở DB khác cũng làm bộ đếm tăng.
  - `updated_at`/version: đã có trong snapshot, nhưng chỉ chứng minh "không ghi", không chứng minh "không mở giao dịch".
- **Điều kiện:** lớp dịch vụ phải nhận client DB qua `ctx` (hoặc nhà máy client thay được trong test). Đã ghi ở T011.

### 3.2 Test đồng thời 50x (T019-T026): chạy song song chưa chắc đã tạo race
Thêm mục **"Quy ước test đồng thời"** ở phần quy ước chung:
- **Hai client riêng + client quan sát; kiểm `pg_backend_pid` khác nhau.** Nếu hai phía dùng chung một pool nhỏ, `Promise.all` bị tuần tự hóa ngay ở phía client và test xanh dù không có đồng thời thật.
- **Barrier bắt buộc** ở móc `afterResolveBeforeLock` (móc đã có trong plan): cả hai phía phải tới đó rồi mới đi tiếp. Barrier có thời hạn. Không đặt barrier sau khi đã lấy khóa, vì sẽ gây deadlock giả.
- **Độ trễ ≤ 50 ms** ở `betweenCheckAndWrite`/`betweenDeleteAndInsert`.
- **Bằng chứng chồng giao dịch:** quan sát `pg_stat_activity.wait_event_type = 'Lock'`. Test đỏ nếu không lần nào thấy phía thua chờ khóa.
- **Kiểm mã lỗi của phía thua**, không chỉ kiểm "không cả hai cùng thành công".
- **Ca xác định cho cả hai thứ tự** ở VC-9, VC-5 (d) và gán ↔ ngừng dịch vụ, để cả hai nhánh kết quả chắc chắn được kiểm, không phụ thuộc phân bố ngẫu nhiên.
- **T010:** thêm unit cho tính chất móc mà barrier cần: móc async được await, lọc theo `callTag`, `reset()`.
- **T011:** thêm `race.ts` và test tự kiểm của nó.
- **Phát hiện thêm ở T021:** bất biến "không gán dịch vụ đang ngừng được tạo sau khi ngừng" **không quan sát được từ trạng thái cuối**, vì thứ tự hợp lệ và thứ tự lỗi cho cùng một trạng thái DB. Đã thay bằng hai ca thứ tự xác định có quan sát chờ khóa, cộng 50x có ghi thứ tự hoàn tất.
- **Ghi chú ở T019:** ca "tên trùng" và "xóa cơ sở ↔ thêm thợ" được `UNIQUE`/FK giữ cả khi không có khóa, nên chúng kiểm ràng buộc và ánh xạ lỗi, không phải bằng chứng khóa. Đã thêm kỳ vọng mã lỗi cho phía thua: 404 chứ không phải "phải xóa thợ trước", không để lỗi 23503 thô lọt ra.
- **Thời gian chạy:** ước tính 5-15 s mỗi test 50x, toàn nhóm khoảng 1-2 phút tuần tự (ít hơn khi các file chạy song song). Ngân sách ở T025 hạ từ 60 s xuống 15 s mỗi test, kèm yêu cầu ghi thời gian thật.
- **Tách khỏi `check.sh`?** Đề xuất **không tách** (GT-14). Tách mà không có bước CI bắt buộc thì test thành tùy chọn, trái P5. Tách kèm bước CI thì phải sửa `ci.yml`, tức gộp vào lần xin phép T003. Ghi thành QT-3, chỉ mở khi đo thực tế vượt ngân sách. Không thêm cờ giảm số lần lặp.
- **Bổ sung RP-2 liên tục:** thêm test tham số hóa `rp02-lock-required` (T013). Với mỗi hàm ghi, một client ngoài giữ khóa hàng `location`/`service`, và test kiểm lời gọi phải chờ khóa. Như vậy "đường ghi quên khóa" bị bắt ở mỗi lần chạy `check.sh`, không chỉ một lần thủ công ở T034. VC-14 đỏ nếu dòng thiếu `lockTarget`.

### 3.3 T042 phát lại request Server Action
- **Vấn đề:** dễ vỡ. Id action đổi theo bản build, và header `Next-Action` cùng định dạng payload là nội bộ của Next.js.
- **Đã sửa:**
  - Bỏ phát lại request thô.
  - E2E giả mạo bằng cách **sửa DOM rồi gửi bằng form thật** (`page.evaluate` đổi hidden input, `context.clearCookies()`), để chính Next.js mã hóa request.
  - Thêm test integration gọi thẳng hàm Server Action với `FormData` giả mạo (`vi.mock('next/headers')`, `vi.mock('next/cache')`), khung ở T035.
- **Điều kiện (GT-13):** id và `expectedVersion` đi bằng hidden input, không qua `action.bind`.
- **Phạm vi bằng chứng NFR-002:** ghi rõ ở T042.

### 3.4 T034 "bỏ khóa thì (c2) đỏ": chưa đủ, và có lỗi thiết kế tiềm ẩn ở (c2)
- **Phát hiện chính:** theo giao thức, bước 6 khóa hàng `barber FOR UPDATE` và bước 9 tăng `barber.schedule_version` **trước** khi ghi hàng con. Hai lời gọi `saveTemplateDay` cùng thợ vì vậy đã bị tuần tự hóa trên hàng `barber`. Nếu `skipVersionCheck` chỉ bỏ phép so sánh version, (c2) sẽ **xanh kể cả khi bỏ `withLocationLock`**. Khi đó T034 không chứng minh được khóa cơ sở, hoặc ghi nhầm là "đạt".
- **Đã sửa:**
  - T025 nêu điều kiện tiên quyết và thêm ca tự kiểm: khi bật `skipVersionCheck` thì không có khóa hàng `barber`. Ghi thành **QT-4** để chủ dự án quyết phạm vi móc.
  - T034 nêu chính xác cách "bỏ khóa": chỉ đổi `FOR UPDATE` trong `withLocationLock`, giữ giao dịch và móc.
  - T034 chạy cả `rp02-lock-required`, ghi số lần đỏ / 50, và có ca đối chứng "bỏ barrier" để thấy vai trò của barrier.
  - Quy định: nếu (c2) vẫn xanh khi đã bỏ khóa thì ghi là **phát hiện**, không phải đạt.
- **Bằng chứng mạnh nhất cho khóa giữa nhiều bảng** vẫn là VC-9: hai đơn vị version khác nhau, nên chỉ khóa cơ sở quyết định kết quả.

### 3.5 Cô lập DB (GT-8) với test đồng thời
Một DB cho mỗi file là ổn, nhưng cần thêm (T004 và quy ước chung):
- Test cho nhiều `CREATE DATABASE ... TEMPLATE` chạy cùng lúc. Nếu gặp lỗi "source database is being accessed by other users" thì tuần tự hóa bằng advisory lock. DB mẫu đặt `ALLOW_CONNECTIONS false`.
- Xóa DB bằng `DROP ... WITH (FORCE)` và dọn DB sót lại từ lần chạy bị ngắt.
- Tổng số kết nối của mọi worker phải nhỏ hơn `max_connections`.
- `lock_timeout` truyền theo lời gọi qua `ctx`, không sửa `process.env` giữa chừng.
- Móc là toàn cục trong tiến trình: lọc theo `callTag`, `afterEach` gọi `reset()`.
- `service_audit` chỉ thêm, nên test chỉ đếm số mục tăng thêm theo `service_id`.
- E2E dùng DB `e2e` riêng, tên dữ liệu có hậu tố riêng cho từng spec.

## 4. Bảng truy vết
- Thêm bảng "Tiêu chí chấp nhận → test" (cột loại test cho từng tiêu chí).
- Cập nhật "Yêu cầu → task" và "Task → yêu cầu" cho các test mới: T007 thêm NFR-006; T013 thêm RP-2; T023 thêm NFR-003; T030, T032 thêm FR-008/FR-009; T035, T042 thêm FR-016 (5) và QĐ-G2-1. Bỏ NFR-003 khỏi T042 vì đã kiểm ở T041.
- **T033 NFR-002:** đổi từ "đối chiếu theo tên test", vốn dễ vỡ và không chứng minh test thật sự chạy, sang bảng tham số hóa thật. Mỗi ID ràng buộc là một ca gọi thẳng; thiếu ID là đỏ.
- Không yêu cầu nào trỏ rỗng; không task nào trỏ rỗng. T001, T003, T034, T044 không có test code (cài gói, CI, bằng chứng thủ công, tài liệu). Điều này đúng với bản chất các task.

## 5. Độ lớn
Không task nào đổi độ lớn. T011 và T013 ở cận trên của M. Đã ghi đề xuất tách thành một task S kế tiếp nếu khi cài thấy vượt M, và phải báo trước khi tách (không tự thêm ID).

## 6. Cần chủ dự án quyết
- **QT-4 (quan trọng):** `skipVersionCheck` có được bỏ cả khóa hàng version (bước 6) và lệnh tăng version (bước 9) của đơn vị đó không? Không thì (c2) mất giá trị chứng minh mà ADR-0002 (c)/(d) yêu cầu.
- **QT-3:** chỉ khi thời gian chạy vượt ngân sách. Giữ test đồng thời trong `check.sh` (đề xuất), hay tách và thêm bước CI bắt buộc (phải gộp vào lần xin phép `ci.yml` ở T003)?
- **GT-12, GT-13, GT-14:** giả định mới, duyệt cùng G3. GT-12: D19 tính cả ca của thợ đang ngừng. GT-13: hidden input. GT-14: test đồng thời nằm trong `check.sh`.

## 7. Bất đồng với implementer
- **VC-4:** `onTxAttempt = 0` một mình là chưa đủ (mục 3.1).
- **T034/(c2):** bằng chứng thủ công một lần không thay được test liên tục. (c2) như đang viết có thể không chứng minh khóa cơ sở (mục 3.4).
- **T042:** không nên dựa vào phát lại request thô (mục 3.3).
- **T021:** bất biến "gán sau khi ngừng" như đang viết không phát hiện được lỗi (mục 3.2).
- **T033:** không nên đối chiếu NFR-002 theo tên test (mục 4).
- **Ngân sách T025:** 60 s mỗi test là quá rộng cho `check.sh` chạy ở mỗi lượt. Đề xuất 15 s nhờ barrier.
