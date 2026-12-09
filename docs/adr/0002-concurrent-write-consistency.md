# ADR-0002: Nhất quán khi ghi đồng thời: ràng buộc khai báo ở DB + khóa hàng cơ sở trong giao dịch READ COMMITTED + kiểm phiên bản
Trạng thái: Đã duyệt (G2, 2026-11-28) · Ngày: 2026-11-28 (bổ sung Q5 cùng ngày theo yêu cầu của chủ dự án)

Liên quan: ADR-0001 (PostgreSQL). Spec F1: NFR-007, NFR-002, FR-004, FR-005, FR-007, FR-008, FR-010, D19, D20. Dùng lại cho F3: chống đặt trùng lịch, F3-6 (đặt lịch song song với thay đổi danh mục).

## Bối cảnh
NFR-007 yêu cầu: hai thao tác ghi đồng thời mà cùng thành công thì vi phạm ràng buộc, nên nhiều nhất chỉ một thao tác được thành công. Các ràng buộc của F1 chia làm hai loại:
1. **Ràng buộc trong một bảng:**
   - Ca không chồng lấn trong cùng thợ/ngày (FR-010).
   - Tên không trùng (FR-001, FR-002, FR-004; G-5).
   - Ngày nghỉ không chồng nhau.
2. **Ràng buộc trên nhiều hàng, không khai báo được ở DB:**
   - "Thay toàn bộ": `saveTemplateDay` và `saveException` thay toàn bộ ca của (thợ, thứ) hoặc (thợ, ngày) (D21). Kết quả phải đúng bằng một danh sách người dùng đã gửi.
3. **Ràng buộc giữa nhiều bảng:**
   - Ca nằm trong giờ mở cửa (D5), và đổi giờ mở cửa bị chặn khi có ca vướng (D19).
   - Không xóa cơ sở còn thợ (D20).
   - Chỉ tạo thợ ở cơ sở đang hoạt động (FR-004).
   - Chỉ gán dịch vụ đang hoạt động (FR-005).
   - Xóa kéo theo dữ liệu con (FR-007).

Ở mức cô lập mặc định READ COMMITTED, kiểu "đọc, kiểm, rồi ghi" ở ứng dụng bị race. Ví dụ:
- **Thay toàn bộ bị trộn.** Hai lần `saveTemplateDay` cho cùng (T, Thứ Hai) chạy cùng lúc, một gửi [09:00-12:00], một gửi [13:00-15:00]. Mỗi giao dịch `DELETE` các ca cũ nhưng không thấy hàng chưa commit của bên kia, rồi `INSERT` danh sách của mình. Kết quả là {09:00-12:00, 13:00-15:00}: trạng thái trộn, không phải ý định của ai, sai ngữ nghĩa "thay toàn bộ". Hai danh sách không chồng nhau nên `EXCLUDE` không chặn; chỉ khóa (Q2) mới chặn được. Nếu hai danh sách chồng nhau ([09:00-12:00] và [11:00-14:00]) thì `EXCLUDE` đã chặn bằng `23P01`, nên cặp đó không dùng để chứng minh khóa.
- **Write skew giữa bảng.** Đổi giờ mở cửa thấy "không có ca vướng" đúng lúc người khác lưu ca nằm ngoài giờ mới. Hai bên ghi vào hai bảng khác nhau, nên không ràng buộc khai báo nào bắt được.

F3 sẽ gặp đúng vấn đề này ở quy mô lớn hơn: hai khách đặt cùng thợ cùng giờ, hoặc đặt lịch song song với khai báo ngày nghỉ (F3-6).

## Các phương án
1. **Ràng buộc khai báo ở DB + khóa hàng "gốc" (cơ sở) trong giao dịch READ COMMITTED (khuyến nghị).**
   - Ràng buộc trong một bảng dùng `UNIQUE`, `CHECK`, `EXCLUDE USING gist`, khóa ngoại.
   - Ràng buộc giữa nhiều bảng: mọi thao tác ghi dữ liệu lịch làm việc của cơ sở B đều khóa hàng `location` của B (`SELECT ... FOR UPDATE`) trước khi kiểm và ghi. Hai thao tác cùng cơ sở chạy tuần tự. Thao tác sau thấy dữ liệu thao tác trước đã commit, vì ở READ COMMITTED mỗi câu lệnh lấy snapshot mới sau khi có khóa.
   - Ưu: đảm bảo xác định (không phụ thuộc may rủi); dễ giải thích, dễ test; DB là tuyến chặn cuối (NFR-002); không cần vòng thử lại cho trường hợp thường.
   - Nhược: phải nhớ khóa ở mọi đường ghi. Giảm thiểu bằng một helper bắt buộc dùng và test kiểm bất biến. Thao tác cùng cơ sở bị tuần tự hóa, nhưng không đáng kể ở quy mô A1.
