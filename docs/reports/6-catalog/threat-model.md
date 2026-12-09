# Threat model: Barber Booking MVP (lập ở P2 của F1)
Ngày: 2026-11-28 · Người lập: agent `architect` · Trạng thái: chờ chủ dự án duyệt cùng G2
Phạm vi: toàn hệ thống MVP (F1-F4) theo thiết kế ở `docs/features/6-catalog/plan.md` và ADR-0001/0002, vì các quyết định ở F1 (stack, mô hình dữ liệu, kiểm quyền) ảnh hưởng tới bảo mật của F2-F4. Mỗi feature sau phải xem lại phần của mình ở P2 của feature đó.

## 1. Tài sản cần bảo vệ
| Tài sản | Ở đâu | Từ feature | Vì sao quan trọng |
| --- | --- | --- | --- |
| Dữ liệu khách: tên, SĐT, lịch sử lịch hẹn | `appointment` | F3, F4 | Dữ liệu cá nhân (Nghị định 13/2023/NĐ-CP); lưu 12 tháng (A9); chủ thương hiệu chịu trách nhiệm |
| Thông tin đăng nhập và session của nhân viên | `staff_user`, `session`, cookie | F2 | Chiếm được tài khoản chủ thương hiệu là kiểm soát toàn chuỗi |
| Tính toàn vẹn danh mục và lịch làm việc | Bảng F1 | F1 | Sai thì khách thấy khung giờ sai, đặt trùng, sai giá |
| Nhật ký dịch vụ/giá | `service_audit` | F1 | Bằng chứng ai đổi giá (D12) |
| Tính sẵn sàng của khung giờ trống | `appointment` + danh mục | F3 | Đặt ảo chiếm hết lịch thì mất khách thật |
| Secret: chuỗi kết nối DB, khóa ký session, deploy hook | Biến môi trường, GitHub Environments | Mọi feature | Lộ secret là lộ toàn bộ dữ liệu |
| Tên hiển thị của thợ | `barber` | F1 | Dữ liệu cá nhân nhân viên (R5 của spec), mức thấp |

## 2. Ranh giới tin cậy
1. **Internet → app:** khách ẩn danh (không tin cậy) và nhân viên (tin cậy sau khi xác thực, nhưng vẫn chỉ trong quyền của vai trò và cơ sở).
2. **App → DB:** qua TLS, role `app_runtime` quyền tối thiểu. DB tin app ở mức DML, nhưng vẫn tự giữ ràng buộc (ADR-0002).
3. **CI/CD → hosting:** GitHub Actions có secret của Environment; chỉ chủ dự án duyệt triển khai production (`docs/process/ENVIRONMENTS.md`).
4. **Nhà cung cấp (Render, Neon):** bên xử lý dữ liệu. Tin ở mức hợp đồng; dữ liệu ở vùng Singapore (Câu hỏi mở Q1 của plan).
5. **Agent AI và chuỗi cung ứng npm:** không tin cậy mặc định (POLICIES P3, P6).

## 3. Luồng dữ liệu
```text
[Khách - trình duyệt] --HTTPS--> [Next.js: trang công khai + action đặt lịch (F3)]
                                     |  publicCatalog() (F1, allowlist)  |  createBooking() (F3)
[Nhân viên - trình duyệt] --HTTPS + cookie session--> [Next.js: /admin + Server Actions]
                                     |  getActor() (F2) -> authorize() (F1) -> lớp dịch vụ
                                     v
                          [PostgreSQL (Neon, TLS), role app_runtime]
                            bảng danh mục (F1) | staff_user, session (F2) | appointment (F3/F4)
                                     |
                          [Log có cấu trúc của Render]  (không chứa body request, SĐT, mật khẩu)
Điểm ra: trang HTML/JSON cho khách (chỉ dữ liệu công khai); trang quản trị (theo quyền); bản sao lưu DB của Neon.
```

## 4. Phân tích STRIDE và bảng mối đe dọa
Mức độ = khả năng × tác động (Thấp/TB/Cao). "Feature" là nơi chịu trách nhiệm cài đặt kiểm soát.

