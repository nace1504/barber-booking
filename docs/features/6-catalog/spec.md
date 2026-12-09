# Đặc tả: F1 Danh mục và giờ làm
Issue: #6 (epic, tính năng F1) · Trạng thái: Đã duyệt G1 (2026-11-28) · Ngày: 2026-11-28

## Bối cảnh và mục tiêu
Thương hiệu có 3 cơ sở, mỗi cơ sở 3-4 thợ, khoảng 30 lượt đặt/ngày/cơ sở. Hiện mọi thông tin (dịch vụ, giá, ai làm ca nào, hôm nào nghỉ) nằm trong sổ tay, không có nguồn dữ liệu chung.

F1 tạo nguồn dữ liệu chuẩn cho toàn chuỗi: cơ sở, dịch vụ (thời lượng, giá), thợ (thuộc cơ sở nào, làm dịch vụ nào), giờ mở cửa, ca làm, ngày nghỉ. Mục tiêu:
- Chủ thương hiệu và quản lý cơ sở tự cập nhật danh mục và lịch làm việc, không cần sổ tay.
- F3 (khách đặt lịch) và F4 (quản lý lịch cơ sở) dùng dữ liệu này để biết thợ nào làm được dịch vụ nào, vào lúc nào. Dữ liệu sai thì khung giờ trống cũng sai, nên F1 phải làm trước.
- Chuẩn bị sẵn các quy tắc để F3 bảo vệ lịch hẹn đã đặt khi danh mục thay đổi (mục "Ghi chú chuyển cho F3").

F1 phát hành cùng F2 (D17), khi đó chưa có lịch hẹn nào. Vì vậy mọi hành vi phụ thuộc vào việc đã có lịch hẹn đều chuyển sang F3.

Không chuyển dữ liệu cũ: dữ liệu ban đầu nhập tay qua chính các chức năng của F1.

## Giả định và quyết định của chủ dự án

### Trả lời sau G0
| ID | Nội dung | Ảnh hưởng tới F1 |
| --- | --- | --- |
| A1 | 3 cơ sở, mỗi cơ sở 3-4 thợ, ~30 lượt đặt/ngày/cơ sở | Quy mô dữ liệu nhỏ |
| A2 | Giá và thời lượng gắn với dịch vụ, chung cho mọi cơ sở và mọi thợ | Không có giá theo cơ sở hay theo thợ |
| A3 | Khách được chọn "thợ bất kỳ"; một lịch hẹn chỉ một dịch vụ | F1 phải xác định được tập thợ đủ điều kiện |
| A4 | Bước khung giờ 30 phút, không đệm; đặt trước tối đa 30 ngày, tối thiểu 2 giờ | Lịch làm việc phải luôn có cho 30 ngày tới; cửa sổ đặt áp ở F3 |
| A5 | Mỗi thợ chỉ thuộc một cơ sở | Ràng buộc thợ-cơ sở |
| A6 | Hai vai trò: chủ thương hiệu, quản lý cơ sở. Thợ không đăng nhập | Thợ chỉ là dữ liệu |
| A7 | Chỉ tiếng Việt | Giao diện, thông báo lỗi tiếng Việt |
| A8 | Stack chưa chọn, ưu tiên chi phí vận hành thấp, quyết ở P2 bằng ADR | Đặc tả không nêu công nghệ |
| A9 | Lưu dữ liệu khách 12 tháng; chủ thương hiệu chịu trách nhiệm dữ liệu | Không xóa cứng thực thể đã có lịch hẹn (D8) |

### Quyết định ở P1 (2026-11-28)
| ID | Quyết định | Áp dụng ở |
| --- | --- | --- |
| D1 | Chủ thương hiệu quản lý cơ sở, dịch vụ, giá. Thợ, gán dịch vụ cho thợ, giờ mở cửa, ca, ngày nghỉ: cả hai vai trò làm được; quản lý cơ sở chỉ trong cơ sở mình. Mỗi quản lý phụ trách đúng một cơ sở. | F1 |
| D2 | Ca làm khai báo bằng mẫu lặp hằng tuần, cộng ngoại lệ theo ngày cụ thể. | F1 |
| D3 | Thời lượng dịch vụ là bội số 30 phút, tối đa 240 phút. | F1 |
| D4 | Mọi giờ (giờ mở cửa, ca) rơi vào phút :00 hoặc :30; không có khoảng qua nửa đêm. | F1 |
| D5 | Ca nằm ngoài giờ mở cửa bị từ chối khi lưu. | F1 |
| D6 | Giờ mở cửa mỗi ngày là một khoảng liên tục; thợ nghỉ trưa thì khai báo hai ca. | F1 |
| D7 | Chỉ có nghỉ cả ngày (cho cơ sở và cho thợ); không có nghỉ theo giờ. | F1 |
| D8 | Thực thể chưa từng có lịch hẹn thì xóa được; đã có thì chỉ ngừng hoạt động. | F1 (quy tắc). Nhánh "đã có lịch hẹn thì từ chối xóa" chỉ kiểm được từ F3 (Ghi chú F3, mục F3-5) |
| D9 | Lịch hẹn đã đặt giữ giá và thời lượng tại thời điểm đặt. | F3 (F1 chỉ bảo đảm giá và thời lượng mới có hiệu lực ngay) |
| D10 | Múi giờ duy nhất là giờ Việt Nam (UTC+7). | F1 |
| D11 | Thợ chỉ có tên hiển thị. Cơ sở chỉ có tên, địa chỉ, SĐT. | F1 |
| D12 | Nhật ký thay đổi tối thiểu cho dịch vụ và giá: ai, khi nào, giá trị trước/sau. | F1 |
| D13 | Hiệu năng: 95% yêu cầu dưới 1 giây. | F1 |
| D14 | Giá là số nguyên dương cố định: không có giá 0, không có giá "từ...". | F1 |
| D15 | Thay đổi danh mục làm ảnh hưởng lịch hẹn tương lai thì bị chặn, kèm danh sách lịch bị ảnh hưởng. Quản lý xử lý các lịch đó ở F4 rồi mới đổi. | F3 (Ghi chú F3) |
| D16 | Đổi giờ mở cửa hoặc mẫu ca có hiệu lực ngay, không có ngày hiệu lực. | F1 |
| D17 | F1 chỉ được phát hành cùng F2. | F1 |
| D18 | Khi khách chọn "thợ bất kỳ", F3 luôn gắn một thợ cụ thể lúc đặt. Vì vậy mọi lịch hẹn đều có thợ. | F3 |
| D19 | Đổi giờ mở cửa bị chặn nếu có ca (mẫu tuần, hoặc ngoại lệ từ hôm nay trở đi) nằm ngoài giờ mới; hệ thống liệt kê các ca cần sửa trước. | F1 |
| D20 | Không xóa được cơ sở còn thợ; phải xóa thợ trước. | F1 |
| D21 | Ngoại lệ ca thay toàn bộ ca của ngày đó và phải có ít nhất một ca; ngày thợ không làm thì khai báo bằng ngày nghỉ. | F1 |
| D22 | Lịch hẹn đang diễn ra vẫn tính là lịch hẹn tương lai. | F3 (Ghi chú F3) |

### Giả định do BA chọn (phương án đơn giản nhất, ít ảnh hưởng thiết kế; chủ dự án duyệt cùng G1)
| ID | Giả định |
| --- | --- |
| G-1 | F2 cung cấp danh tính, vai trò và đúng một cơ sở phụ trách cho mỗi quản lý. |
| G-2 | Chuyển sang F3 (trạng thái lịch hẹn, xem Ghi chú F3, mục F3-1). |
| G-3 | Thời gian lưu nhật ký dịch vụ chốt ở P2 cùng chính sách lưu dữ liệu (A9). Trong F1 nhật ký không bị xóa. |
| G-4 | Quy mô A1 không tăng đáng kể trong MVP. Nếu vượt (ví dụ trên 10 cơ sở) thì xem lại NFR-005. |
| G-5 | Tên cơ sở và tên dịch vụ không được trùng, kể cả trùng với cơ sở hay dịch vụ đang ngừng (cùng cách áp cho tên thợ trong một cơ sở). |
| G-6 | Đổi giờ mở cửa vướng nhiều ca (D19) thì liệt kê tất cả các ca vướng trong một thông báo. Việc gộp chung với danh sách lịch hẹn bị ảnh hưởng chuyển sang F3 (mục F3-8). |
| G-7 | Đổi mẫu tuần không ảnh hưởng tới ngoại lệ đã khai báo. Ngoại lệ vẫn lưu được vào ngày cơ sở hoặc thợ nghỉ; ngày nghỉ được ưu tiên khi tính thời gian khả dụng. |
| G-8 | Ngoại lệ và ngày nghỉ khai được cho bất kỳ ngày nào từ hôm nay trở đi, không giới hạn 30 ngày. Một khoảng ngày nghỉ không giới hạn độ dài. (sửa sau G1, B-27: cận trên là hôm nay + 365 ngày, xem "Thay đổi sau G1") |
| G-9 | Chỉ ngày cơ sở nghỉ có trường lý do (không bắt buộc). Ngày thợ nghỉ không có lý do. |
| G-10 | Thợ thuộc cơ sở đang ngừng vẫn sửa, gán dịch vụ và khai ca được; chỉ là không đủ điều kiện phục vụ khách. |
| G-11 | Quản lý cơ sở đọc được danh sách dịch vụ toàn chuỗi (để gán cho thợ) nhưng không xem được nhật ký dịch vụ. |
| G-12 | Chuyển sang F3 (phạm vi hiển thị danh sách lịch bị ảnh hưởng, xem mục F3-8). |