2. **SERIALIZABLE cho mọi giao dịch ghi + thử lại khi gặp lỗi `40001`.**
   - Ưu: không cần nghĩ tới khóa; Postgres (SSI) tự phát hiện write skew.
   - Nhược: mọi đường ghi phải có vòng thử lại. Có lỗi tuần tự hóa "dương tính giả" khi đọc theo dải (ví dụ quét các ca theo thứ). Hành vi khó dự đoán và khó test xác định. Lỗi chỉ hiện khi commit, nên khó trả thông báo nghiệp vụ rõ ràng (ví dụ danh sách ca vướng của D19). Vẫn cần `EXCLUDE`/`UNIQUE` để có thông báo đúng loại.
3. **Chỉ kiểm ở ứng dụng + advisory lock (`pg_advisory_xact_lock`) theo khóa băm.**
   - Ưu: không phụ thuộc hàng tồn tại.
   - Nhược: ràng buộc không nằm ở DB, nên một đường ghi quên khóa là hỏng dữ liệu. Có thể va chạm giá trị băm. Không ràng với vòng đời hàng (xóa cơ sở). Không đáp ứng tinh thần NFR-002 ("DB là tuyến cuối").
4. **Trigger ràng buộc (constraint trigger) kiểm "ca nằm trong giờ mở cửa" ở DB.**
   - Ưu: luật giữa bảng nằm hẳn ở DB.
   - Nhược: trigger vẫn bị race ở READ COMMITTED nếu không khóa, nên cuối cùng vẫn cần khóa như phương án 1. Logic SQL phức tạp và khó bảo trì cho một người. Thông báo lỗi khó đưa ra theo danh sách (D19).

## Quyết định
Chọn **phương án 1**. Cụ thể:

### Q1. Ràng buộc khai báo (luôn bật, là tuyến chặn cuối)
| Ràng buộc | Cơ chế ở DB |
| --- | --- |
| Tên cơ sở/dịch vụ không trùng, không phân biệt hoa thường, kể cả đang ngừng (G-5) | Cột sinh `name_key = lower(name)` + `UNIQUE(name_key)`. Ứng dụng chuẩn hóa NFC và bỏ khoảng trắng đầu cuối trước khi lưu. `CHECK (name = btrim(name))` |
| Tên thợ không trùng trong cơ sở | `UNIQUE(location_id, name_key)` |
| Ca mẫu tuần không chồng lấn (nối đuôi thì được) | `EXCLUDE USING gist (barber_id WITH =, weekday WITH =, int4range(start_min, end_min) WITH &&)` (khoảng `[)` nên nối đuôi không giao nhau) |
| Ca ngoại lệ không chồng lấn | `EXCLUDE USING gist (barber_id WITH =, work_date WITH =, int4range(start_min, end_min) WITH &&)` |
| Ngày nghỉ cơ sở / thợ không chồng nhau | `EXCLUDE USING gist (location_id WITH =, days WITH &&)`, tương tự cho `barber_id` |
| Định dạng giờ (mốc 30 phút, bắt đầu < kết thúc, trong ngày), thời lượng, giá | `CHECK` |
| Không xóa cơ sở còn thợ (D20) | `barber.location_id REFERENCES location ON DELETE RESTRICT` |
| Xóa kéo theo dữ liệu con (FR-007) | `ON DELETE CASCADE` từ ca, ngoại lệ, ngày nghỉ, gán dịch vụ, giờ mở cửa |
| Thợ không đổi cơ sở (A5) | Trigger `BEFORE UPDATE OF location_id` báo lỗi |
| Nhật ký dịch vụ không sửa/xóa được (FR-003) | Role runtime chỉ có `INSERT, SELECT`; thêm trigger chặn `UPDATE/DELETE/TRUNCATE` |
| Từng có lịch hẹn thì không xóa được (D8, F3) | F3 thêm `appointment` với khóa ngoại `ON DELETE RESTRICT` tới cơ sở, thợ, dịch vụ. Không đổi schema F1 |
| Không đặt trùng lịch (F3) | `EXCLUDE USING gist (barber_id WITH =, tstzrange(start_at, end_at) WITH &&) WHERE (status <> 'cancelled')` |