### 4.1 Đăng nhập nhân viên (F2)
| ID | STRIDE | Mối đe dọa | Khả năng | Tác động | Mức | Kiểm soát đề xuất | Tồn dư | Feature |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| TM-01 | S | Dò mật khẩu / credential stuffing vào tài khoản nhân viên | TB | Cao | **Cao** | Băm argon2id; mật khẩu tối thiểu 12 ký tự; giới hạn số lần thử theo tài khoản và IP (ví dụ 5 lần/15 phút rồi chờ tăng dần); thông báo lỗi chung "sai tên đăng nhập hoặc mật khẩu"; ghi log sự kiện đăng nhập thất bại (không ghi mật khẩu) | Mật khẩu yếu bị lộ ở nơi khác. Cân nhắc 2FA (TOTP) cho chủ thương hiệu sau MVP | F2 |
| TM-02 | S/I | Chiếm session (XSS, mạng, máy dùng chung ở tiệm) | TB | Cao | **Cao** | Session lưu ở DB, id ngẫu nhiên ≥128 bit; cookie `HttpOnly; Secure; SameSite=Lax`; cấp session mới khi đăng nhập; hết hạn khi rảnh (ví dụ 8 giờ) và hạn tuyệt đối (ví dụ 7 ngày); đăng xuất và đổi mật khẩu thì thu hồi mọi session; HTTPS + HSTS; CSP | Máy dùng chung không đăng xuất. Hướng dẫn nhân viên đăng xuất | F2 |
| TM-19 | E | Quản lý tự tạo/nâng quyền tài khoản, hoặc đổi cơ sở phụ trách của mình | Thấp | Cao | TB | Chỉ chủ thương hiệu quản lý tài khoản; vai trò và `location_id` chỉ đổi qua hàm có kiểm quyền owner; `CHECK` vai trò ↔ `location_id` ở DB | - | F2 |
| TM-22 | S | Lạm dụng luồng khôi phục mật khẩu | Thấp | Cao | TB | MVP không có luồng tự khôi phục qua email/SMS. Chủ thương hiệu đặt lại mật khẩu cho quản lý. Tài khoản chủ thương hiệu khôi phục bằng quy trình vận hành có ghi lại (runbook) | Phụ thuộc quy trình thủ công | F2 |
| TM-09 | T | CSRF lên thao tác quản trị | Thấp | TB | Thấp | `SameSite=Lax`; Server Actions của Next.js kiểm `Origin` khớp `Host`; route handler ghi (nếu có) tự kiểm `Origin` | - | F2 (cookie), F1 (không mở route ghi không kiểm) |