## Phạm vi
**Trong phạm vi:**
- Cơ sở (tên, địa chỉ, SĐT): tạo, sửa, ngừng hoạt động, kích hoạt lại, xóa (khi chưa từng có lịch hẹn và không còn thợ).
- Dịch vụ dùng chung toàn chuỗi (tên, mô tả ngắn, thời lượng, giá): tạo, sửa, ngừng, kích hoạt lại, xóa (khi chưa từng có lịch hẹn); nhật ký thay đổi.
- Thợ (tên hiển thị, một cơ sở): tạo, sửa tên, gán hoặc bỏ gán dịch vụ, ngừng, kích hoạt lại, xóa (khi chưa từng có lịch hẹn).
- Giờ mở cửa của từng cơ sở theo ngày trong tuần, gồm việc chặn đổi giờ khi có ca nằm ngoài giờ mới (D19).
- Ca làm của thợ: mẫu tuần và ngoại lệ theo ngày.
- Nghỉ cả ngày của cơ sở và của thợ.
- Xem lịch làm việc theo tuần.
- Quy tắc dữ liệu cho F3/F4: thời gian khả dụng, mốc bắt đầu khả dĩ, thợ đủ điều kiện, danh sách dành cho khách.
- Quyền thao tác theo vai trò, giả định F2 cung cấp danh tính, vai trò và cơ sở phụ trách.

**Ngoài phạm vi:**
- **Chặn thay đổi danh mục khi có lịch hẹn tương lai bị ảnh hưởng: thuộc F3** (D15, D22; quy tắc và bảng phân loại giữ ở mục "Ghi chú chuyển cho F3").
- Lưu giá và thời lượng vào lịch hẹn tại thời điểm đặt (D9): thuộc F3.
- Từ chối xóa thực thể đã từng có lịch hẹn: quy tắc nêu ở F1 (FR-007), nhưng chỉ phát sinh và được kiểm từ F3.
- Đăng nhập, tài khoản nhân viên, cơ chế phân quyền (F2). F1 chỉ nêu ai được làm gì.
- Luồng khách đặt lịch: khung giờ trống sau khi trừ lịch hẹn, cửa sổ đặt 2 giờ/30 ngày, việc chọn thợ cụ thể cho "thợ bất kỳ" (F3, D18).
- Xem, nhập thủ công, xử lý, hủy, dời lịch hẹn (F4).
- Đánh dấu lịch hẹn "cần xử lý" khi danh mục thay đổi.
- Ngày hiệu lực cho thay đổi giờ mở cửa hoặc mẫu ca (D16).
- Ngày lễ áp cho nhiều hoặc tất cả cơ sở cùng lúc; lịch lễ cài sẵn. Ngày nghỉ khai riêng từng cơ sở, từng thợ.
- Chuyển thợ sang cơ sở khác. Muốn chuyển thì ngừng thợ cũ và tạo thợ mới ở cơ sở mới.
- Nghỉ theo khoảng giờ trong ngày, cho cơ sở cũng như cho thợ (D7). Giờ mở cửa nhiều khoảng trong ngày (D6). Khoảng thời gian qua nửa đêm (D4).
- Giá hoặc thời lượng theo cơ sở hay theo thợ; giá 0; giá "từ..." (A2, D14).
- Lịch hẹn nhiều dịch vụ; thời gian đệm (A3, A4).
- Thợ đăng nhập, tự khai ca, tự xin nghỉ (A6).
- Thông tin thợ ngoài tên hiển thị: ảnh, SĐT, giới thiệu (D11).
- Thứ tự hiển thị cơ sở, link bản đồ, ảnh cơ sở hay ảnh dịch vụ (D11).
- Nhật ký thay đổi cho dữ liệu khác ngoài dịch vụ và giá (D12).
- Thông báo (SMS, Zalo, email), thanh toán, đặt cọc, khuyến mãi, combo, thành viên, báo cáo.
- Ngôn ngữ khác ngoài tiếng Việt; múi giờ khác ngoài UTC+7.
- Chuyển dữ liệu từ sổ tay.

## Định nghĩa dùng trong đặc tả
- **Hiện tại, hôm nay:** theo giờ Việt Nam (UTC+7). Mọi ngày, giờ trong đặc tả đều theo UTC+7.
- **Mốc 30 phút:** thời điểm có phút bằng 00 hoặc 30.
- **Đang hoạt động:** cơ sở, dịch vụ hoặc thợ chưa bị chuyển sang ngừng hoạt động và chưa bị xóa.
- **Ca làm của thợ T trong ngày D:** nếu T có ngoại lệ cho ngày D thì là các ca của ngoại lệ; nếu không thì là các ca của mẫu tuần ứng với thứ của ngày D.
- **Thời gian khả dụng của thợ T trong ngày D:** rỗng nếu T không đang hoạt động, cơ sở của T nghỉ ngày D, hoặc T nghỉ ngày D. Ngược lại là phần giao giữa các ca làm của T ngày D và giờ mở cửa của cơ sở ngày D. Không trừ lịch hẹn.
- **Thợ đủ điều kiện cho dịch vụ S tại cơ sở B:** thợ đang hoạt động, thuộc B, được gán S, đồng thời S và B đang hoạt động.
- **Lịch hẹn:** do F3 (khách đặt) hoặc F4 (quản lý nhập) tạo. F1 không tạo lịch hẹn. F1 chỉ dùng khái niệm này ở quy tắc xóa (D8).
- **Từng có lịch hẹn:** có ít nhất một lịch hẹn ở bất kỳ trạng thái nào (kể cả đã hủy hay đã qua) gắn với thực thể đó.
- Các định nghĩa "lịch hẹn tương lai", "lịch hẹn hợp lệ theo danh mục", "lịch hẹn bị ảnh hưởng" đã chuyển sang mục F3-1.

## Yêu cầu chức năng

