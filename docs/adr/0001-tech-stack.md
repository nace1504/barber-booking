# ADR-0001: Chọn stack cho toàn dự án: TypeScript full-stack (Next.js) + PostgreSQL được quản lý
Trạng thái: Đã duyệt (G2, 2026-11-28) · Ngày: 2026-11-28

Liên quan: ADR-0002 (cơ chế nhất quán khi ghi đồng thời, dựa trên tính năng của PostgreSQL chọn ở đây). Spec F1: `docs/features/6-catalog/spec.md` (A8, D10, D13, D17, NFR-005, NFR-007).

## Bối cảnh
Website đặt lịch cho một thương hiệu 3 cơ sở, 3-4 thợ/cơ sở, khoảng 30 lượt đặt/ngày/cơ sở (A1). Ràng buộc từ chủ dự án và spec:
- Web responsive, khách không đăng nhập; nhân viên (chủ thương hiệu, quản lý cơ sở) đăng nhập (F2).
- Dữ liệu quan hệ có nhiều ràng buộc: tên không trùng, ca không chồng lấn, ca nằm trong giờ mở cửa, không đặt trùng lịch (F3). Phải giữ đúng khi ghi đồng thời (NFR-007, F3-6).
- Chi phí vận hành thấp, một người bảo trì; p95 dưới 1 giây (NFR-005); người dùng ở Việt Nam (UTC+7).
- Có dữ liệu cá nhân của khách từ F3 (tên, SĐT; lưu 12 tháng; Nghị định 13/2023/NĐ-CP).
- Template dự án đã khởi tạo theo Node: `scripts/check.sh` gọi `npm run lint` và `npm test`; CI và hook Stop dựa vào file này.

Quy mô dữ liệu rất nhỏ: khoảng 33.000 lịch hẹn/năm, dưới 50 MB kể cả chỉ mục. Không cần tối ưu cho tải lớn. Nên ưu tiên: ràng buộc dữ liệu mạnh, ít thành phần phải vận hành, chi phí cố định thấp, dễ chuyển nhà cung cấp.

Lưu ý về giá: giá và giới hạn free tier dưới đây là ước tính theo thông tin công khai đến giữa năm 2026 (1 USD ≈ 26.000 đ). Nhà cung cấp hay đổi giá, nên phải kiểm lại trên trang giá trước khi đăng ký (việc của P6, `release-engineer` và chủ dự án).

## Các phương án

### A. TypeScript full-stack (Next.js, Node runtime) + PostgreSQL được quản lý (khuyến nghị)
- **Thành phần:** Next.js (App Router, chỉ chạy Node runtime, không dùng Edge) cho cả giao diện và máy chủ. Lớp dịch vụ (service layer) TypeScript chứa toàn bộ quy tắc và kiểm quyền. Drizzle ORM với migration SQL viết tay được (để khai báo `EXCLUDE`, trigger, phân quyền role). PostgreSQL 17 trở lên.
- **Hosting đề xuất:** app chạy trên Render (gói Starter, vùng Singapore, luôn bật). Database dùng Neon (vùng Singapore). App và DB cùng vùng để giảm độ trễ. Code chỉ dùng Node và PostgreSQL chuẩn, nên chạy được trên mọi nơi có container (Fly.io, VPS, nhà cung cấp trong nước).
- **Ưu:**
  - PostgreSQL có ràng buộc loại trừ (`EXCLUDE USING gist`) và `daterange`/`int4range`. Ràng buộc "ca không chồng lấn" (F1) và "không đặt trùng lịch" (F3) được khai báo ở DB, không bị race condition (ADR-0002).
  - Giao dịch ACID, khóa hàng (`SELECT ... FOR UPDATE`), khóa ngoại `RESTRICT`/`CASCADE` đáp ứng D8, D20 mà không cần code thêm.
  - Một ngôn ngữ (TypeScript) cho cả giao diện và máy chủ; một repo, một bản deploy. Hợp với template Node có sẵn và với một người bảo trì.
  - Khóa nhà cung cấp thấp: Postgres chuẩn (chuyển bằng `pg_dump`/`pg_restore`), app là container Node chuẩn.