### 4.2 Kiểm quyền theo cơ sở ở máy chủ (F1 định nghĩa, áp cho F1-F4)
| ID | STRIDE | Mối đe dọa | Khả năng | Tác động | Mức | Kiểm soát đề xuất | Tồn dư | Feature |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| TM-03 | E | **IDOR ngang:** quản lý B1 sửa id (thợ, cơ sở, ca, ngày nghỉ, lịch hẹn) trong yêu cầu để thao tác/đọc dữ liệu B2 | **Cao** | TB-Cao | **Cao** | Mọi hàm lớp dịch vụ nhận `actor`; `location_id` đích **luôn lấy từ DB theo id thực thể**, không nhận từ client; `authorize(actor, action, locationId)` tập trung, mặc định từ chối; truy vấn đọc của quản lý luôn lọc `WHERE location_id = actor.locationId`; id dạng uuid (chỉ là phòng thủ chiều sâu); test tham số hóa mọi hàm ghi/đọc × quản lý cơ sở khác (FR-016 (1), NFR-002); danh mục hàm ghi tự liệt kê (VC-14) dùng chung cho bảng quyền. Thứ tự 404 trước 403 (QĐ-G2-2 trong plan) | (1) Hàm mới quên `authorize`; giảm bằng review, test bảng, VC-14. (2) Thấp: người đã có một UUID biết nó tồn tại ở cơ sở khác (nhận 403 thay vì 404). UUID v4 ngẫu nhiên không dò được; UUID của thực thể đang hoạt động vốn công khai qua `publicCatalog`; 403 không lộ nội dung. Đã cân nhắc "404 cho cả hai", không chọn. (3) Server Action đưa id từ client thẳng vào hàm nội bộ (`loadScheduleData`, `eligibleBarbers`, ...) sẽ bỏ qua `authorize`. Chặn bằng luật lint B-49 (`src/app` không import đường dẫn sâu `server/catalog/*`, tên nội bộ của `internal.ts`, `server/db`, `server/test-hooks`; không xuất lại). Luật không bắt `import()` động, `require`, và file trung gian ngoài `src/app` xuất lại tên nội bộ; giảm bằng review (sửa sau G2, TĐ-5, APPROVED G2 amend F1 2026-12-09) | F1 (danh mục), F3/F4 (lịch hẹn) |
| TM-04 | E | **Nâng quyền dọc:** quản lý gọi thao tác chỉ dành cho chủ thương hiệu (đổi giá, xóa cơ sở, xem nhật ký) | TB | TB | TB | Ma trận quyền D1 cài đặt dạng bảng trong `authorize`; test mọi ô của ma trận (FR-016 (2), FR-003 (3)) | - | F1 |
| TM-05 | E | Bỏ qua kiểm quyền do lỗi framework (ví dụ CVE-2025-29927, bỏ qua middleware của Next.js) | TB | Cao | TB | Không đặt kiểm quyền ở middleware; middleware chỉ chuyển hướng giao diện. Kiểm ở lớp dịch vụ. Ghim phiên bản và cập nhật bản vá qua Dependabot/`dependency-update` | Lỗ hổng 0-day | F1, F2 |
| TM-06 | E/T | Cờ chỉ dành cho dev/test lọt lên production: (a) bản giả `getActor()` (`AUTH_DEV_STUB`), ai cũng là chủ thương hiệu; (b) móc chỉ có trong test (`TEST_HOOKS`): `skipVersionCheck` làm mất tác dụng kiểm phiên bản, móc chèn độ trễ làm chậm hệ thống | Thấp | Cao | TB | Bản giả chỉ bật khi `NODE_ENV` đúng chính xác `development` hoặc `test` (allowlist) và `AUTH_DEV_STUB=1`. Móc chỉ chạy khi `NODE_ENV === 'test'` và `TEST_HOOKS=1`, gom trong một module `src/server/test-hooks/`, ngoài điều kiện đó `testHooks.run` là no-op. **Chặn theo chế độ build:** `next build` thay `process.env.NODE_ENV` bằng hằng `'production'`, nên `isProductionBuild()` là hằng build; trong bản build production bản giả và móc không bao giờ bật, chuỗi kết nối DB local mặc định không bao giờ dùng, bất kể `NODE_ENV` lúc chạy (`next start` giữ `NODE_ENV` có sẵn). `assertSafeRuntimeConfig` chạy trong `register()` (chỉ bỏ qua khi `NEXT_RUNTIME === 'edge'`): `AUTH_DEV_STUB` hoặc `TEST_HOOKS` có khai báo (kể cả rỗng) mà `NODE_ENV` ngoài allowlist, hoặc trong bản build production, thì app thoát với mã khác 0 và không trả lời request nào. Cấm `experimental.allowDevelopmentBuild` (test ở T035a). Test TH-1 (unit + smoke test bản build production). F1 không triển khai công khai trước F2 (NFR-008); F2 xóa bản giả khỏi đường production (sửa sau G2, xem "Thay đổi sau G2" TĐ-1, TĐ-2) | (1) `next dev` (hoặc chạy ngoài bản `next build`) trên server thật với `NODE_ENV=development` và `AUTH_DEV_STUB=1` vẫn bật bản giả: code không chặn được, chỉ có cảnh báo vận hành ở `docs/process/OPERATIONS.md`. (2) Next mở cổng khoảng 150 ms trước `register()` nhưng giữ request tới khi xong (đã chấp nhận). (3) Bật `experimental.allowDevelopmentBuild` phá cơ chế chặn theo build; giảm bằng test T035a và review (sửa sau G2, TĐ-2). (4) Server Action `devLoginAction` gọi được trực tiếp bằng action id, không cần render trang, trên mọi `next dev` có cờ `AUTH_DEV_STUB=1`. Action tự kiểm `devStubEnabled()` trước mọi việc, nên bản build production vẫn từ chối; phần còn lại giống (1), chỉ có cảnh báo vận hành (sửa sau G2, TĐ-5, APPROVED G2 amend F1 2026-12-09) | F1 (chặn), F2 (thay thế bản giả) |