Extension `btree_gist` do migration đầu tiên của F1 tạo.

### Q2. Giao thức khóa cho ràng buộc giữa bảng
- **Khóa gốc = hàng `location`.** Mọi thao tác ghi dữ liệu lịch làm việc hoặc danh mục thuộc cơ sở B đều làm theo thứ tự sau:
  1. Mở giao dịch (READ COMMITTED).
  2. Xác định `location_id` từ DB (không tin giá trị client gửi; `barber.location_id` bất biến nên đọc không cần khóa).
  3. Kiểm quyền với `location_id` đó.
  4. `SELECT ... FROM location WHERE id = $1 FOR UPDATE`.
  5. Kiểm quy tắc nghiệp vụ (đọc dữ liệu mới nhất).
  6. Ghi.
  7. Commit.

  Các thao tác áp dụng:
  - Tạo/sửa/ngừng/kích hoạt/xóa thợ.
  - Gán/bỏ gán dịch vụ.
  - Đặt giờ mở cửa.
  - Thêm/sửa/xóa ca mẫu tuần.
  - Thêm/sửa/xóa ngoại lệ.
  - Thêm/xóa ngày nghỉ cơ sở/thợ.
  - Sửa/ngừng/kích hoạt/xóa cơ sở.
- **Dịch vụ (dùng chung toàn chuỗi):**
  - Sửa, ngừng, xóa dịch vụ: khóa `service ... FOR UPDATE`.
  - Gán dịch vụ cho thợ: khóa `service ... FOR SHARE` (sau khi đã khóa cơ sở), rồi kiểm `active`. Nhờ vậy "gán" và "ngừng dịch vụ" không chạy chéo nhau. Khóa `FOR KEY SHARE` tự động của khóa ngoại không đủ vì nó không xung đột với `UPDATE` cột thường.
- **Thứ tự khóa cố định để tránh deadlock:** `location` → `service` (tăng dần theo id nếu nhiều) → hàng con. Giao dịch đang giữ khóa `service` không được xin khóa `location`.
- **Giới hạn chờ:** mỗi giao dịch ghi đặt `SET LOCAL lock_timeout = '3s'` và `statement_timeout = '5s'`. Lỗi `55P03` (hết thời gian chờ khóa), `40P01` (deadlock), `40001`: ROLLBACK toàn bộ giao dịch, chạy lại từ đầu, tối đa 2 lần thử lại (tổng 3 lần). Vẫn lỗi thì trả 503 `BUSY` "Hệ thống đang bận, vui lòng thử lại". Không ghi gì, version không tăng (plan VC-11).
- **Bị xóa giữa chừng:** nếu lệnh khóa (`location`, `service`, hoặc hàng mang version ở Q5) ra 0 hàng sau khi đã tìm thấy thực thể, thì thực thể vừa bị xóa bởi giao dịch khác. Trả 404 `NOT_FOUND`, không phải 409 (plan VC-8 (4)).
- **Một helper duy nhất** `withLocationLock(locationId, fn)` (và `withServiceLock`) ở `src/server/db/`. Lớp dịch vụ không tự mở giao dịch ghi theo cách khác. Code review và test kiểm điều này.

### Q3. Thông báo lỗi
- Ứng dụng kiểm trước để có thông báo tiếng Việt rõ, ví dụ D19 liệt kê mọi ca vướng, sắp theo tên thợ rồi theo thời gian.
- Nếu ràng buộc DB vẫn bắn (do race hoặc do đường ghi sót), lớp `db/errors` ánh xạ theo tên ràng buộc ra thông báo nghiệp vụ:
  - `23505` → tên đã tồn tại.
  - `23P01` → trùng ca / trùng ngày nghỉ.
  - `23503` khi xóa: nếu bảng tham chiếu là `barber` thì "phải xóa thợ trước"; nếu là bảng khác (sẽ là `appointment` ở F3) thì "chỉ có thể ngừng hoạt động".
  - `23514` → dữ liệu không hợp lệ.

  Nhờ ánh xạ chung này, F3 không phải sửa code xóa của F1.