- **Nhược:**
  - Phải tự làm đăng nhập nhân viên ở F2 (session, băm mật khẩu, giới hạn số lần thử). Bù lại: chỉ có 2 vai trò và vài tài khoản.
  - Next.js thay đổi nhanh và từng có lỗ hổng bỏ qua middleware (CVE-2025-29927). Giảm thiểu: không đặt kiểm quyền ở middleware, kiểm ở lớp dịch vụ; ghim phiên bản; cập nhật qua `dependency-update`.
  - Hai nhà cung cấp (Render, Neon) thay vì một.
  - Free tier của Neon tự tắt compute khi rảnh. Lần truy cập đầu sau khi rảnh chậm thêm khoảng vài trăm mili giây, có thể ảnh hưởng p95 (NFR-005) khi lưu lượng thấp.
- **Chi phí ước tính/tháng:**

| Giai đoạn | Thành phần | Ước tính |
| --- | --- | --- |
| Dev | Máy cá nhân + PostgreSQL trong Docker | 0 |
| Staging | Render Free (tự ngủ sau khoảng 15 phút rảnh, khởi động lại chậm, chấp nhận được cho staging) + một nhánh Neon Free | 0 |
| Production khi phát hành F1+F2 (chưa có dữ liệu khách) | Render Starter khoảng 7 USD + Neon Free 0 + tên miền khoảng 1 USD (khoảng 12-15 USD/năm) | khoảng 8 USD (khoảng 210.000 đ) |
| Production từ F3 (có dữ liệu khách, cần sao lưu tốt hơn) | Render Starter khoảng 7 USD + Neon gói trả phí theo mức dùng khoảng 5-25 USD (tùy có để compute luôn bật) + tên miền | khoảng 13-33 USD (khoảng 340.000-860.000 đ) |
| CI | GitHub Actions: repo private có khoảng 2.000 phút/tháng miễn phí, đủ cho quy mô này | 0 |

- **Giới hạn free tier cần biết:**
  - Neon Free: khoảng 0,5 GB dung lượng/project (dư cho quy mô A1). Compute tự tắt sau khoảng 5 phút rảnh. Số giờ compute/tháng có giới hạn. Lịch sử khôi phục theo thời điểm (PITR) rất ngắn, vài giờ đến 1 ngày. Không đủ cho dữ liệu khách nếu không có sao lưu riêng.
  - Render Free web service: tự ngủ khi rảnh, khởi động lại mất tới khoảng 1 phút; giới hạn giờ chạy/tháng. Không dùng cho production. Render Free Postgres hết hạn sau khoảng 30 ngày, không dùng.
  - Vercel Hobby (nếu cân nhắc thay Render): điều khoản chỉ cho dùng phi thương mại, nên không hợp với tiệm cắt tóc kinh doanh. Vercel Pro khoảng 20 USD/người/tháng.

### B. Supabase (BaaS: PostgreSQL + Auth + Row Level Security) + SPA tĩnh (React/Vite trên Cloudflare Pages)
- **Ưu:**
  - Có sẵn đăng nhập (Supabase Auth), nên F2 làm nhanh hơn.
  - Vẫn là PostgreSQL, nên vẫn có `EXCLUDE`, giao dịch, khóa ngoại.
  - Row Level Security (RLS) ràng quyền theo cơ sở ngay trong DB.
  - Free tier rộng cho dev.
- **Nhược:**
  - Logic bị chia giữa policy RLS, hàm SQL/RPC và client. Khó test và khó review cho một người bảo trì; sai một policy là lộ dữ liệu khách.
  - Client gọi thẳng API của DB, nên bề mặt tấn công lớn hơn. Luồng khách đặt lịch không đăng nhập (F3) phải mở quyền ghi cho vai `anon` qua hàm RPC, và chống spam ở tầng này khó hơn.
  - Free tier tạm dừng project sau khoảng 1 tuần không hoạt động và không có sao lưu tự động. Production có dữ liệu khách gần như bắt buộc lên Pro.
  - Khóa nhà cung cấp mức trung bình: Auth, RLS theo quy ước của Supabase, SDK client. Chuyển đi phải viết lại đăng nhập và lớp truy cập dữ liệu.
- **Chi phí ước tính/tháng:** dev/staging 0 (Free). Production khoảng 25 USD (Pro) + Cloudflare Pages 0 + tên miền, tổng khoảng 26 USD (khoảng 680.000 đ) ngay từ khi có dữ liệu thật.
- **Độ phức tạp vận hành:** thấp về hạ tầng, cao về bảo mật logic (RLS).

### C. Laravel (PHP) + MySQL trên shared hosting trong nước
- **Ưu:**
  - Rẻ nhất: khoảng 60.000-150.000 đ/tháng + tên miền.
  - Có sẵn khung đăng nhập.
  - Dữ liệu nằm ở Việt Nam (xem Câu hỏi mở Q1 của plan).