### 4.3 Toàn vẹn danh mục và nhật ký (F1)
| ID | STRIDE | Mối đe dọa | Khả năng | Tác động | Mức | Kiểm soát đề xuất | Tồn dư | Feature |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| TM-07 | T | Ghi đồng thời làm hỏng ràng buộc (ca chồng lấn, ca ngoài giờ, đặt trùng lịch) | TB | Cao | **Cao** | ADR-0002: `UNIQUE`/`CHECK`/`EXCLUDE`/FK + khóa hàng cơ sở; test đồng thời 50 lần + truy vấn kiểm bất biến | Đường ghi quên khóa (RP-2) | F1, F3 |
| TM-30 | T | Mất cập nhật: hai nhân viên sửa cùng dữ liệu, người sau vô tình xóa thay đổi của người trước (ví dụ ca vừa thêm) | TB | TB | TB | ADR-0002 Q5: kiểm phiên bản, 409 `VERSION_CONFLICT`, không ghi gì; test VC-1..VC-14 (VC-14 phát hiện hàm ghi chưa nằm trong bảng kiểm version). Đây là kiểm soát toàn vẹn chống lỗi vô ý, **không phải kiểm soát bảo mật**: người có quyền có thể gửi version mới nhất để ghi đè có chủ đích. Quyền vẫn do `authorize` quyết định và kiểm trước version (người không có quyền nhận 403, không dò được version) | Hàm ghi mới quên tăng version (RP-10) | F1 (danh mục), F4 (`appointment.version`) |
| TM-08 | T/I | SQL injection; XSS lưu trữ qua tên, mô tả, lý do nghỉ, tên khách | TB | Cao | TB | Truy vấn tham số hóa (Drizzle); không nối chuỗi SQL; React escape mặc định, cấm `dangerouslySetInnerHTML` (luật lint); CSP `script-src 'self'`; validate độ dài/định dạng bằng zod (GA-2) | CSP của F1 còn `'unsafe-inline'` cho script (`script-src 'self' 'unsafe-inline'`, T035a), nên chống XSS dựa vào React escape và cấm `dangerouslySetInnerHTML` ở trên. Điều kiện trước F3: dùng nonce qua proxy/middleware thay `'unsafe-inline'`; proxy chỉ sinh nonce và đặt header, không kiểm quyền (TM-05). Xem `tasks.md` mục "Điều kiện trước khi mở đường gọi công khai (F3)" (sửa sau G2, TĐ-5, APPROVED G2 amend F1 2026-12-09) | F1 (khung chung), F3 (tên khách) |
| TM-10 | R | Nhân viên chối việc đã đổi giá/dịch vụ; sửa nhật ký để che | TB | TB | TB | `service_audit` chỉ thêm: role runtime chỉ có `INSERT, SELECT`, trigger chặn `UPDATE/DELETE/TRUNCATE`; người thao tác lấy từ session, không từ client; ghi trong cùng giao dịch với thay đổi | Thay đổi danh mục khác (ca, ngày nghỉ) không có nhật ký (D12 cho phép). Role `app_migrator` vẫn sửa được; chỉ chủ dự án giữ | F1 |
| TM-24 | E/T | App bị chiếm thì có toàn quyền DB (DROP, sửa nhật ký) | Thấp | Cao | TB | Tách role `app_migrator` (DDL, chỉ dùng khi migrate) và `app_runtime` (DML tối thiểu); chuỗi kết nối migrator không có trong môi trường chạy app | - | F1 (thiết lập), F3 (quyền trên `appointment`) |

### 4.4 Lộ thông tin
| ID | STRIDE | Mối đe dọa | Khả năng | Tác động | Mức | Kiểm soát đề xuất | Tồn dư | Feature |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| TM-11 | I | Trang/dữ liệu công khai lộ dữ liệu nội bộ: lý do nghỉ, trạng thái ngừng, nhật ký, id nội bộ không cần thiết | TB | Thấp-TB | TB | `publicCatalog()` chọn cột theo allowlist, trả DTO riêng (không trả nguyên hàng DB); test FR-016 (5) quét toàn bộ phản hồi công khai | - | F1 |
| TM-12 | I | **Lộ dữ liệu khách (tên, SĐT)** qua trang quản trị sai quyền, log, sao lưu, URL, lỗi hiển thị | TB | **Cao** | **Cao** | Chỉ nhân viên của đúng cơ sở xem lịch hẹn cơ sở đó (TM-03 áp cho `appointment`); SĐT không đưa vào URL, log, thông báo lỗi, phân tích; TLS mọi chặng; mã hóa lúc lưu của nhà cung cấp; role tối thiểu; màn hình chặn F3-2 chỉ hiện tên, không hiện SĐT (F3-7) | Nhân viên có quyền vẫn chép được dữ liệu. Cần quy định nội bộ | F3, F4 |
| TM-13 | I | Dò SĐT: endpoint công khai cho biết SĐT đã có lịch; đoán id trang xác nhận để xem lịch người khác | TB | TB | TB | Không có tra cứu theo SĐT ở phía khách; trang xác nhận dùng `public_token` ngẫu nhiên ≥128 bit, không dùng id; thông báo lỗi giới hạn đặt không tiết lộ chi tiết lịch đã có | - | F3 |
| TM-14 | I | Log chứa SĐT, mật khẩu, cookie, chuỗi kết nối | TB | Cao | TB | Logger có cấu trúc với danh sách che (redact): `password`, `cookie`, `authorization`, `phone`, `customer_*`; không log body request; không log câu SQL kèm tham số ở production (`docs/process/OPERATIONS.md` mục 1). Logger bỏ `message` và `detail` của lỗi Postgres (và `message` của `DrizzleQueryError`), vì chúng có thể chứa giá trị input; chỉ giữ SQLSTATE, tên ràng buộc, tên bảng; không ghi `cause` (T035a, R2-G4) (sửa sau G2, TĐ-5, APPROVED G2 amend F1 2026-12-09) | - | F1 (logger chung), F2, F3 |
| TM-15 | I | Secret lộ trong repo, log CI, máy agent | Thấp | Cao | TB | Biến môi trường; `.env` bị git bỏ qua và hook chặn ghi; secret production chỉ ở GitHub Environment/Render; gitleaks trong CI (đã có `security.yml`); xoay secret khi nghi lộ (POLICIES P2) | - | Mọi feature, P6 |
| TM-20 | I | Chuyển dữ liệu cá nhân ra nước ngoài (hosting Singapore) chưa đủ thủ tục pháp lý | **Cao** (nếu giữ Singapore mà không làm thủ tục) | TB-Cao (pháp lý) | **Cao** | Câu hỏi mở Q1 trong plan: chủ dự án hỏi tư vấn pháp lý trước G2 của F3; nếu cần thì lập hồ sơ đánh giá tác động chuyển dữ liệu ra nước ngoài, hoặc chuyển hosting về Việt Nam (ADR-0001 có biến thể) | Theo kết luận pháp lý | Chủ dự án; trước F3 |