### Q4. Dùng lại cho F3
- **Đặt lịch:**
  1. Khóa `location ... FOR SHARE`. Các lượt đặt không chặn nhau, nhưng tuần tự với thay đổi danh mục của cơ sở đó, đáp ứng F3-6.
  2. Khóa `service ... FOR SHARE`.
  3. Kiểm thời gian khả dụng (hàm của F1).
  4. `INSERT appointment`. Ràng buộc `EXCLUDE` chặn hai khách cùng giờ cùng thợ.
- **Thay đổi danh mục có thể chặn (F3-2):** đã giữ `location FOR UPDATE` (hoặc `service FOR UPDATE` khi ngừng dịch vụ), nên truy vấn "lịch bị ảnh hưởng" và lệnh ghi không tách rời.

### Q5. Chặn "mất cập nhật" bằng kiểm phiên bản (bổ sung 2026-11-28 theo yêu cầu của chủ dự án trước G2)
**Vấn đề.** Khóa ở Q2 chỉ tuần tự hóa các lần ghi. Nó không biết người dùng đã đọc bản nào. Ví dụ: quản lý và chủ thương hiệu cùng mở mẫu ca Thứ Hai của thợ T. Người thứ nhất thêm ca 13:00-15:00 và lưu. Người thứ hai, vẫn thấy bản cũ, sửa ca 09:00-12:00 thành 09:00-11:00 và lưu toàn bộ thứ đó. Ca 13:00-15:00 biến mất trong im lặng. Không ràng buộc nào bị vi phạm, nên Q1-Q2 không chặn.

**Phương án:**
1. **Người lưu sau thắng (last-write-wins).** Đơn giản, không thêm lỗi. Nhưng mất thay đổi trong im lặng, đặc biệt với các form "thay toàn bộ" (ca một thứ, ngoại lệ, tập dịch vụ của thợ). Đây là GA-5 cũ, bị chủ dự án loại.
2. **Kiểm phiên bản (optimistic concurrency) với cột `version` (chọn).** Client gửi version đã đọc; máy chủ ghi kèm điều kiện version; lệch thì từ chối. Rẻ, phù hợp khi xung đột hiếm (vài người dùng). Đổi lại, người dùng phải tải lại khi bị từ chối.
3. **Khóa bi quan theo phiên chỉnh sửa (check-out/lock khi mở form).** Chặn hẳn người thứ hai mở form. Phải có cơ chế hết hạn và mở khóa khi bỏ dở form, phức tạp, dễ kẹt khóa. Không chọn.
4. **Tự gộp thay đổi (merge theo trường/theo ca).** Ít làm phiền người dùng nhất, nhưng quy tắc gộp phức tạp (ca chồng nhau, xóa so với sửa) và khó test. Không chọn ở MVP.

**Quyết định:**
- Mỗi "đơn vị phiên bản" là một cột `integer NOT NULL DEFAULT 1` trên hàng cha, tăng 1 mỗi lần ghi thành công vào đơn vị:

  | Cột | Bao phủ |
  | --- | --- |
  | `location.version` | Thông tin, trạng thái, xóa cơ sở |
  | `location.schedule_version` | `opening_hours`, `location_closure` |
  | `service.version` | Sửa, trạng thái, xóa dịch vụ |
  | `barber.version` | Tên, trạng thái, xóa thợ |
  | `barber.services_version` | `barber_service` (lưu cả tập) |
  | `barber.schedule_version` | `shift_template`, `shift_exception`, `barber_time_off` |

  Lý do đặt ở hàng cha và gộp: các bảng con được sửa theo kiểu "thay toàn bộ" hoặc là tập hàng thêm/xóa. "Thứ đóng cửa" hay "tập dịch vụ rỗng" không có hàng nào để mang version. Người dùng quyết định dựa trên cả màn hình (lịch của thợ, giờ của cơ sở), nên bất kỳ thay đổi nào trên màn hình đó đều làm bản đọc cũ đi. Chi tiết từng bảng ở `docs/features/6-catalog/plan.md`, mục "Kiểm phiên bản".