### Danh mục: cơ sở, dịch vụ, thợ
| ID | Yêu cầu | Tiêu chí chấp nhận (Given/When/Then) |
| --- | --- | --- |
| FR-001 | **Tạo và sửa cơ sở.** Chủ thương hiệu tạo và sửa cơ sở gồm tên, địa chỉ, SĐT, cả ba bắt buộc. Tên không trùng tên cơ sở khác (không phân biệt hoa thường, bỏ khoảng trắng đầu cuối; G-5). SĐT đúng định dạng số điện thoại Việt Nam. | (1) Given chưa có "Cơ sở Quận 1" When tạo với tên, địa chỉ, SĐT hợp lệ Then cơ sở xuất hiện trong danh sách, đang hoạt động. (2) Given đã có "Cơ sở Quận 1" When tạo " cơ sở quận 1 " Then bị từ chối với thông báo tên đã tồn tại, số cơ sở không đổi. (3) Given thiếu một trường When lưu Then bị từ chối, thông báo nêu đúng trường thiếu. (4) Given SĐT "0281234567" hoặc "0901234567" When lưu Then được chấp nhận. (5) Given SĐT "12345" hoặc "abcdefghij" When lưu Then bị từ chối với thông báo SĐT không hợp lệ. (6) Given cơ sở có SĐT X When đổi sang SĐT hợp lệ Y Then lần xem kế tiếp hiển thị Y. (7) Given cơ sở A và B When đổi tên A trùng tên B Then bị từ chối, A giữ tên cũ. (Tiêu chí (8) cũ chuyển sang F3-3.) |
| FR-002 | **Tạo và sửa dịch vụ.** Chủ thương hiệu tạo và sửa dịch vụ dùng chung toàn chuỗi: tên (bắt buộc, không trùng, không phân biệt hoa thường; G-5), mô tả ngắn (không bắt buộc), thời lượng thuộc {30, 60, 90, 120, 150, 180, 210, 240} phút (D3), giá là số nguyên dương VND cố định (D14). Giá trị mới có hiệu lực ngay (NFR-004). | (1) Given chưa có "Cắt tóc nam" When tạo với thời lượng 30, giá 100000 Then dịch vụ hiện "30 phút", "100.000 đ", giống nhau ở mọi cơ sở. (2) Given đã có "Cắt tóc nam" When tạo "cắt tóc nam" Then bị từ chối. (3) Given thời lượng 30 hoặc 240 When lưu Then được chấp nhận. (4) Given thời lượng 0, 15, 45, 270, -30, 60,5 hoặc để trống When lưu Then bị từ chối với thông báo thời lượng phải là bội số 30 phút, từ 30 đến 240. (5) Given giá 150000 When lưu Then hiển thị "150.000 đ". (6) Given giá 0, -1, 100000,5, "abc", "từ 200000" hoặc để trống When lưu Then bị từ chối. (7) Given S giá 100000 When đổi giá thành 120000 Then lưu thành công và danh sách dịch vụ (cả của khách) hiện 120.000 đ ở mọi cơ sở. (8) Given S dài 30 phút When đổi thành 60 phút Then lưu thành công và mốc bắt đầu khả dĩ (FR-014) tính theo 60 phút. (Phần "lịch đã đặt giữ giá và thời lượng cũ" chuyển sang F3-4.) |
| FR-003 | **Nhật ký dịch vụ.** Mọi thao tác tạo, sửa, ngừng, kích hoạt lại, xóa dịch vụ được ghi nhật ký: người thao tác, thời điểm, trường thay đổi, giá trị trước và sau (D12). Chỉ chủ thương hiệu xem được nhật ký. Không ai sửa hay xóa được nhật ký qua hệ thống. | (1) Given chủ thương hiệu U đổi giá S từ 100000 thành 120000 lúc 10:15 ngày 01/12/2026 When xem nhật ký của S Then có đúng một mục mới gồm U, "01/12/2026 10:15", "Giá", "100.000 đ", "120.000 đ". (2) Given S bị xóa When xem nhật ký Then các mục cũ của S vẫn còn và có thêm mục xóa. (3) Given quản lý cơ sở hoặc khách When mở nhật ký dịch vụ Then bị từ chối. (4) Given bất kỳ vai trò nào When sửa hoặc xóa một mục nhật ký Then bị từ chối. |
| FR-004 | **Tạo và sửa thợ.** Người có quyền (FR-016) tạo thợ với tên hiển thị (bắt buộc) thuộc đúng một cơ sở đang hoạt động, và sửa tên thợ. Thợ không có thông tin nào khác (D11). Cơ sở của thợ không đổi được sau khi tạo (A5). Tên không trùng giữa các thợ cùng cơ sở (không phân biệt hoa thường), kể cả thợ đang ngừng. | (1) Given B đang hoạt động When tạo "Minh" thuộc B Then "Minh" có trong danh sách thợ của B và không có ở cơ sở khác. (2) Given không chọn cơ sở, hoặc chọn cơ sở đang ngừng When lưu Then bị từ chối. (3) Given T thuộc B1 When thử đổi cơ sở của T sang B2 hoặc thêm B2 (kể cả gửi yêu cầu thẳng tới máy chủ) Then bị từ chối, T vẫn thuộc B1. (4) Given B có "Minh" When tạo hoặc đổi tên thợ khác của B thành "minh" Then bị từ chối. (5) Given B1 có "Minh" When tạo "Minh" ở B2 Then được chấp nhận. (6) Given "Minh" When đổi thành "Minh A" (không trùng trong cơ sở) Then lần xem kế tiếp hiện "Minh A" ở quản trị và danh sách cho khách. |
| FR-005 | **Gán dịch vụ cho thợ.** Người có quyền gán và bỏ gán dịch vụ cho thợ. Chỉ gán được dịch vụ đang hoạt động. Thợ chưa có dịch vụ nào thì không đủ điều kiện cho dịch vụ nào. | (1) Given T chưa gán "Uốn" When gán Then T đủ điều kiện cho "Uốn" tại cơ sở của T. (2) Given T đã gán "Uốn" When bỏ gán Then T không còn đủ điều kiện cho "Uốn". (3) Given "Nhuộm" đang ngừng When gán cho T Then bị từ chối. (Tiêu chí (4) cũ chuyển sang F3-3.) |
| FR-006 | **Ngừng hoạt động và kích hoạt lại** cơ sở, dịch vụ, thợ (ai được làm: FR-016). Thực thể đang ngừng không hiện cho khách và không tạo ra thợ đủ điều kiện (FR-015); dịch vụ đang ngừng không gán thêm được cho thợ. Mọi dữ liệu liên quan (thợ, giờ mở cửa, ca, ngoại lệ, ngày nghỉ, phần gán dịch vụ) được giữ nguyên và có lại tác dụng khi kích hoạt lại. Muốn chuyển thợ sang cơ sở khác thì ngừng thợ cũ và tạo thợ mới. | (1) Given B đang hoạt động When ngừng B Then danh sách dành cho khách không còn B; danh sách quản trị vẫn có B và cho biết B đang ngừng. (2) Given B đang ngừng When kích hoạt lại Then B hiện lại cho khách; thợ, giờ mở cửa, ca như trước. (3) Given S được gán cho T When ngừng S Then khách không còn thấy S và T không còn đủ điều kiện cho S. (4) Given S đang ngừng When kích hoạt lại Then S hiện lại cho khách và T đủ điều kiện lại mà không cần gán lại. (5) Given T đang hoạt động When ngừng T Then T không còn trong danh sách cho khách và không thuộc tập thợ đủ điều kiện nào. (6) Given T đang ngừng When kích hoạt lại Then dịch vụ được gán, mẫu tuần, ngoại lệ của T như trước. (Tiêu chí (7) cũ chuyển sang F3-3.) |
| FR-007 | **Xóa** cơ sở, dịch vụ, thợ chưa từng có lịch hẹn (D8); thực thể đã từng có lịch hẹn thì chỉ ngừng được. Không xóa được cơ sở còn thợ, kể cả thợ đang ngừng (D20). Xóa dịch vụ thì xóa luôn phần gán dịch vụ đó cho thợ. Xóa thợ thì xóa luôn phần gán dịch vụ, mẫu tuần, ngoại lệ, ngày nghỉ của thợ. Xóa cơ sở thì xóa luôn giờ mở cửa và ngày nghỉ của cơ sở. Trong F1 chưa có lịch hẹn nên mọi thực thể đều "chưa từng có lịch hẹn"; nhánh từ chối vì đã có lịch hẹn được kiểm ở F3 (F3-5). | (1) Given B không còn thợ When xóa B Then B không còn ở mọi danh sách, kể cả quản trị, cùng giờ mở cửa và ngày nghỉ của B. (2) Given B còn một thợ (đang hoạt động hoặc đang ngừng) When xóa B Then bị từ chối với thông báo phải xóa thợ trước; B không đổi. (3) Given S được gán cho T When xóa S Then S không còn ở mọi danh sách và T không còn gán S. (4) Given T có phần gán dịch vụ, mẫu tuần, ngoại lệ, ngày nghỉ When xóa T Then T và các dữ liệu đó không còn, và tên của T dùng lại được trong cơ sở. |