### 4.5 Dữ liệu khách theo Nghị định 13/2023/NĐ-CP (F3/F4)
Lưu ý: đây là danh sách kiểm soát kỹ thuật, không phải tư vấn pháp lý. Luật Bảo vệ dữ liệu cá nhân 2025 (hiệu lực 01/01/2026) có thể thay đổi nghĩa vụ; chủ thương hiệu cần xác nhận với tư vấn pháp lý.

| ID | Nghĩa vụ / mối đe dọa | Kiểm soát đề xuất | Feature |
| --- | --- | --- | --- |
| TM-25 | Thiếu thông báo mục đích và sự đồng ý của khách khi thu tên, SĐT | Form đặt lịch có thông báo xử lý dữ liệu (mục đích: liên hệ về lịch hẹn; thời gian lưu 12 tháng; bên xử lý; quyền của khách; cách liên hệ) và ô đồng ý **không tích sẵn**, bắt buộc tích; lưu thời điểm đồng ý và phiên bản thông báo trong `appointment` | F3 |
| TM-26 | Lưu quá 12 tháng (A9) | Job định kỳ (hằng ngày) ẩn danh lịch hẹn có `end_at < now() - 12 tháng`: đặt `customer_name`, `customer_phone` = NULL, ghi `anonymized_at`. Giữ dòng để D8 vẫn đúng (GA-9). Bản sao lưu xoay vòng tối đa 30 ngày, nên dữ liệu khách biến mất hẳn trong khoảng 12 tháng + 30 ngày | F3 (job), P6/vận hành (sao lưu) |
| TM-27 | Khách yêu cầu xem/sửa/xóa dữ liệu, rút đồng ý | Quy trình thủ công qua SĐT cơ sở; F4 có thao tác ẩn danh lịch hẹn của một SĐT (chỉ chủ thương hiệu); ghi lại yêu cầu đã xử lý | F4 + quy trình của chủ thương hiệu |
| TM-28 | Sự cố lộ dữ liệu không được thông báo đúng hạn | Đưa vào `docs/process/INCIDENT.md`: thông báo cơ quan chức năng trong 72 giờ theo NĐ 13 (Điều 23), cần chủ dự án cho phép sửa `docs/process/`; runbook "lộ dữ liệu khách" | P6/vận hành |
| TM-29 | Thiếu hồ sơ đánh giá tác động xử lý dữ liệu | Việc của chủ thương hiệu (pháp lý); kiến trúc cung cấp mô tả luồng dữ liệu (mục 3) làm đầu vào | Chủ dự án |
| TM-18 | Người khác nhập SĐT của nạn nhân để đặt lịch (xử lý dữ liệu của người không đồng ý; quấy rối) | Giới hạn theo SĐT (TM-16); F4 cho quản lý hủy và ẩn danh lịch giả; không gửi tin nhắn tự động (MVP không có thông báo) nên nạn nhân ít bị làm phiền | F3, F4 |