- Tạo mới cơ sở/dịch vụ/thợ không cần version. Mọi thao tác khác đều kiểm: sửa, **ngừng, kích hoạt lại, xóa**, thêm/sửa/xóa dữ liệu con.
- Sau khi lấy khóa Q2, đọc hàng mang version bằng `SELECT ... FOR UPDATE`:
  - 0 hàng (thực thể bị xóa giữa chừng) → 404 `NOT_FOUND`.
  - Version lệch (nhỏ hơn hay lớn hơn) → ROLLBACK, 409 `VERSION_CONFLICT` "Dữ liệu đã bị người khác thay đổi, vui lòng tải lại". Không ghi gì, kể cả nhật ký.
- Ghi bằng `UPDATE <cha> SET <cột> = <cột> + 1 ... WHERE id = $id AND <cột> = $expected` (xóa thì `DELETE ... WHERE id AND version`). Điều kiện version ở đây là phòng thủ chiều sâu: đã khóa thì 0 hàng không thể xảy ra; nếu vẫn xảy ra thì 409.
- Thiếu version, hoặc version không phải số nguyên 1..2.147.483.647 → 400 `VERSION_REQUIRED`. Thành công thì trả `newVersion`.
- **Không đổi gì** (so input đã chuẩn hóa với dữ liệu đang lưu; áp cho mọi hàm sửa, định nghĩa ở plan) → trả `ok` với version hiện tại, không tăng version, không ghi nhật ký.
- **Thứ tự kiểm:**
  1. Xác thực (401).
  2. Validate gồm có version (400/422).
  3. Tìm thực thể và `location_id` (404).
  4. Kiểm quyền (403).
  5. Lấy khóa Q2 (0 hàng → 404).
  6. Khóa hàng mang version, so version (0 hàng → 404; lệch → 409 `VERSION_CONFLICT`).
  7. Không đổi gì → `ok`, không ghi.
  8. Quy tắc nghiệp vụ (409 `RULE_VIOLATION`/422; rollback nên version không tăng).
  9. Ghi (tăng version), commit.

  Bất kỳ bước nào gặp `55P03`/`40P01`/`40001` thì thử lại cả giao dịch, hết lượt thì 503 `BUSY`.

  Kiểm quyền trước version để người không có quyền không dò được trạng thái dữ liệu. Version sau khóa để so trên dữ liệu đã khóa, và để báo "tải lại" trước khi báo lỗi nghiệp vụ dựa trên bản cũ.
- **404 trước 403 (QĐ-G2-2 trong plan):** giữ bước 3 trước bước 4.
  - Lý do: mọi id lộ ra client là UUID v4 ngẫu nhiên nên rủi ro dò id thấp, và phân biệt 404/403 giúp chẩn đoán.
  - Tồn dư: người đã có một UUID biết được nó tồn tại ở cơ sở khác. Mức thấp, vì UUID của thực thể đang hoạt động vốn công khai qua `publicCatalog`.
  - Phương án "404 cho cả hai" đã cân nhắc, không chọn vì lợi ích nhỏ mà làm khó chẩn đoán.

**Quan hệ với khóa (Q2):** hai cơ chế bổ sung nhau, không thay thế nhau.
- **Khóa hàng cơ sở** giữ **ràng buộc nhiều bảng** khi hai thao tác ghi vào **hai đơn vị khác nhau**. Ví dụ đổi giờ mở cửa (`location.schedule_version`) song song thêm ca (`barber.schedule_version`): version của mỗi bên đều đúng, nên chỉ khóa mới tuần tự hóa được để D5/D19 đúng.
- **Version** chặn **mất cập nhật** khi hai thao tác dựa trên **cùng một bản đọc** của **cùng một đơn vị**.
- Điều kiện `WHERE version = ?` tự nó là nguyên tử (không cần khóa). Nhưng trong F1 nó luôn chạy sau khóa Q2, để mọi đường ghi theo một khuôn chung.
- Version **không** là kiểm soát bảo mật. Client có thể gửi version mới nhất để ghi đè có chủ đích; quyền vẫn do `authorize` quyết định.

**Dùng cho F3/F4:** F3 khách tạo lịch hẹn mới (không có version). F4 sửa/hủy/dời lịch hẹn nên dùng `appointment.version` theo cùng quy tắc. Thay đổi danh mục ở F3-2 vẫn theo Q2 + Q5.