### Giờ mở cửa, ca làm, ngày nghỉ
| ID | Yêu cầu | Tiêu chí chấp nhận (Given/When/Then) |
| --- | --- | --- |
| FR-008 | **Giờ mở cửa.** Người có quyền đặt giờ mở cửa của cơ sở cho từng thứ (Thứ Hai đến Chủ Nhật). Mỗi thứ chọn một trong hai: đóng cửa, hoặc một khoảng liên tục [giờ mở, giờ đóng) với giờ mở sớm hơn giờ đóng, cả hai là mốc 30 phút, trong cùng ngày (D4, D6). Cơ sở chưa đặt giờ thì coi như đóng cửa mọi ngày. Thay đổi có hiệu lực ngay cho mọi ngày từ hôm nay (D16). Thay đổi bị chặn nếu có ca (mẫu tuần, hoặc ngoại lệ từ hôm nay trở đi) của thợ thuộc cơ sở nằm ngoài giờ mới; khi đó hệ thống liệt kê tất cả các ca cần sửa trong một thông báo (D19, G-6). | (1) Given B When đặt Thứ Hai 08:00-20:00, Chủ Nhật đóng cửa Then mọi Thứ Hai và Chủ Nhật không có ngày nghỉ riêng hiện đúng như vậy. (2) Given giờ mở 20:00, đóng 08:00 When lưu Then bị từ chối. (3) Given giờ mở 08:15 hoặc đóng 20:45 When lưu Then bị từ chối. (4) Given thử nhập hai khoảng 08:00-12:00 và 13:00-20:00 cho cùng một thứ When lưu Then bị từ chối. (5) Given B vừa tạo, chưa đặt giờ When tính thời gian khả dụng của mọi thợ của B cho bất kỳ ngày nào Then kết quả rỗng. (6) Given B mở Thứ Hai 08:00-20:00, mẫu tuần Thứ Hai của T có ca 08:00-12:00 When đổi Thứ Hai thành 09:00-20:00 Then bị chặn, thông báo liệt kê "T, Thứ Hai, 08:00-12:00", giờ mở cửa giữ nguyên. (7) Given như (6) nhưng T đã sửa ca thành 09:00-12:00 When đổi lại Then lưu thành công. (8) Given T có ngoại lệ Thứ Hai 14/12/2026 ca 19:00-20:00 When đổi giờ đóng Thứ Hai của B thành 19:00 Then bị chặn, thông báo liệt kê ngoại lệ đó. (9) Given hai thợ T1, T2 cùng có ca vướng giờ mới When đổi giờ Then một thông báo liệt kê ca của cả T1 và T2. |
| FR-009 | **Mẫu tuần và ngoại lệ ca.** Người có quyền khai báo mẫu tuần cho thợ: mỗi thứ có thể không có ca hoặc có một hay nhiều ca. Mẫu tuần áp cho mọi ngày từ hôm nay không có ngoại lệ, có hiệu lực ngay (D2, D16). Người có quyền khai báo ngoại lệ cho một ngày cụ thể (từ hôm nay trở đi; sửa sau G1, B-27: tới hôm nay + 365 ngày): một hay nhiều ca, thay toàn bộ ca của mẫu tuần ngày đó (D21). Ngoại lệ phải có ít nhất một ca; ngày thợ không làm thì khai báo bằng ngày nghỉ (FR-011). Xóa ngoại lệ thì ngày đó quay về mẫu tuần. Thợ chưa có mẫu tuần thì không có ca. | (1) Given T có mẫu Thứ Ba 09:00-12:00 và 13:00-18:00 When xem lịch làm việc của T cho 4 Thứ Ba kế tiếp (không có ngoại lệ) Then mỗi Thứ Ba hiện đúng hai ca đó. (2) Given T có mẫu Thứ Ba 09:00-18:00 When khai báo ngoại lệ ngày 08/12/2026 (Thứ Ba) là 13:00-18:00 Then ca của T ngày 08/12/2026 là 13:00-18:00, Thứ Ba 15/12/2026 vẫn 09:00-18:00. (3) Given ngoại lệ đó When xóa Then ngày 08/12/2026 trở về 09:00-18:00. (4) Given thử lưu ngoại lệ không có ca nào When lưu Then bị từ chối. (5) Given thợ T mới tạo, chưa có mẫu tuần When tính thời gian khả dụng của T cho bất kỳ ngày nào Then kết quả rỗng. |
| FR-010 | **Ràng buộc của ca.** Mọi ca (trong mẫu tuần hoặc ngoại lệ) có dạng [bắt đầu, kết thúc), bắt đầu sớm hơn kết thúc, cả hai là mốc 30 phút, trong cùng ngày (D4). Các ca của cùng một thợ trong cùng một ngày không chồng lấn; hai ca nối đuôi không tính là chồng lấn. Mỗi ca nằm trọn trong giờ mở cửa của cơ sở (ca mẫu tuần so với giờ của thứ đó, ca ngoại lệ so với giờ của ngày đó); ca vi phạm bị từ chối khi lưu (D5). | (1) Given ca 17:00-09:00 hoặc 09:15-12:00 When lưu Then bị từ chối. (2) Given mẫu Thứ Hai của T có 09:00-12:00 When thêm 11:00-15:00 vào Thứ Hai Then bị từ chối với thông báo trùng ca. (3) Given 09:00-12:00 When thêm 12:00-15:00 Then được chấp nhận. (4) Given B mở Thứ Hai 08:00-20:00 When khai báo cho thợ của B ca 07:00-12:00 Thứ Hai (mẫu tuần hoặc ngoại lệ) Then bị từ chối, thông báo nêu giờ mở cửa 08:00-20:00. (5) Given B đóng cửa Chủ Nhật When khai báo ca Chủ Nhật Then bị từ chối. |
| FR-011 | **Ngày nghỉ.** Người có quyền khai báo cơ sở nghỉ cả ngày (lý do không bắt buộc; G-9) hoặc thợ nghỉ cả ngày, cho một hoặc nhiều ngày liên tiếp (D7). Ngày nghỉ khai riêng từng cơ sở, từng thợ. Ngày nghỉ được ưu tiên hơn giờ mở cửa, mẫu tuần và ngoại lệ. Ngày nghỉ và ngoại lệ ca chỉ thêm, sửa, xóa được cho hôm nay trở đi (sửa sau G1, B-27: thêm, sửa chỉ tới hôm nay + 365 ngày; xóa không áp cận trên). | (1) Given B mở Thứ Hai 08:00-20:00, T có ca Thứ Hai When khai báo B nghỉ 07/12/2026 Then thời gian khả dụng của mọi thợ của B ngày 07/12/2026 rỗng, ngày 14/12/2026 không đổi, cơ sở khác không bị ảnh hưởng. (2) Given ngày nghỉ đó When xóa Then thời gian khả dụng ngày 07/12/2026 trở về như trước. (3) Given T có ca ngày 08/12 và 09/12/2026 When khai báo T nghỉ 08/12-09/12/2026 Then thời gian khả dụng của T hai ngày đó rỗng, thợ khác cùng cơ sở không đổi. (4) Given hôm nay là 10/12/2026 When thêm, sửa hoặc xóa ngày nghỉ hay ngoại lệ của ngày 09/12/2026 Then bị từ chối. (sửa sau G1, TĐ-4: khoảng nghỉ đang diễn ra, ví dụ 08/12-12/12/2026, vẫn sửa được phần từ hôm nay trở đi mà giữ nguyên ngày bắt đầu 08/12; lý do (ghi chú) của cả khoảng được đổi, các ngày đã qua và lịch của chúng không đổi; ngày kết thúc mới không được trước hôm nay, xem "Thay đổi sau G1") |
| FR-012 | **Xem lịch làm việc theo tuần.** Người có quyền xem lịch tuần của từng thợ và của cả cơ sở: ca (đã áp ngoại lệ), ngày thợ nghỉ, ngày cơ sở nghỉ; xem được tới ít nhất hết ngày thứ 30 tính từ hôm nay (A4). | (1) Given B có 3 thợ đã khai báo mẫu tuần, ngoại lệ, ngày nghỉ When xem lịch tuần của B Then từng ngày, từng thợ hiện đúng ca và ngày nghỉ đã nhập. (2) Given đang xem tuần hiện tại When chuyển sang các tuần kế tiếp Then xem được ít nhất tới hết ngày thứ 30. |

### Bảo vệ lịch hẹn đã đặt
| ID | Yêu cầu | Tiêu chí chấp nhận |
| --- | --- | --- |
| FR-013 | **Chặn thay đổi ảnh hưởng lịch hẹn tương lai. Chuyển sang F3.** Không phải yêu cầu của F1; số 13 không dùng lại. | Xem mục "Ghi chú chuyển cho F3", F3-2. |