- **Nhược:**
  - MySQL không có ràng buộc loại trừ hay kiểu khoảng. Chống chồng ca và chống đặt trùng phải dựa hoàn toàn vào khóa ở ứng dụng (`SELECT ... FOR UPDATE`), dễ sót đường ghi.
  - Shared hosting khó chạy CI/CD theo `deploy.yml`, khó ghim phiên bản runtime, khó tách role DB.
  - Lệch với template Node (`scripts/check.sh`, CI, CodeQL đã cấu hình), nên phải làm lại phần công cụ kiểm chứng.
- **Chi phí:** khoảng 3-6 USD/tháng.

### D. Firebase (Firestore + Auth) (loại sớm)
- NoSQL, không có khóa ngoại, không có ràng buộc duy nhất trên nhiều tài liệu, không có ràng buộc loại trừ. Mọi ràng buộc của F1/F3 phải tự làm bằng transaction phía máy chủ.
- Khóa nhà cung cấp cao.
- Không hợp với yêu cầu "dữ liệu quan hệ".

### Biến thể của A đã cân nhắc
- **A + VPS tự quản (một máy chạy app + Postgres, khoảng 5 USD/tháng ở nước ngoài hoặc 150.000-400.000 đ/tháng ở trong nước):** rẻ, toàn quyền. Đổi lại phải tự vá hệ điều hành, tự cấu hình TLS, tự sao lưu và diễn tập khôi phục Postgres. Gánh vận hành lớn cho một người. Giữ làm **phương án dự phòng** nếu Q1 (lưu trữ dữ liệu ở Việt Nam) bắt buộc.
- **A với Vercel Pro thay Render:** triển khai Next.js dễ nhất, nhưng khoảng 20 USD/tháng và dễ phụ thuộc tính năng riêng (ISR, Edge). Không chọn.

### Bảng so sánh
| Tiêu chí | A: Next.js + Postgres | B: Supabase | C: Laravel + MySQL |
| --- | --- | --- | --- |
| Ràng buộc dữ liệu / giao dịch | Mạnh nhất (`EXCLUDE`, khoảng, FK, khóa hàng) | Mạnh (cùng Postgres) nhưng logic rải ở RLS/RPC | Trung bình (không có `EXCLUDE`) |
| Đăng nhập nhân viên | Tự làm ở F2 (2 vai trò, ít tài khoản) | Có sẵn | Có sẵn khung |
| Kiểm quyền theo cơ sở | Lớp dịch vụ TypeScript, test dễ | RLS, test khó | Policy Laravel |
| Chi phí prod/tháng | khoảng 8 USD (F1+F2), 13-33 USD (từ F3) | khoảng 26 USD | khoảng 3-6 USD |
| Vận hành cho 1 người | Thấp (2 dịch vụ được quản lý) | Thấp | Thấp, nhưng CI/CD kém |
| Khóa nhà cung cấp | Thấp | Trung bình | Thấp |
| Khớp template Node | Có | Một phần | Không |

## Quyết định
Chọn **phương án A**: TypeScript full-stack với Next.js (Node runtime) và PostgreSQL được quản lý (Neon), app trên Render Starter, cùng vùng Singapore. Lý do:
1. NFR-007 và F3 (chống đặt trùng) là ràng buộc cốt lõi. Postgres giải quyết bằng ràng buộc khai báo ở DB (ADR-0002), đây là cách chắc chắn nhất.
2. Toàn bộ quy tắc và kiểm quyền nằm ở một lớp dịch vụ TypeScript, test được bằng unit/integration. Một người bảo trì review được dễ hơn so với RLS (B).
3. Chi phí cố định thấp (khoảng 8 USD/tháng giai đoạn F1+F2), tăng có kiểm soát khi có dữ liệu khách. Khóa nhà cung cấp thấp.
4. Khớp template Node đã khởi tạo.