### 4.6 Đặt lịch ảo / spam (không OTP) và từ chối dịch vụ
| ID | STRIDE | Mối đe dọa | Khả năng | Tác động | Mức | Kiểm soát đề xuất | Tồn dư | Feature |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| TM-16 | D | **Đặt lịch ảo** chiếm hết khung giờ (không OTP, không tài khoản), do đối thủ, bot hoặc người đùa | **Cao** | **Cao** | **Cao** | (1) Giới hạn số lịch tương lai chưa hủy theo SĐT, ví dụ tối đa 2 toàn chuỗi; (2) giới hạn tốc độ theo IP, ví dụ 5 lượt đặt/giờ/IP và 20/ngày/IP, lưu bộ đếm ở Postgres (không thêm dịch vụ); (3) trường honeypot ẩn + thời gian điền form tối thiểu; (4) validate SĐT Việt Nam (GA-1); (5) F4: quản lý hủy hàng loạt lịch của một SĐT, chặn SĐT (danh sách chặn); (6) cảnh báo khi số lượt đặt/giờ của một cơ sở vượt ngưỡng (ví dụ gấp 3 trung bình); (7) phương án nâng cấp khi bị tấn công thật: CAPTCHA miễn phí (Cloudflare Turnstile), là dependency/dịch vụ mới nên cần duyệt | Kẻ tấn công có nhiều SĐT và IP vẫn đặt được. Chấp nhận ở MVP vì quy mô nhỏ và quản lý theo dõi lịch hằng ngày; xem lại nếu xảy ra | F3 (1-4, 6), F4 (5) |
| TM-17 | D | Làm quá tải app/DB hoặc vượt quota (gọi tính khả dụng 30 ngày liên tục) | TB | TB | TB | Giới hạn tốc độ endpoint công khai; `statement_timeout`; truy vấn khả dụng có giới hạn dải ngày (≤ 31 ngày); gói Render cố định nên không có hóa đơn tự tăng; đặt cảnh báo ngân sách ở Neon (COST.md) | DDoS lớn. Có thể đặt sau Cloudflare (gói miễn phí) nếu cần | F3, vận hành |
| TM-31 | D | **Làm phình dữ liệu từ nội bộ:** quản lý (cố ý, hoặc script/thao tác lỗi) ghi ngoại lệ ca, ngày nghỉ cơ sở/thợ ở ngày rất xa trong tương lai, tới hàng triệu dòng. Câu quét D19 của `setOpeningHours` (mọi ngoại lệ `work_date ≥ hôm nay` của cơ sở) chạm `statement_timeout`, cơ sở không đổi được giờ mở cửa; DB chậm hoặc vượt quota Neon (sửa sau G2, TĐ-3) | Thấp | TB | Thấp-TB (trước TĐ-3) | Cận trên 365 ngày: ngày ngoại lệ và ngày cuối khoảng nghỉ (thêm, sửa) phải ≤ hôm nay + 365, "hôm nay" giờ VN lấy từ DB, kiểm ở tầng ứng dụng trong giao dịch bằng một hằng số và một helper dùng chung; vượt thì 409 `RULE_VIOLATION`. Cộng với kiểm soát sẵn có: chỉ nhân viên đã xác thực của đúng cơ sở mới ghi được (TM-03); `EXCLUDE` chặn ca và khoảng nghỉ chồng nhau; `statement_timeout` (sửa sau G2, TĐ-3) | **Thấp.** Mỗi thợ có tối đa khoảng 366 ngày (hôm nay đến hôm nay + 365) × 47 ca (ca ngắn nhất 30 phút trong 00:00-23:30, không chồng nhau) ≈ 17.200 dòng ngoại lệ tương lai; câu quét D19 của một cơ sở tối đa ≈ 17.200 × số thợ dòng. Ngày nghỉ: khoảng không chồng nhau, dài ít nhất 1 ngày, nên tối đa ≈ 366 khoảng tương lai mỗi thợ và mỗi cơ sở. Dòng đã qua vẫn tích lũy theo thời gian (tối đa 47 ca/thợ/ngày), không nằm trong câu quét D19. Xóa không bị cận chặn (không làm tăng dữ liệu) (sửa sau G2, TĐ-3) | F1 |
| TM-21 | T | Gói npm độc hại / bị chiếm (chuỗi cung ứng) | Thấp | Cao | TB | Tối thiểu dependency (ADR-0001); ghim phiên bản + lockfile; `npm ci`; Dependabot; dependency-review trong CI; mỗi gói mới cần chủ dự án duyệt (P3) | - | Mọi feature |

## 5. Biện pháp cần thành yêu cầu (NFR)
Biện pháp cần code được đề xuất thành yêu cầu. Plan không sửa spec: phần F1 đã nằm trong các yêu cầu sẵn có, phần còn lại chuyển vào spec F2/F3 khi viết.