### Dữ liệu cung cấp cho F3/F4
| ID | Yêu cầu | Tiêu chí chấp nhận (Given/When/Then) |
| --- | --- | --- |
| FR-014 | **Thời gian khả dụng và mốc bắt đầu khả dĩ.** Hệ thống tính được thời gian khả dụng của một thợ trong một ngày (theo định nghĩa). Mốc t là khả dĩ theo danh mục cho thợ T, dịch vụ S, ngày D khi: t là mốc 30 phút, T đủ điều kiện cho S, và [t, t + thời lượng hiện tại của S) nằm trọn trong một đoạn liên tục của thời gian khả dụng của T ngày D (hai ca nối đuôi tính là liên tục). F3 còn phải trừ lịch hẹn đã có và áp cửa sổ đặt (A4). | (1) Given B mở 08:00-20:00 ngày D, T có ca 08:00-12:00 và 13:00-20:00 ngày D, không có ngày nghỉ When tính thời gian khả dụng Then kết quả là 08:00-12:00 và 13:00-20:00. (2) Given T có ngoại lệ ngày D 14:00-18:00 When tính Then là 14:00-18:00. (3) Given B nghỉ ngày D, hoặc T nghỉ ngày D, hoặc T đang ngừng When tính Then kết quả rỗng. (4) Given khả dụng 08:00-12:00, S dài 60 phút When liệt kê mốc khả dĩ Then là 08:00, 08:30, ..., 11:00 (7 mốc), không có 11:30. (5) Given khả dụng 08:00-10:00 và 10:00-12:00 (hai ca nối đuôi), S dài 60 phút When liệt kê Then có 09:30. (6) Given khả dụng 08:00-12:00 và 13:00-20:00, S dài 90 phút When liệt kê Then không có 11:00 và 11:30. |
| FR-015 | **Thợ đủ điều kiện và danh sách dành cho khách.** Hệ thống xác định tập thợ đủ điều kiện cho dịch vụ S tại cơ sở B, để F3 hỗ trợ "thợ bất kỳ" (F3 chọn một thợ cụ thể trong tập này, D18). Danh sách dành cho khách chỉ gồm: cơ sở đang hoạt động; dịch vụ đang hoạt động có ít nhất một thợ đủ điều kiện tại cơ sở đó; thợ đủ điều kiện. | (1) Given B có T1 (gán S), T2 (gán S, đang ngừng), T3 (không gán S), và T4 thuộc B2 (gán S) When lấy tập thợ đủ điều kiện cho S tại B Then kết quả đúng bằng {T1}. (2) Given B đang hoạt động, S đang hoạt động nhưng không thợ nào của B gán S When lấy danh sách dịch vụ cho khách của B Then không có S. |

### Quyền truy cập
| ID | Yêu cầu | Tiêu chí chấp nhận (Given/When/Then) |
| --- | --- | --- |
| FR-016 | **Phân quyền.** Mọi thao tác ghi trong F1 chỉ dành cho người dùng có vai trò do F2 cung cấp, theo ma trận quyền bên dưới (D1, G-11). Mỗi quản lý cơ sở phụ trách đúng một cơ sở và chỉ thao tác trên dữ liệu của cơ sở đó. Khách (không đăng nhập) chỉ đọc được danh sách dành cho khách (FR-015) và thông tin công khai: tên, địa chỉ, SĐT cơ sở; tên, mô tả, thời lượng, giá dịch vụ; tên hiển thị thợ. Khách không thấy lý do nghỉ, trạng thái ngừng, nhật ký hay dữ liệu nội bộ khác. | (1) Given quản lý của B1 When khai báo ca, ngày nghỉ, gán dịch vụ hoặc đổi giờ mở cửa cho B2 hay thợ của B2 (kể cả gửi yêu cầu thẳng tới máy chủ) Then bị từ chối, dữ liệu B2 không đổi. (2) Given quản lý cơ sở When tạo, sửa, ngừng, xóa cơ sở hoặc dịch vụ, hay đổi giá Then bị từ chối. (3) Given người chưa đăng nhập When thực hiện bất kỳ thao tác ghi nào Then bị từ chối. (4) Given chủ thương hiệu When khai báo ca cho thợ của B1 và B2 Then cả hai được chấp nhận. (5) Given B nghỉ ngày D với lý do "sửa điện" When khách xem bất kỳ trang hoặc dữ liệu nào khách truy cập được Then không có chuỗi "sửa điện". |

#### Ma trận quyền (D1)
| Thao tác | Chủ thương hiệu | Quản lý cơ sở | Khách |
| --- | --- | --- | --- |
| Tạo, sửa, ngừng, kích hoạt lại, xóa cơ sở | Có | Không | Không |
| Tạo, sửa (gồm giá, thời lượng), ngừng, kích hoạt lại, xóa dịch vụ | Có | Không | Không |
| Xem nhật ký dịch vụ | Có | Không | Không |
| Xem danh sách dịch vụ toàn chuỗi (để gán cho thợ) | Có | Có (G-11) | Chỉ danh sách dành cho khách |
| Tạo, sửa tên, ngừng, kích hoạt lại, xóa thợ | Có, mọi cơ sở | Có, cơ sở mình | Không |
| Gán, bỏ gán dịch vụ cho thợ | Có, mọi cơ sở | Có, cơ sở mình | Không |
| Đặt giờ mở cửa | Có, mọi cơ sở | Có, cơ sở mình | Không |
| Mẫu tuần, ngoại lệ ca | Có, mọi cơ sở | Có, cơ sở mình | Không |
| Ngày nghỉ cơ sở, ngày nghỉ thợ | Có, mọi cơ sở | Có, cơ sở mình | Không |
| Xem cơ sở, thợ, lịch làm việc | Mọi cơ sở | Cơ sở mình | Chỉ thông tin công khai |

## Yêu cầu phi chức năng
| ID | Yêu cầu | Tiêu chí đo kiểm |
| --- | --- | --- |
| NFR-001 | **Ngôn ngữ và định dạng.** Toàn bộ giao diện, nhãn, thông báo lỗi của F1 bằng tiếng Việt (A7). Giờ dạng 24 giờ HH:mm, ngày dạng dd/mm/yyyy, giá VND có dấu chấm ngăn hàng nghìn kèm "đ". | (1) Rà mọi màn hình và thông báo lỗi của F1: không có chuỗi hiển thị bằng ngôn ngữ khác (trừ dữ liệu người dùng nhập). (2) Given giá 1500000, giờ 13:30, ngày 2026-12-07 When hiển thị Then là "1.500.000 đ", "13:30", "07/12/2026". |
| NFR-002 | **Kiểm ở máy chủ.** Mọi ràng buộc dữ liệu và quyền trong F1 được kiểm ở máy chủ, không chỉ ở giao diện (POLICIES P2). | Với mỗi ràng buộc trong FR-001 đến FR-016 (trừ FR-013 đã chuyển sang F3), gửi yêu cầu vi phạm thẳng tới máy chủ (bỏ qua giao diện): 100% bị từ chối, dữ liệu không đổi. |
| NFR-003 | **Múi giờ.** Mọi ngày giờ trong F1 hiểu theo giờ Việt Nam (UTC+7), không phụ thuộc múi giờ thiết bị người xem (D10). | (1) Given ca 09:00-17:00 ngày 08/12/2026 When xem từ thiết bị đặt múi giờ UTC và từ thiết bị đặt UTC+7 Then cả hai hiện 09:00-17:00 ngày 08/12/2026. (2) Given lúc 23:30 UTC ngày 09/12/2026 (06:30 ngày 10/12 giờ Việt Nam) When kiểm quy tắc "hôm nay trở đi" của FR-011 Then "hôm nay" là 10/12/2026. |
| NFR-004 | **Hiệu lực ngay.** Thay đổi lưu thành công được phản ánh ngay ở lần đọc kế tiếp (quản trị, danh sách cho khách, thời gian khả dụng). | Given lưu thành công thay đổi X When đọc lại ngay Then thấy X, không cần khởi động lại hay chờ. |
| NFR-005 | **Hiệu năng.** Ở quy mô A1, 95% yêu cầu của F1 hoàn tất dưới 1 giây ở máy chủ (D13). Áp cho: đọc danh mục; tính thời gian khả dụng hoặc mốc khả dĩ của mọi thợ một cơ sở cho 30 ngày; lưu thay đổi, gồm cả kiểm FR-008 (ca vướng giờ mới). | Trên staging với dữ liệu mẫu theo A1 (3 cơ sở, 4 thợ/cơ sở, mỗi thợ có mẫu tuần và một số ngoại lệ, ngày nghỉ trong 30 ngày): đo 100 lần mỗi loại yêu cầu, p95 dưới 1 giây. |
| NFR-006 | **Tối thiểu hóa dữ liệu cá nhân.** Thợ chỉ có tên hiển thị (D11); F1 không lưu dữ liệu khách. | Rà mô hình dữ liệu ở G2 và dữ liệu thật ở G4: thợ không có trường cá nhân nào khác; không có trường dữ liệu khách nào do F1 tạo. (Yêu cầu không hiện SĐT khách trên màn hình chặn chuyển sang F3-7.) |
| NFR-007 | **Nhất quán khi ghi đồng thời.** Hai thao tác cùng lúc dẫn tới vi phạm ràng buộc thì nhiều nhất một thao tác thành công. Ví dụ: hai ca chồng lấn cho cùng thợ, hai thợ trùng tên trong cùng cơ sở, đổi giờ mở cửa cùng lúc với thêm ca vướng giờ mới. | (1) Given hai yêu cầu đồng thời thêm 09:00-12:00 và 11:00-14:00 vào mẫu Thứ Hai của T When gửi cùng lúc (lặp 50 lần) Then không có lần nào cả hai được lưu. (2) Đã chuyển sang F3 (F3-6). |
| NFR-008 | **Phát hành cùng F2.** F1 không được triển khai lên môi trường truy cập công khai trước khi F2 sẵn sàng (D17). | Ở G5 của F1: kế hoạch phát hành gộp với F2, hoặc chỉ triển khai dev/staging không truy cập công khai. |