Phạm vi quyết định:
- Ngôn ngữ: TypeScript (strict). Runtime: Node.js bản LTS hiện hành (24 LTS). Ghim phiên bản cụ thể khi cài ở P4.
- Web: Next.js App Router. Giao diện quản trị dùng Server Actions gọi lớp dịch vụ. Trang khách render phía máy chủ.
- Dữ liệu: PostgreSQL 17 trở lên, extension `btree_gist`. Truy cập qua Drizzle ORM với driver `postgres` (postgres.js). Migration là file SQL trong repo, được sửa tay khi cần `EXCLUDE`/trigger/GRANT.
- Validate input: zod.
- Test: Vitest (unit + integration với Postgres thật), Playwright (e2e vài luồng chính).
- Đăng nhập (F2): session lưu ở DB, cookie `HttpOnly; Secure; SameSite=Lax`, mật khẩu băm argon2id. Thư viện cụ thể do plan F2 chọn (có thể cần ADR riêng). Không dùng nhà cung cấp danh tính bên ngoài.
- Múi giờ: cố định `Asia/Ho_Chi_Minh` (Việt Nam không có giờ mùa hè). "Hôm nay" tính ở DB bằng `(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date`.

### Dependency đề xuất (chưa cài; mỗi gói cần chủ dự án đồng ý theo POLICIES P3 khi bắt đầu P4)
| Gói | Vai trò | Giấy phép (cần xác nhận khi xin duyệt) | Ghi chú |
| --- | --- | --- | --- |
| `next`, `react`, `react-dom` | Web framework | MIT | Bảo trì tích cực |
| `drizzle-orm` | ORM / query builder | Apache-2.0 | |
| `drizzle-kit` (dev) | Sinh migration | cần xác nhận | Có thể thay bằng file SQL thuần + script chạy migration tự viết nếu muốn bớt gói |
| `postgres` (postgres.js) | Driver PostgreSQL | Unlicense | |
| `zod` | Validate input | MIT | |
| `typescript`, `eslint`, `prettier` (dev) | Công cụ | Apache-2.0 / MIT / MIT | Có thể template đã có một phần |
| `vitest` (dev) | Unit/integration test | MIT | |
| `@playwright/test` (dev) | E2E | Apache-2.0 | |
| Thư viện argon2 (F2) | Băm mật khẩu | quyết ở F2 | Ví dụ `@node-rs/argon2` (MIT) |

Không cần thư viện xử lý ngày giờ: F1 lưu giờ trong ngày dưới dạng số phút và ngày dưới dạng `date`, không chuyển đổi múi giờ. Hiển thị dùng `Intl.DateTimeFormat` với `timeZone: 'Asia/Ho_Chi_Minh'`.

## Hệ quả
- **Dễ hơn:**
  - Ràng buộc dữ liệu đặt ở DB, nên mọi đường ghi (kể cả gửi thẳng tới máy chủ, NFR-002) đều bị chặn.
  - F3 dùng lại cơ chế của F1 (ADR-0002).
  - Một repo, một ngôn ngữ, một lệnh `bash scripts/check.sh`.
- **Khó hơn:**
  - Test integration cần Postgres thật. Local dùng Docker (đã có trong điều kiện ở `docs/SETUP.md`). CI cần service container Postgres. Việc này phải sửa `.github/workflows/ci.yml` ở P4, cần chủ dự án cho phép rõ ràng vì `.github/` được bảo vệ.
  - F2 tự làm đăng nhập, nên cần threat model kỹ (xem `docs/reports/6-catalog/threat-model.md`).
- **Việc phải làm thêm:**
  - Trước khi F3 lên production: nâng Neon lên gói trả phí, hoặc thêm sao lưu hằng ngày có mã hóa ra nơi tách biệt. Điền `docs/process/OPERATIONS.md` (RPO/RTO, sao lưu, giám sát), cần chủ dự án cho phép sửa `docs/process/`.
  - Cấu hình `deploy.yml` gọi deploy hook của Render, secret đặt trong GitHub Environment (`docs/process/ENVIRONMENTS.md`).
  - Đặt cảnh báo ngân sách ở Render và Neon (`docs/process/COST.md`).
  - Hai role DB: role migration (chủ sở hữu bảng) và role runtime (chỉ DML, không UPDATE/DELETE nhật ký). Chuỗi kết nối là secret.
  - Điền mục "Lệnh" trong `CLAUDE.md` sau khi ADR được duyệt và dự án được khởi tạo ở P4.
- **Phụ thuộc vào Câu hỏi mở Q1 (plan F1):** nếu dữ liệu khách bắt buộc lưu ở Việt Nam, giữ nguyên stack A nhưng đổi hosting sang nhà cung cấp trong nước (biến thể VPS/cloud trong nước). Cần cập nhật ADR này: chi phí khoảng 150.000-400.000 đ/tháng, gánh vận hành tăng (sao lưu, vá lỗi).