| Biện pháp | Đã có trong spec F1? | Đề xuất |
| --- | --- | --- |
| TM-03, TM-04 kiểm quyền ở máy chủ | Có: FR-016, NFR-002 | Không cần thêm |
| TM-11 allowlist công khai | Có: FR-016 (5) | Không cần thêm |
| TM-10 nhật ký không sửa được | Có: FR-003 (4) | Không cần thêm |
| TM-06 chặn bản giả đăng nhập | Một phần: NFR-008 | Thực hiện trong plan, test ở bảng kiểm thử (NFR-008). Không cần sửa spec |
| TM-07 đồng thời | Có: NFR-007 | Không cần thêm |
| TM-30 mất cập nhật | Không có ID riêng (NFR-007 chỉ nói về ràng buộc) | Quyết định QĐ-G2-1 trong plan. Chủ dự án chọn chấp nhận ở G2, hoặc thêm NFR vào spec F1 (phải qua lại G1) |
| TM-08, TM-14, TM-24 (escape/CSP, log che dữ liệu, tách role DB) | Không, là kỹ thuật chung | Đưa vào DoD/review bảo mật; nếu chủ dự án muốn đo kiểm được thì thêm NFR ở spec F2 (áp toàn dự án) |
| TM-01, TM-02, TM-09, TM-19, TM-22 | Không (thuộc F2) | NFR đề xuất cho spec F2: SEC-F2-1 giới hạn số lần đăng nhập; SEC-F2-2 thuộc tính cookie/hết hạn session; SEC-F2-3 argon2id + độ dài mật khẩu; SEC-F2-4 chỉ owner quản lý tài khoản |
| TM-12, TM-13, TM-16, TM-18, TM-25, TM-26 | Không (thuộc F3) | NFR đề xuất cho spec F3: SEC-F3-1 giới hạn lịch tương lai theo SĐT; SEC-F3-2 giới hạn tốc độ theo IP; SEC-F3-3 honeypot/thời gian điền; SEC-F3-4 token ngẫu nhiên cho trang xác nhận; SEC-F3-5 thông báo + đồng ý không tích sẵn; SEC-F3-6 ẩn danh sau 12 tháng; SEC-F3-7 SĐT không có trong log/URL |
| TM-27 | Không (thuộc F4) | Spec F4: thao tác ẩn danh theo SĐT; hủy hàng loạt; danh sách chặn SĐT |

## 6. Rủi ro tồn dư (cần đưa vào `docs/process/RISK-REGISTER.md`)
Agent không được sửa `docs/process/`. Điều phối/chủ dự án quyết định ghi vào sổ rủi ro.

| Đề xuất ID | Rủi ro tồn dư | Khả năng | Tác động | Biện pháp hiện có | Đề xuất trạng thái |
| --- | --- | --- | --- | --- | --- |
| R-001 | Đặt lịch ảo bằng nhiều SĐT/IP vẫn có thể xảy ra (không OTP) | TB | TB | TM-16 (1)-(6); nâng cấp CAPTCHA khi cần | Chấp nhận ở MVP, theo dõi |
| R-002 | Hosting ở nước ngoài chưa rõ nghĩa vụ pháp lý với dữ liệu khách | TB | Cao | Q1; stack đổi được vùng hosting | Mở, chặn trước khi F3 lên production |
| R-003 | Lộ tài khoản chủ thương hiệu do mật khẩu yếu/bị lộ (chưa có 2FA) | Thấp | Cao | TM-01, TM-02 | Chấp nhận ở MVP; xem 2FA sau MVP |
| R-004 | Một đường ghi mới quên giao thức khóa/kiểm quyền | TB | TB | Helper bắt buộc, test bảng, review | Mở, kiểm ở mỗi G4 |
| R-005 | Nhân viên có quyền chép dữ liệu khách ra ngoài | Thấp | TB | Quyền theo cơ sở; không xuất file trong MVP | Chấp nhận; quy định nội bộ của chủ thương hiệu |

## 7. Kết luận cho G2 của F1
- F1 có xác thực (qua F2) và mạng, chưa có dữ liệu khách. Các mối đe dọa F1 phải xử lý: TM-03, TM-04, TM-05, TM-06, TM-07, TM-08, TM-10, TM-11, TM-14, TM-24, TM-30, TM-31 (sửa sau G2, TĐ-3). Tất cả đã có kiểm soát trong plan và test tương ứng.
- Các mối đe dọa của F2, F3, F4 đã có kiểm soát đề xuất và feature chịu trách nhiệm. Spec của từng feature phải đưa các NFR đề xuất ở mục 5 vào.
- Việc chặn trước khi F3 lên production: Q1/R-002 (pháp lý hosting), TM-25 (đồng ý), TM-26 (ẩn danh 12 tháng), TM-16 (chống đặt ảo).

## Thay đổi sau G2
Văn bản đã duyệt cùng G2 được sửa trực tiếp, có nhãn "(sửa sau G2, TĐ-n)": TĐ-1, TĐ-2 sửa câu chữ ở TM-06; TĐ-3 thêm mối đe dọa mới TM-31 và mục 7; TĐ-5 thêm tồn dư ở TM-03, TM-06, TM-08 và kiểm soát logger ở TM-14 (số TĐ dùng chung với plan; TĐ-4 của plan không chạm threat model). Không đổi mức độ, ID hay trạng thái duyệt của mối đe dọa nào đã có.