## Câu hỏi mở
Không còn câu hỏi mở. Các điểm nhỏ đã chọn phương án đơn giản nhất và ghi ở bảng "Giả định do BA chọn" để chủ dự án duyệt cùng G1.

## Rủi ro
- **R1 (cao) Quy tắc thời gian khả dụng và mốc khả dĩ (FR-014) là nền của khung giờ trống ở F3.** Hiểu sai sẽ hiện giờ không có thợ hoặc gây đặt trùng. Giảm thiểu: test theo các ví dụ số ở G4 và test lại ở F3.
- **R2:** chuyển sang F3 (F3-9).
- **R3:** chuyển sang F3 (F3-9).
- **R4 (trung bình) Mô hình mẫu tuần cộng ngoại lệ (D2, D21) khó đổi sau khi có dữ liệu.** Đã chốt; không mở lại nếu không quay về G1.
- **R5 (thấp) Tên hiển thị của thợ là dữ liệu cá nhân của nhân viên** theo Nghị định 13/2023/NĐ-CP. Giảm thiểu: NFR-006, chỉ lưu tên hiển thị; đưa vào threat model ở P2. (Phần R5 cũ về tên khách trên màn hình chặn chuyển sang F3-9.)
- **R6 (thấp) Nhập liệu ban đầu bằng tay** (3 cơ sở, khoảng 11 thợ). Giảm thiểu: đối chiếu với sổ tay qua lịch tuần (FR-012) trước khi mở cho khách.
- **R7 (thấp) Danh mục nhập ở F1 sẽ được F3 dùng mà không qua chuyển đổi.** Nếu F3 cần thêm thuộc tính hoặc ràng buộc danh mục (ví dụ để chặn thay đổi), có thể phải sửa F1. Giảm thiểu: P2 đọc mục "Ghi chú chuyển cho F3" khi thiết kế mô hình danh mục.

## Ghi chú chuyển cho P2 (không phải yêu cầu)
- Quy tắc chính xác cho định dạng SĐT Việt Nam (FR-001 chỉ bắt buộc các ví dụ đúng/sai đã nêu).
- Độ dài tối đa của tên, địa chỉ, mô tả.
- Cơ chế bảo đảm NFR-007 (khóa, giao dịch...).
- FR-007 cần biết một thực thể "từng có lịch hẹn" hay chưa. Trong F1 luôn là "chưa"; thiết kế chỉ cần để F3 bổ sung được điều kiện này mà không phải sửa lại F1.
- Thời gian lưu nhật ký (G-3).
- Giao diện: đánh dấu ngày có ngoại lệ trên lịch tuần; cách trình bày danh sách ca vướng khi đổi giờ mở cửa (gợi ý sắp theo thợ rồi theo thời gian).

## Ghi chú chuyển cho F3 (không phải yêu cầu của F1)
Phần này giữ lại nội dung đã chuyển khỏi F1 để spec F3 dùng làm đầu vào. Nội dung chưa được duyệt như yêu cầu; spec F3 sẽ viết lại thành yêu cầu có ID và qua G1 của F3.

### F3-1. Định nghĩa
- **Lịch hẹn:** thuộc tính dùng cho quy tắc chặn: cơ sở B, dịch vụ S, thợ T (luôn có, D18), giờ bắt đầu t, thời lượng đã lưu d (D9), trạng thái.
- **Trạng thái (G-2 cũ):** F4 định nghĩa trạng thái lịch hẹn, trong đó có "đã hủy"; quy tắc chặn chỉ cần phân biệt đã hủy và chưa hủy.
- **Lịch hẹn tương lai:** chưa bị hủy và kết thúc (t + d) sau hiện tại. Lịch đang diễn ra cũng tính (D22).
- **Lịch hẹn hợp lệ theo danh mục:** B, S, T đều đang hoạt động; T thuộc B và được gán S; [t, t + d) nằm trọn trong một đoạn liên tục của thời gian khả dụng của T ngày đó. Hai ca nối đuôi được coi là một đoạn liên tục.
- **Lịch hẹn bị ảnh hưởng bởi thay đổi C:** lịch hẹn tương lai hợp lệ theo danh mục trước C nhưng không còn hợp lệ nếu áp C. Lịch vốn đã không hợp lệ trước C (ví dụ quản lý nhập ngoài giờ ở F4) không tính.

### F3-2. Quy tắc chặn (FR-013 cũ của F1, D15)
Trước khi lưu một thay đổi danh mục C thuộc loại "Có thể chặn" ở bảng dưới, hệ thống xác định các lịch hẹn bị ảnh hưởng bởi C. Có ít nhất một lịch thì chặn: không lưu phần nào của C và hiển thị danh sách lịch bị ảnh hưởng (ngày, giờ bắt đầu, cơ sở, thợ, dịch vụ, tên khách). Không có thì lưu. Thay đổi loại "Không chặn" luôn được lưu nếu hợp lệ. Hệ thống không bao giờ tự sửa, hủy hay dời lịch hẹn.

Tiêu chí đã soạn:
1. Given T có lịch hẹn L 10:00-10:30 ngày 08/12/2026, chưa hủy When khai báo T nghỉ 08/12/2026 Then bị chặn, ngày nghỉ không được tạo, thông báo liệt kê L, L không đổi.
2. Given L đã bị hủy ở F4 When khai báo lại Then lưu thành công.
3. Given lịch hẹn duy nhất của T đã kết thúc trước hiện tại When ngừng T Then lưu thành công.
4. Given T có lịch hẹn 10:00-10:30 hôm nay và hiện tại là 10:10 When ngừng T Then bị chặn (D22).
5. Với mỗi dòng của bảng phân loại: Given dữ liệu có đúng một lịch hẹn tương lai thuộc cột "Lịch bị ảnh hưởng" và một lịch không thuộc When thực hiện thay đổi Then với dòng "Có thể chặn": bị chặn và danh sách gồm đúng lịch thuộc cột đó; khi bỏ lịch đó thì lưu thành công. Với dòng "Không chặn": lưu thành công.

#### Bảng phân loại thay đổi
| Thay đổi | Phân loại | Lịch bị ảnh hưởng (lịch hẹn tương lai, hợp lệ theo danh mục trước thay đổi) |
| --- | --- | --- |
| Ngừng hoạt động cơ sở B | Có thể chặn | Mọi lịch tại B |
| Ngừng cung cấp dịch vụ S | Có thể chặn | Mọi lịch dùng S, ở mọi cơ sở |
| Ngừng hoạt động thợ T | Có thể chặn | Mọi lịch của T |
| Xóa cơ sở, dịch vụ, thợ | Không cần kiểm | Không có: FR-007 chỉ cho xóa khi chưa từng có lịch hẹn |
| Bỏ gán dịch vụ S khỏi thợ T | Có thể chặn | Lịch của T dùng S |
| Đổi giờ mở cửa thứ X của B (thu hẹp, hoặc chuyển sang đóng cửa) | Có thể chặn (cộng thêm điều kiện ca ở FR-008) | Lịch tại B vào thứ X, trừ ngày B nghỉ, mà [t, t + d) không còn nằm trọn trong giờ mở cửa mới |
| Đổi mẫu tuần thứ X của T (bớt, rút ngắn, dời ca) | Có thể chặn | Lịch của T vào thứ X, trừ ngày có ngoại lệ hoặc ngày nghỉ, mà [t, t + d) không còn nằm trọn trong một đoạn liên tục của các ca mới |
| Thêm, sửa ngoại lệ ngày D của T | Có thể chặn | Lịch của T ngày D không còn nằm trọn trong một đoạn liên tục của các ca ngoại lệ mới |
| Xóa ngoại lệ ngày D của T | Có thể chặn | Lịch của T ngày D không còn nằm trọn trong một đoạn liên tục của các ca mẫu tuần |
| Thêm ngày nghỉ cho B | Có thể chặn | Mọi lịch tại B trong các ngày đó |
| Thêm ngày nghỉ cho T | Có thể chặn | Mọi lịch của T trong các ngày đó |
| Đổi giá dịch vụ | Không chặn | Không có: lịch đã đặt giữ giá lúc đặt (D9) |
| Đổi thời lượng dịch vụ | Không chặn | Không có: lịch đã đặt giữ thời lượng lúc đặt (D9) nên [t, t + d) của lịch cũ không đổi; thời lượng mới chỉ áp cho lịch tạo sau |
| Đổi tên, mô tả dịch vụ; tên, địa chỉ, SĐT cơ sở; tên thợ | Không chặn | Không có |
| Thêm cơ sở, dịch vụ, thợ; gán thêm dịch vụ; kích hoạt lại; mở rộng giờ mở cửa hoặc ca; xóa ngày nghỉ | Không chặn | Không có: các thay đổi này chỉ làm tăng khả năng phục vụ |