## Hệ quả
- **Dễ hơn:**
  - Ràng buộc trong bảng an toàn tuyệt đối, kể cả khi có lỗi code.
  - Không mất thay đổi trong im lặng khi hai người sửa cùng dữ liệu (Q5).
  - Ràng buộc giữa bảng có một quy tắc duy nhất ("khóa cơ sở trước"), dễ review.
  - F3 thêm ràng buộc `EXCLUDE` và theo cùng giao thức.
- **Khó hơn:**
  - Mọi đường ghi mới phải đi qua helper. Một đường ghi quên khóa chỉ làm hỏng được bất biến giữa bảng (ca ngoài giờ mở cửa), không hỏng được bất biến trong bảng.
  - Có truy vấn kiểm bất biến (mục "Kiểm thử") chạy trong test và có thể chạy định kỳ ở production để phát hiện.
  - Q5: mọi form và hàm ghi phải mang `expectedVersion`. Có thêm một loại lỗi người dùng phải xử lý (tải lại). Đơn vị thô (`barber.schedule_version`) có thể gây xung đột giả hiếm gặp. Hàm ghi mới quên tăng version thì mất tác dụng Q5. Phát hiện bằng test VC-3/VC-4/VC-13 tham số hóa trên mọi hàm, cộng VC-14 tự liệt kê hàm ghi xuất ra và đỏ nếu có hàm chưa nằm trong bảng.
  - Q5 tạo hành vi ngoài spec F1. Chủ dự án quyết định chấp nhận như quyết định G2 hay bổ sung NFR vào spec (xem plan, mục "Ảnh hưởng tới spec F1").
- **Kiểm thử bắt buộc** (chi tiết ở `docs/features/6-catalog/plan.md`, mục Chiến lược kiểm thử):
  - (a) Test ràng buộc DB trực tiếp, bỏ qua lớp dịch vụ.
  - (b) Test tuần tự hóa xác định bằng hai kết nối: T1 giữ khóa, T2 bị chặn, T1 commit, T2 thấy dữ liệu mới và bị từ chối.
  - (c) Test dồn dập: 50 lần gửi song song từng cặp thao tác xung đột, rồi kiểm bất biến sau mỗi lần.
    - Để chứng minh khóa cho ngữ nghĩa "thay toàn bộ", dùng hai danh sách ca **không chồng nhau** ([09:00-12:00] và [13:00-15:00]) và bỏ kiểm version bằng móc. Kỳ vọng tập ca cuối bằng đúng một danh sách, không trộn.
    - Cặp chồng nhau chỉ dùng cho tiêu chí spec NFR-007 (1), vì `EXCLUDE` luôn chặn nó.
  - (d) Test có chèn độ trễ giữa "kiểm" và "ghi" để mở rộng cửa sổ race. Chứng minh được một lần (thủ công, tạm bỏ khóa trên nhánh cục bộ không commit) rằng bỏ khóa thì (c) biến thể không chồng nhau và VC-9 đỏ.
  - **Móc chỉ có trong test** (độ trễ, bỏ kiểm version, đếm lần thử lại):
    - Chỉ chạy khi `NODE_ENV=test` và `TEST_HOOKS=1`.
    - App từ chối khởi động nếu `NODE_ENV` không đúng chính xác `development` hoặc `test` mà `TEST_HOOKS` (hoặc `AUTH_DEV_STUB`) có khai báo, kể cả để trống (`assertSafeRuntimeConfig`), có test TH-1 trong plan; xem TM-06 (chỉnh sau duyệt, TĐ-1).
  - (e) Q5: ca VC-1..VC-14 trong plan:
    - Hai người cùng version; version cũ, lớn hơn, vượt kiểu; thiếu version.
    - Song song 50 lần, gồm xóa ↔ đổi tên.
    - Ngừng/xóa có kiểm; đơn vị tách biệt; thứ tự kiểm, gồm bị xóa giữa chừng → 404.
    - Khóa giữ D5/D19; xung đột giả chấp nhận; hết thời gian chờ khóa → 503 `BUSY`.
    - Lưu liên tiếp bằng `newVersion`; không đổi gì thì không ghi; không sót hàm ghi.
- **Cần test Postgres thật** (không dùng mock hay SQLite), cả local lẫn CI.