| ID | Ngày | Nội dung | Lý do | Nguồn | Mục bị ảnh hưởng |
| --- | --- | --- | --- | --- | --- |
| TĐ-1 | 2026-11-29 | **Allowlist `NODE_ENV`.** Bản giả `getActor()` chỉ bật khi `NODE_ENV` đúng chính xác `development` hoặc `test` và `AUTH_DEV_STUB=1` (móc test vẫn chỉ `NODE_ENV === 'test'` và `TEST_HOOKS=1`). `assertSafeRuntimeConfig` ném lỗi khi `NODE_ENV` ngoài allowlist mà có **khai báo** cờ (kể cả rỗng). Thay cho `NODE_ENV !== 'production'` / "production mà có cờ thì thoát" | Điều kiện phủ định coi mọi giá trị lạ hoặc thiếu (gõ sai, viết hoa, không đặt) là "không phải production" và bật bản giả; allowlist mặc định từ chối | Review G8 đợt 1; quyết định chủ dự án | TM-06 (kiểm soát); plan: "Giao diện với F2", "Cờ chỉ dành cho dev/test...", TH-1, RP-7, RP-11 |
| TĐ-2 | 2026-11-29 | **Chặn theo chế độ build.** `isProductionBuild()` là hằng build (`next build` thay `process.env.NODE_ENV` bằng `'production'`). Trong bản build production: có khai báo cờ dev/test thì `register()` (chỉ bỏ qua khi `NEXT_RUNTIME === 'edge'`) thoát mã khác 0 bất kể `NODE_ENV` lúc chạy; bản giả và móc không bao giờ bật; chuỗi kết nối DB local mặc định không bao giờ dùng. Giới hạn: Vitest, `next dev`, node thường không thay biểu thức; `experimental.allowDevelopmentBuild` phá cơ chế (cấm, test T035); cổng mở khoảng 150 ms trước `register()` nhưng request bị giữ (đã chấp nhận) | Tiền đề "`next start` luôn production" sai: Next 16 giữ `NODE_ENV` có sẵn, nên bản build production chạy với `NODE_ENV=development`/`test` qua được allowlist; tương tự chuỗi kết nối DB local mặc định (R3-1) | Review G8 đợt 2 (R2-1), đợt 3 (R3-1); quyết định chủ dự án | TM-06 (kiểm soát, tồn dư: `next dev` trên server thật với `AUTH_DEV_STUB=1` vẫn bật bản giả, cảnh báo ở `docs/process/OPERATIONS.md`); plan RP-7, RP-11 |
| TĐ-3 | 2026-12-01 | **Cận trên 365 ngày cho ngày tương lai.** Ngày ngoại lệ ca (T026) và ngày cuối khoảng nghỉ cơ sở/thợ (thêm, sửa; T027, T028) phải ≤ hôm nay + 365 (giờ VN, lấy từ DB); vượt thì 409 `RULE_VIOLATION`. Một hằng số, một helper; kiểm ở tầng ứng dụng trong giao dịch, sau kiểm ngày đã qua, trước "không đổi gì". Không áp cho xóa. Thêm TM-31: mức trước kiểm soát Thấp-TB (khả năng Thấp, tác động TB), tồn dư Thấp | Không có cận trên thì người nội bộ ghi được hàng triệu dòng ở ngày rất xa, câu quét D19 của `setOpeningHours` chạm `statement_timeout` | B-27 (`docs/reports/6-catalog/backlog.md`); review T026 của security-reviewer; quyết định chủ dự án; "APPROVED G1 amend F1 2026-11-30" trên issue #6 | TM-31 (mới); mục 7; plan: luồng 2, luồng 4, bảng mã lỗi, Bảo mật, kiểm thử FR-009/FR-011, RP-9 |
| TĐ-5 | 2026-12-09 | **Sửa sau G2 (APPROVED G2 amend F1 2026-12-09), theo thiết kế T035.** (a) TM-03 tồn dư (3): giới hạn của luật lint B-49 (không bắt `import()` động, `require`, file trung gian ngoài `src/app` xuất lại). (b) TM-06 tồn dư (4): `devLoginAction` gọi được bằng id trên mọi `next dev` có cờ `AUTH_DEV_STUB=1`. (c) TM-14 kiểm soát: logger bỏ `message`/`detail` của lỗi Postgres. (d) TM-08 tồn dư mới: CSP còn `'unsafe-inline'` cho script; điều kiện trước F3 là dùng nonce (đụng TM-05). | Thiết kế T035 (`docs/reports/6-catalog/P4-T035-design.md` mục (c), (d), (f)) chọn luật lint thay test quét, Server Action đăng nhập giả, và CSP có `'unsafe-inline'`; các điểm này cần ghi vào văn bản đã duyệt | Thiết kế T035; quyết định chủ dự án 2026-12-09 (Q4); "APPROVED G2 amend F1 2026-12-09" trên issue #6 | TM-03, TM-06, TM-08 (tồn dư); TM-14 (kiểm soát); `tasks.md` T035a, T035b, mục "Điều kiện trước khi mở đường gọi công khai (F3)" |