"Có thể chặn" nghĩa là chỉ chặn khi thực sự có lịch bị ảnh hưởng. Ví dụ rút giờ đóng cửa Thứ Hai từ 20:00 xuống 19:00 mà không có lịch nào kéo dài quá 19:00 vào các Thứ Hai tới (và không có ca nào vượt 19:00, FR-008) thì lưu bình thường.

### F3-3. Tiêu chí liên quan quy tắc chặn đã gỡ khỏi các FR của F1
- Từ FR-001 (8) cũ: Given B có lịch hẹn tương lai When đổi địa chỉ B Then lưu thành công.
- Từ FR-005 (4) cũ: Given T có lịch hẹn tương lai "Uốn" When bỏ gán "Uốn" Then bị chặn.
- Từ FR-006 (7) cũ: Given T có lịch hẹn tương lai When ngừng T Then bị chặn. Các tiêu chí ngừng thành công ở FR-006 (1), (3), (5) khi đã có lịch hẹn cần thêm điều kiện "không có lịch hẹn tương lai".
- Mệnh đề "tuân theo quy tắc chặn" đã gỡ khỏi các FR sau: ngừng hoạt động (FR-006), bỏ gán dịch vụ (FR-005), đổi giờ mở cửa (FR-008), thêm/sửa mẫu tuần và thêm/sửa/xóa ngoại lệ (FR-009), thêm ngày nghỉ (FR-011). Mệnh đề "không bao giờ bị chặn" đã gỡ khỏi các FR: sửa cơ sở (FR-001), sửa dịch vụ (FR-002), sửa tên thợ (FR-004), gán thêm dịch vụ (FR-005), kích hoạt lại và xóa ngày nghỉ (FR-006, FR-011). Bảng phân loại ở F3-2 đã thể hiện đủ.

### F3-4. Giữ giá và thời lượng lúc đặt (D9; từ FR-002 (7)-(8) cũ)
- Given S giá 100000, có lịch hẹn L đặt với giá 100000 When đổi giá S thành 120000 Then L vẫn ghi 100.000 đ.
- Given S dài 30 phút, có lịch hẹn L 09:00 dài 30 phút When đổi S thành 60 phút Then L vẫn dài 30 phút, kết thúc 09:30.

### F3-5. Từ chối xóa thực thể đã từng có lịch hẹn (D8; từ FR-005, FR-011, FR-019 cũ)
- Given B có một lịch hẹn đã hủy When xóa B Then bị từ chối với thông báo "chỉ có thể ngừng hoạt động".
- Given S từng có lịch hẹn (kể cả đã qua) When xóa S Then bị từ chối với thông báo "chỉ có thể ngừng cung cấp".
- Given T từng có lịch hẹn When xóa T Then bị từ chối với thông báo "chỉ có thể ngừng hoạt động".

### F3-6. Đồng thời giữa đặt lịch và thay đổi danh mục (NFR-007 (2) cũ, FR-032 trước đó)
Kiểm tra lịch bị ảnh hưởng và lưu thay đổi phải không tách rời: không có lịch hẹn mới nào tạo xen vào giữa mà trở thành lịch bị ảnh hưởng. Given đồng thời một yêu cầu tạo lịch hẹn cho T lúc 10:00 ngày D và một yêu cầu khai báo T nghỉ ngày D When gửi cùng lúc (lặp 50 lần) Then không có lần nào cả hai cùng thành công.

### F3-7. Yêu cầu phi chức năng liên quan
- Danh sách lịch bị ảnh hưởng chỉ hiện tên khách, không hiện SĐT (từ NFR-006 cũ).
- Lưu thay đổi danh mục gồm cả kiểm lịch bị ảnh hưởng vẫn trong ngưỡng p95 dưới 1 giây, với dữ liệu 30 lịch hẹn/ngày/cơ sở trong 30 ngày (từ NFR-005 cũ).

### F3-8. Giả định liên quan
- Từ G-6 cũ: đổi giờ mở cửa vướng cả ca (D19) lẫn lịch hẹn (D15) thì chỉ thông báo một lần, liệt kê cả hai danh sách.
- Từ G-12 cũ: danh sách lịch bị ảnh hưởng chỉ hiện cho người đang thao tác. Quản lý cơ sở chỉ thao tác trên cơ sở mình nên chỉ thấy lịch của cơ sở mình; chủ thương hiệu ngừng một dịch vụ thì thấy lịch ở mọi cơ sở.

### F3-9. Rủi ro liên quan
- R2 cũ (cao): quy tắc chặn chạm tới dữ liệu lịch hẹn của F3/F4; cần mô hình lịch hẹn (B, S, T, t, d, trạng thái) và kiểm ở G4 của F3, F4.
- R3 cũ (trung bình): chặn cứng (D15) có thể làm quản lý thao tác chậm: muốn thêm ngày nghỉ hay đổi giờ phải xử lý từng lịch ở F4 trước. Cần xem ở spec F4.
- R5 cũ (thấp): màn hình chặn hiện tên khách cho nhân viên; đây là dữ liệu cá nhân theo Nghị định 13/2023/NĐ-CP.

## Thay đổi sau G1
Văn bản đã duyệt G1 (2026-11-28) chỉ thêm chú thích tại chỗ "(sửa sau G1, B-n)" hoặc "(sửa sau G1, TĐ-n)" (TĐ-n dùng chung ID với "Thay đổi sau G2" của plan). Không đổi ID, không đổi trạng thái duyệt.

| ID | Ngày | Nội dung | Lý do | Nguồn | Yêu cầu bị ảnh hưởng |
| --- | --- | --- | --- | --- | --- |
| B-27 | 2026-12-01 | **Cận trên cho ngày: hôm nay + 365 ngày** (giờ Việt Nam, NFR-003). Áp khi thêm, sửa ngoại lệ ca, ngày cơ sở nghỉ, ngày thợ nghỉ (với khoảng ngày nghỉ: ngày cuối của khoảng); không áp khi xóa. Hôm nay + 365 được nhận; hôm nay + 366 bị từ chối với câu "Chỉ được chọn ngày trong vòng 365 ngày tới (đến {dd/mm/yyyy}). Hãy chọn lại ngày", trong đó {dd/mm/yyyy} là hôm nay + 365. Ví dụ hôm nay 01/12/2026: 01/12/2027 được nhận; 02/12/2027 bị từ chối, câu báo "đến 01/12/2027". | Ngăn dữ liệu lịch tương lai không giới hạn (rủi ro cạn tài nguyên do người nội bộ; review bảo mật T026) | `docs/reports/6-catalog/backlog.md` B-27; comment "APPROVED G1 amend F1 2026-11-30" trên issue #6 | G-8; FR-009; FR-011 (mô tả và tiêu chí (4)); NFR-001 (định dạng ngày trong câu báo); NFR-002 (kiểm ở máy chủ); NFR-003 (2) ("hôm nay" dùng cho cả cận trên) |
| TĐ-4 | 2026-12-01 | **Sửa khoảng nghỉ đang diễn ra.** Khi sửa một khoảng ngày nghỉ (cơ sở hoặc thợ), giữ nguyên ngày bắt đầu đang lưu thì được sửa kể cả khi ngày đó đã qua: phần từ hôm nay trở đi đổi theo, các ngày đã qua giữ nguyên. Đổi lý do (ghi chú, chỉ có ở ngày nghỉ cơ sở) áp cho cả khoảng, kể cả các ngày đã qua; ngày và lịch đã qua không đổi. Ngày kết thúc mới không được trước hôm nay; nếu vậy bị từ chối với câu "Ngày kết thúc nghỉ không thể trước hôm nay ({dd/mm/yyyy}). Muốn bỏ các ngày nghỉ từ hôm nay trở đi, hãy xóa ngày nghỉ này (các ngày đã qua được giữ lại)". Đổi ngày bắt đầu thì ngày mới phải từ hôm nay trở đi. Ví dụ hôm nay 10/12/2026, khoảng 08/12-12/12: sửa thành 08/12-15/12 được nhận; 08/12-09/12 bị từ chối; 09/12-15/12 bị từ chối | Quy tắc cũ chặn mọi lần sửa khoảng đang diễn ra vì ngày bắt đầu đã qua, kể cả khi chỉ đổi ngày cuối hay lý do | Review T027; ID dùng chung với plan TĐ-4; comment "APPROVED G1/G2 amend F1 2026-12-01" trên issue #6 | FR-011 (tiêu chí (4)); G-9 (lý do) |

