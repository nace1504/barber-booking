# Thuật ngữ

Nguồn: spec F1 `docs/features/6-catalog/spec.md` (mục "Định nghĩa dùng trong đặc tả", bảng quyết định A/D/G). Mọi ngày giờ theo giờ Việt Nam (UTC+7, D10).

| Thuật ngữ | Nghĩa trong dự án | Không nhầm với |
| --- | --- | --- |
| Cơ sở | Một điểm cắt tóc của thương hiệu, gồm tên, địa chỉ, SĐT (D11). Tên không trùng giữa các cơ sở (G-5). Ví dụ: "Cơ sở Quận 1". | Thương hiệu (toàn chuỗi, gồm nhiều cơ sở). |
| Chủ thương hiệu | Vai trò quản trị toàn chuỗi: quản lý cơ sở, dịch vụ, giá, xem nhật ký dịch vụ; làm được mọi việc của quản lý cơ sở ở mọi cơ sở (D1). | Quản lý cơ sở. |
| Quản lý cơ sở | Vai trò phụ trách đúng một cơ sở (D1, G-1): quản lý thợ, gán dịch vụ, giờ mở cửa, ca, ngày nghỉ của cơ sở mình. Không tạo/sửa cơ sở, dịch vụ, giá; không xem nhật ký dịch vụ (G-11). | Chủ thương hiệu; thợ (thợ không đăng nhập, A6). |
| Dịch vụ | Việc khách đặt, dùng chung toàn chuỗi: tên, mô tả ngắn, thời lượng (bội số 30 phút, 30-240 phút, D3), giá (số nguyên dương VND cố định, D14). Giá và thời lượng giống nhau ở mọi cơ sở, mọi thợ (A2). Ví dụ: "Cắt tóc nam", 30 phút, 100.000 đ. | Giá theo cơ sở/theo thợ, giá "từ..." (không có). |
| Thợ | Người cắt tóc, chỉ là dữ liệu: có tên hiển thị, thuộc đúng một cơ sở, không đổi cơ sở sau khi tạo (A5, D11). Không đăng nhập (A6). | Người dùng hệ thống (quản lý cơ sở, chủ thương hiệu). |
| Giờ mở cửa | Giờ cơ sở mở theo từng thứ trong tuần: đóng cửa, hoặc một khoảng liên tục [giờ mở, giờ đóng) trên mốc 30 phút, trong cùng ngày (D4, D6). Chưa đặt thì coi như đóng cửa. Ví dụ: Thứ Hai 08:00-20:00. | Ca làm (của thợ). |
| Ca làm | Một khoảng [bắt đầu, kết thúc) thợ làm việc trong ngày, trên mốc 30 phút, nằm trọn trong giờ mở cửa (D5); các ca cùng ngày không chồng lấn. Ca làm của thợ trong ngày D = ca của ngoại lệ ngày D nếu có, ngược lại là ca của mẫu tuần ứng với thứ của D. Nghỉ trưa thì khai hai ca (D6). | Giờ mở cửa; thời gian khả dụng. |
| Mẫu tuần (ca) | Bộ ca lặp hằng tuần của một thợ: mỗi thứ không có ca hoặc có một/nhiều ca (D2). Áp cho mọi ngày từ hôm nay không có ngoại lệ, có hiệu lực ngay (D16). | Ngoại lệ ca. |
| Ngoại lệ ca | Bộ ca cho một ngày cụ thể (từ hôm nay trở đi), thay toàn bộ ca của mẫu tuần ngày đó và phải có ít nhất một ca (D21). Xóa ngoại lệ thì ngày đó quay về mẫu tuần. Ví dụ: mẫu Thứ Ba 09:00-18:00, ngoại lệ 08/12/2026 là 13:00-18:00. | Ngày nghỉ của thợ (muốn thợ không làm cả ngày thì khai ngày nghỉ, không khai ngoại lệ rỗng). |
| Ngày cơ sở nghỉ | Một hoặc nhiều ngày liên tiếp cơ sở nghỉ cả ngày, khai riêng từng cơ sở, lý do không bắt buộc và khách không thấy (D7, G-9). Ưu tiên hơn giờ mở cửa, mẫu tuần, ngoại lệ. | Đóng cửa theo thứ trong giờ mở cửa (lặp hằng tuần); ngày lễ toàn chuỗi (ngoài phạm vi). |
| Ngày nghỉ của thợ | Một hoặc nhiều ngày liên tiếp thợ nghỉ cả ngày; không có lý do (G-9). Chỉ có nghỉ cả ngày, không có nghỉ theo giờ (D7). Ưu tiên hơn mẫu tuần và ngoại lệ. | Ngoại lệ ca; nghỉ theo giờ (không có). |
| Thời gian khả dụng | Của thợ T trong ngày D: rỗng nếu T không đang hoạt động, cơ sở của T nghỉ ngày D hoặc T nghỉ ngày D; ngược lại là phần giao giữa ca làm của T ngày D và giờ mở cửa ngày D. Không trừ lịch hẹn. | Khung giờ trống (đã trừ lịch hẹn, F3). |
| Mốc bắt đầu khả dĩ | Mốc t khả dĩ cho thợ T, dịch vụ S, ngày D khi: t là mốc 30 phút, T đủ điều kiện cho S, và [t, t + thời lượng S) nằm trọn trong một đoạn liên tục của thời gian khả dụng (hai ca nối đuôi tính là liên tục) (FR-014). Ví dụ: khả dụng 08:00-12:00, S 60 phút: 08:00 ... 11:00, không có 11:30. | Khung giờ trống (F3 còn trừ lịch hẹn và áp cửa sổ đặt trước). |
| Khung giờ trống | Giờ khách chọn được khi đặt: mốc bắt đầu khả dĩ sau khi F3 trừ lịch hẹn đã có và áp cửa sổ đặt trước. Thuộc F3; F1 không tính. | Thời gian khả dụng; mốc bắt đầu khả dĩ. |
| Mốc 30 phút | Thời điểm có phút bằng 00 hoặc 30 (ví dụ 08:00, 08:30). Mọi giờ mở cửa, ca, mốc bắt đầu đều trên mốc 30 phút; không có thời gian đệm (A4, D4). | Thời lượng dịch vụ (bội số 30 phút, nhưng là độ dài, không phải thời điểm). |
| Thợ đủ điều kiện | Thợ đủ điều kiện cho dịch vụ S tại cơ sở B: thợ đang hoạt động, thuộc B, được gán S, đồng thời S và B đang hoạt động (FR-015). | Thợ có thời gian khả dụng (đủ điều kiện không xét ca hay ngày nghỉ). |
| Thợ bất kỳ | Lựa chọn của khách khi không chỉ định thợ. F3 luôn gắn một thợ cụ thể trong tập thợ đủ điều kiện lúc đặt, nên mọi lịch hẹn đều có thợ (A3, D18). | Lịch hẹn không có thợ (không tồn tại). |
| Ngừng hoạt động | Trạng thái của cơ sở, dịch vụ hoặc thợ: ẩn với khách, không tạo thợ đủ điều kiện; mọi dữ liệu liên quan được giữ và có lại tác dụng khi kích hoạt lại (FR-006). Thực thể từng có lịch hẹn chỉ ngừng được, không xóa được (D8). Với dịch vụ, spec còn gọi là "ngừng cung cấp". "Đang hoạt động" = chưa bị ngừng và chưa bị xóa. | Xóa (mất hẳn khỏi mọi danh sách, chỉ khi chưa từng có lịch hẹn; cơ sở còn thợ thì không xóa được, D20). |
| Danh sách dành cho khách | Dữ liệu khách (không đăng nhập) thấy: cơ sở đang hoạt động; dịch vụ đang hoạt động có ít nhất một thợ đủ điều kiện tại cơ sở đó; thợ đủ điều kiện. Chỉ thông tin công khai (FR-015, FR-016). | Danh sách quản trị (có cả thực thể đang ngừng). |
| Cửa sổ đặt trước | Giới hạn thời gian khách được đặt: sớm nhất 2 giờ trước giờ bắt đầu, xa nhất 30 ngày tới (A4). Áp ở F3. F1 chỉ bảo đảm lịch làm việc xem được tới hết ngày thứ 30 (FR-012). | Thời gian khả dụng (F1 không áp cửa sổ đặt). |
| Lịch hẹn | Một lượt đặt một dịch vụ với một thợ cụ thể tại một cơ sở (A3, D18), do F3 (khách đặt) hoặc F4 (quản lý nhập) tạo. Lịch đã đặt giữ giá và thời lượng lúc đặt (D9). F1 không tạo lịch hẹn, chỉ dùng khái niệm này ở quy tắc xóa (D8). | Khung giờ trống; lịch làm việc (ca của thợ). |
| Từng có lịch hẹn | Thực thể có ít nhất một lịch hẹn ở bất kỳ trạng thái nào (kể cả đã hủy hay đã qua). Trong F1 luôn là "chưa". | Lịch hẹn tương lai (định nghĩa ở F3). |
| Actor | Người dùng đang đăng nhập mà lớp dịch vụ nhận vào: `userId`, tên hiển thị, vai trò (`owner` = chủ thương hiệu, `manager` = quản lý cơ sở) và `locationId` (bắt buộc với quản lý, `null` với chủ thương hiệu). `getActor()` trả `null` khi chưa đăng nhập; F2 cài đặt từ session, trước đó là bản giả chỉ bật ở development/test với `AUTH_DEV_STUB=1` (`src/server/auth/actor.ts`). | Khách (không đăng nhập, không có Actor); thợ (không đăng nhập). |

## Câu hỏi mở
- Cửa sổ đặt trước: "2 giờ" tính từ lúc khách bấm đặt đến giờ bắt đầu? "30 ngày" tính theo ngày lịch (hết ngày thứ 30) hay 30 x 24 giờ? Spec F1 chỉ nêu A4, chốt ở spec F3.
- Thợ bất kỳ: F3 chọn thợ nào trong tập thợ đủ điều kiện (ngẫu nhiên, ít lịch nhất...)? Chưa định nghĩa, chốt ở spec F3.