## Bảng ánh xạ FR/NFR

### Lần 1: bản nháp 38 FR, 9 NFR sang 16 FR, 8 NFR
Mọi tiêu chí cũ đều nằm ở cột "Hiện tại". Có hai trường hợp đặc biệt: tiêu chí đánh dấu ngày có ngoại lệ (FR-026 cũ) đã chuyển sang "Ghi chú chuyển cho P2"; các tiêu chí phụ thuộc lịch hẹn đã chuyển sang "Ghi chú chuyển cho F3" ở lần 2.

| Nháp | Hiện tại | Ghi chú |
| --- | --- | --- |
| FR-001 Tạo cơ sở | FR-001 (1)-(3) | |
| FR-002 SĐT cơ sở | FR-001 (4)-(5) | Quy tắc chính xác ở Ghi chú P2 |
| FR-003 Sửa cơ sở | FR-001 (6)-(7) | |
| FR-004 Ngừng cơ sở | FR-006 (1)-(2) | "Nhãn Ngừng hoạt động" diễn đạt lại thành "cho biết đang ngừng" |
| FR-005 Xóa cơ sở | FR-007 (1)-(2); F3-5 | Nhánh từ chối vì đã có lịch hẹn ở F3-5 |
| FR-006 Tạo dịch vụ | FR-002 (1)-(2) | |
| FR-007 Thời lượng | FR-002 (3)-(4) | |
| FR-008 Giá | FR-002 (5)-(6) | |
| FR-009 Sửa dịch vụ, giữ giá/thời lượng | FR-002 (7)-(8); F3-4 | Phần lịch đã đặt ở F3-4 |
| FR-010 Ngừng dịch vụ | FR-006 (3)-(4) | |
| FR-011 Xóa dịch vụ | FR-007 (3); F3-5 | |
| FR-012 Nhật ký | FR-003 (1)-(4) | |
| FR-013 Tạo thợ | FR-004 (1)-(2) | |
| FR-014 Một cơ sở | FR-004 (3) | |
| FR-015 Tên thợ không trùng | FR-004 (4)-(5) | |
| FR-016 Gán dịch vụ | FR-005 (1)-(3) | |
| FR-017 Sửa tên thợ | FR-004 (6) | |
| FR-018 Ngừng thợ | FR-006 (5)-(6) | |
| FR-019 Xóa thợ | FR-007 (4); F3-5 | |
| FR-020 Giờ mở cửa | FR-008 (1)-(4) | |
| FR-021 Chưa đặt giờ thì đóng cửa | FR-008 (5) | |
| FR-022 Mẫu tuần | FR-009 (1); FR-010 (1) | |
| FR-023 Ngoại lệ | FR-009 (2)-(4) | |
| FR-024 Không chồng lấn | FR-010 (2)-(3) | |
| FR-025 Ca trong giờ mở cửa | FR-010 (4)-(5) | |
| FR-026 Lịch tuần | FR-012 (1)-(2) | Đánh dấu ngày có ngoại lệ ở Ghi chú P2 |
| FR-027 Cơ sở nghỉ | FR-011 (1)-(2) | |
| FR-028 Thợ nghỉ | FR-011 (3) | |
| FR-029 Không sửa ngày đã qua | FR-011 (4) | |
| FR-030 Quy tắc chặn | F3-2 | Chuyển sang F3 ở lần 2 |
| FR-031 Bảng phân loại | F3-2 | Chuyển sang F3 ở lần 2 |
| FR-032 Kiểm và lưu không tách rời | F3-6 | Qua NFR-007 (2) ở lần 1, chuyển sang F3 ở lần 2 |
| FR-033 Thời gian khả dụng | FR-014 (1)-(3) | |
| FR-034 Thợ đủ điều kiện | FR-015 (1) | |
| FR-035 Mốc khả dĩ | FR-014 (4)-(6) | |
| FR-036 Danh sách cho khách | FR-015 (2) | |
| FR-037 Phân quyền nhân viên | FR-016 (1)-(4) | |
| FR-038 Quyền của khách | FR-016 (5); FR-003 (3) | |
| NFR-001 Tiếng Việt | NFR-001 (1) | |
| NFR-002 Định dạng | NFR-001 (2) | |
| NFR-003 Kiểm ở máy chủ | NFR-002 | |
| NFR-004 Múi giờ | NFR-003 | |
| NFR-005 Hiệu lực ngay | NFR-004 | |
| NFR-006 Hiệu năng | NFR-005; F3-7 | Phần kiểm chặn và dữ liệu lịch hẹn mẫu ở F3-7 |
| NFR-007 Dữ liệu cá nhân | NFR-006; F3-7 | Phần màn hình chặn ở F3-7 |
| NFR-008 Ghi đồng thời | NFR-007 (1) | |
| NFR-009 Phát hành cùng F2 | NFR-008 | |

### Lần 2: chuyển cơ chế chặn theo lịch hẹn sang F3 (ID giữ nguyên, không đánh số lại)
| Mục | Thay đổi | Nơi giữ nội dung |
| --- | --- | --- |
| FR-001 | Bỏ tiêu chí (8) | F3-3 |
| FR-002 | Bỏ phần "lịch đã đặt giữ giá/thời lượng" khỏi mô tả và tiêu chí (7), (8); giữ phần "giá trị mới có hiệu lực ngay"; bỏ "không bị chặn" | F3-4, F3-3 |
| FR-004 | Bỏ "sửa tên không bị chặn" | F3-3 |
| FR-005 | Bỏ "bỏ gán tuân theo quy tắc chặn" và tiêu chí (4); tiêu chí (2) bỏ điều kiện "không có lịch hẹn tương lai" | F3-3 |
| FR-006 | Bỏ "ngừng tuân theo quy tắc chặn" và tiêu chí (7); tiêu chí (1), (3), (5) bỏ điều kiện "không có lịch hẹn tương lai" | F3-3 |
| FR-007 | Giữ quy tắc D8, D20; bỏ các tiêu chí từ chối vì đã có lịch hẹn (2), (5), (7) cũ; đánh số lại tiêu chí trong FR | F3-5 |
| FR-008 | Bỏ "tuân theo quy tắc chặn"; tiêu chí (7) bỏ điều kiện lịch hẹn; thêm tiêu chí (9) cho G-6 | F3-3, F3-8 |
| FR-009 | Bỏ "tuân theo quy tắc chặn" | F3-3 |
| FR-011 | Bỏ "thêm tuân theo quy tắc chặn; xóa không bị chặn" | F3-3 |
| FR-013 | Đánh dấu "Chuyển sang F3"; số 13 không dùng lại | F3-1, F3-2 |
| NFR-002 | Phạm vi kiểm loại trừ FR-013 | |
| NFR-005 | Bỏ phần kiểm chặn và dữ liệu lịch hẹn mẫu; thêm kiểm FR-008 | F3-7 |
| NFR-006 | Bỏ phần màn hình chặn không hiện SĐT khách | F3-7 |
| NFR-007 | Bỏ tiêu chí (2), ghi rõ đã chuyển | F3-6 |
| D8, D9, D15, D18, D22 | Thêm cột "Áp dụng ở" | |
| G-2, G-12 | Chuyển sang F3 | F3-1, F3-8 |
| G-6 | Chỉ còn phần liệt kê ca | F3-8 |
| R2, R3 | Chuyển sang F3 | F3-9 |
| R5 | Đổi nội dung sang dữ liệu thợ; phần tên khách chuyển sang F3 | F3-9 |
| R7 | Mới | |
| Định nghĩa | "Lịch hẹn tương lai", "hợp lệ theo danh mục", "bị ảnh hưởng" chuyển sang F3; giữ "lịch hẹn" (rút gọn) và "từng có lịch hẹn" | F3-1 |
| Ghi chú P2 | Bỏ "mô hình lịch hẹn tối thiểu"; thay bằng ghi chú về điều kiện "từng có lịch hẹn" của FR-007 | |

Từ G1 trở đi, ID cố định; yêu cầu bị bỏ hoặc chuyển đi thì đánh dấu, không dùng lại số.
