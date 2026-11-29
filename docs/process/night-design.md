# Thiết kế chế độ /night cho template Claude Code

Nov 29, 2026 · @Hữu Nguyên

## 1. Mục tiêu và nguyên tắc

`/night` cho agent làm tiếp một danh sách task đã được duyệt trong lúc chủ dự án ngủ, mà không nới các chốt chặn không đảo ngược được (merge, duyệt cổng, bí mật, deploy).

**Mục tiêu**

- Tận dụng 6 đến 8 giờ ban đêm cho các task thường, độc lập, đã có khuôn.
- Sáng dậy chỉ phải đọc một báo cáo và quyết định nhận hay bỏ, không phải dò từng commit.
- Một task hỏng không làm hỏng cả đêm và không để lại cây làm việc bẩn.

**Không nằm trong phạm vi**

- Không merge, không phê duyệt cổng G, không comment lên issue, không deploy.
- Không làm task nhạy cảm (khóa/giao dịch, auth, migration, CI). Những task này vẫn làm ban ngày, có review của người.

**Nguyên tắc thiết kế**

1. Nới theo mức đảo ngược được: việc chỉ chạm nhánh cục bộ thì nới, việc ra ngoài máy hoặc đổi quyền thì không.
2. Danh sách cho phép, không phải danh sách cấm: đêm chỉ chạy đúng những task đã duyệt trước khi ngủ.
3. Những quyết định cần tất định nằm ngoài agent: dừng, rollback, ngân sách, đánh dấu "đạt" do script làm, không do agent tự phán.
4. Mỗi task một phiên mới, một commit, một lần kiểm `check.sh --full`.
5. Để lại vết máy đọc được (trạng thái JSON) và một báo cáo sáng ngắn.
6. Hỏng thì cô lập và đi tiếp với task độc lập, trừ khi chạm chốt an toàn: khi đó dừng cả đêm.

## 2. Nguồn tham khảo và điều rút ra

Bốn ý tưởng lớn từ tài liệu Anthropic quyết định thiết kế: mỗi phiên làm một việc, trạng thái dạng JSON do bên ngoài giữ, chế độ quyền dùng danh sách cho phép tất định, và người kiểm độc lập với người viết.

| Nguồn | Điều rút ra | Áp vào thiết kế |
| --- | --- | --- |
| [Effective harnesses for long-running agents](https://anthropic.com/engineering/effective-harnesses-for-long-running-agents) | Mỗi phiên làm một tính năng. Danh sách tính năng dạng JSON, agent chỉ được lật trạng thái, vì JSON ít bị hỏng hơn Markdown. Đầu phiên đọc nhật ký và git log rồi chạy kiểm tra đầu-cuối để bắt lỗi phiên trước. Agent hay tuyên bố xong sớm nếu chỉ có unit test | `NIGHT-STATE.json` do script ghi; mỗi task một phiên `claude -p` mới; đầu phiên chạy `check.sh`; đánh dấu "đạt" chỉ sau khi script chạy `check.sh --full` xanh |
| [Permission modes](https://code.claude.com/docs/en/permission-modes) | Có 6 chế độ. `dontAsk` tự từ chối mọi thứ chưa được duyệt. `auto` dùng bộ phân loại; chặn force push, `git reset --hard`, `git clean`; cho push lên nhánh của repo hiện tại. Deny luôn chặn, ask luôn hỏi kể cả trong auto. Tương tác: sau 3 lần chặn liền hoặc 20 lần tổng thì hỏi lại. Chạy `-p`: không có ai để hỏi, hành động bị chặn không chạy và agent vẫn tiếp tục. `defaultMode: auto` trong settings của project bị bỏ qua | Đêm dùng `claude -p` với `dontAsk` và danh sách cho phép hẹp; không dựa vào việc hỏi người. Script phải tự phát hiện task bị chặn (vì `-p` không dừng) |
| [Configure auto mode](https://code.claude.com/docs/en/auto-mode-config) | `permissions.ask` và `deny` được xét trước bộ phân loại. Cấu hình `autoMode` chỉ được đọc từ `~/.claude/settings.json`, managed settings hoặc cờ `--settings`, không đọc từ settings trong repo để repo không tự cấp quyền cho mình. Ask rule dạng `Bash(git push *)` không bắt `git -C dir push` | Profile đêm đưa bằng `--settings` riêng. Chốt chặn push không chỉ dựa vào mẫu lệnh mà thêm hook `PreToolUse` kiểm toàn văn lệnh |
| Claude Code docs về permissions và hooks (chỉ đọc đoạn trích tìm kiếm) | Thứ tự xét deny, ask, allow; các mảng rule gộp qua các phạm vi nên allow ở file local không thắng ask ở file project. Hook `PreToolUse` có thể từ chối trước cả kiểm tra quyền; hook `PermissionDenied` ghi lại hành động bị chặn | Đây là lý do `git push` hiện bị ask không nới được bằng allow. Hook là nơi ghi nhật ký đêm |
| Anthropic về sandboxing và auto mode (chỉ đọc đoạn trích tìm kiếm) | Người dùng chấp nhận khoảng 93% prompt xin quyền, nên hỏi nhiều không đồng nghĩa an toàn hơn. Sandbox đặt ranh giới thư mục và mạng từ đầu thay vì hỏi từng lệnh | Chốt chặn phải tất định và đặt trước. Sandbox trên Windows chưa kiểm chứng, xem mục câu hỏi mở |
| [Harness design for long-running application development](https://www.anthropic.com/engineering/harness-design-long-running-apps) (chỉ đọc đoạn trích tìm kiếm) | Agent tự chấm bài mình thường dễ dãi. Người đánh giá tách riêng dễ chỉnh cho khắt khe hơn làm cho người viết tự phê bình | `/review` chạy reviewer độc lập sau mỗi task; cổng cuối là `check.sh --full` do script chạy, không phải lời agent |

Chỉ ba trang đầu đã được mở đầy đủ; các dòng còn lại dựa trên đoạn trích kết quả tìm kiếm nên cần đọc lại trước khi triển khai.

## 3. Rủi ro khi không ai giám sát

Chín rủi ro, mỗi rủi ro có ít nhất một chốt chặn nằm ngoài agent. Cột cuối cho biết chốt đó thuộc lớp nào trong ba lớp bảo vệ của template (L1 hướng dẫn, L2 quyền và hook, L3 luật trên GitHub).

| Rủi ro | Chốt chặn | Lớp |
| --- | --- | --- |
| Lệnh phá hủy trên máy (`git reset --hard`, `git clean`, xóa file) | Profile đêm deny các lệnh này cho agent. Rollback do script làm ở ranh giới task, sau khi đã lưu bản thử vào nhánh riêng | L2 |
| Đẩy mã sai ra ngoài (push lên `main`, force push) | Agent bị deny mọi dạng `git push`; chỉ script đẩy nhánh `night/*`. Ruleset trên GitHub chặn `main` dù có sai sót ở máy | L2, L3 |
| Lộ bí mật (`.env`, token trong commit hay log) | Deny đọc và ghi `.env*`; `check.sh` có bước quét bí mật; quy tắc logger không ghi nội dung lỗi Postgres | L2 |
| Tiêm lệnh qua nội dung ngoài (trang web, issue, README của gói) | Đêm cấm `WebFetch`, `WebSearch`, `gh`, `curl`, `wget`. Agent chỉ đọc file trong repo | L2 |
| Sửa luật chơi (`.claude/`, `.github/`, `docs/process/`) để tự cấp quyền | Deny ghi vào các thư mục này; script so sánh hash các file luật trước và sau mỗi task, khác là dừng cả đêm | L2 |
| Trôi hướng nhiều task (sai ở task 1 lan sang task 2) | Mỗi task một phiên mới; `check.sh --full` xanh mới sang task sau; chỉ task độc lập; làm trên nhánh `night/*` tách riêng | Quy trình |
| Agent tuyên bố xong khi chưa xong | Trạng thái "đạt" chỉ do script đặt sau `check.sh --full` và `/review` không còn mục "phải sửa" | Quy trình |
| Kẹt hoặc ngốn hạn mức vô ích | Timeout mỗi task, số task tối đa, tổng giờ, file `.night-stop`, hai task hỏng liền thì dừng cả đêm | Script |
| Máy ngủ, Docker tắt, mất điện giữa đêm | Tiền kiểm điều kiện vào; script đọc được lại trạng thái để chạy tiếp, không làm lại task đã đạt | Script |

Rủi ro còn lại sau các chốt này nằm ở mục 11.

## 4. Kiến trúc: tám thành phần

Điểm cốt lõi: **agent chỉ viết code cho một task; mọi thứ quyết định dừng, đi tiếp, rollback và đánh dấu đạt do một script tất định điều khiển**. Script (driver) là một file PowerShell của chủ dự án, không chịu quyền hạn của agent, nên có thể làm những việc mà agent bị cấm (rollback, push nhánh `night/*`).

| Thành phần | Vai trò | Ai chạy | Vị trí |
| --- | --- | --- | --- |
| Skill `plan-night` | Đọc `tasks.md`, lọc task đủ điều kiện, sắp thứ tự, ghi kế hoạch đêm. Chỉ đọc, không sửa code | Agent, ban ngày, có chủ dự án | `.claude/skills/plan-night/` |
| `NIGHT-PLAN.md` và `NIGHT-PLAN.json` | Danh sách task đã được duyệt, thứ tự, lý do loại task khác. Chủ dự án sửa rồi duyệt | Chủ dự án | `docs/reports/<feature>/` |
| Lệnh `/night` | Kiểm điều kiện vào, in câu lệnh khởi động script cho chủ dự án chạy. Không tự chạy đêm | Chủ dự án gõ | `.claude/commands/night.md` |
| Driver `night.ps1` | Vòng lặp: với mỗi task gọi một `claude -p`, đặt timeout, chạy `check.sh --full`, ghi trạng thái, rollback, push `night/*`, tạo báo cáo | Script | `scripts/night.ps1` |
| Profile quyền `night.settings.json` | Chế độ `dontAsk`, allowlist hẹp, danh sách deny. Truyền bằng `--settings` | Driver | `.claude/night.settings.json` |
| Hook ghi nhật ký | `PreToolUse` kiểm toàn văn lệnh git; ghi mọi hành động bị từ chối vào `NIGHT-LOG` | Claude Code | `.claude/hooks/` |
| `NIGHT-STATE.json` | Trạng thái từng task: `pending`, `running`, `passed`, `failed`, `blocked`; SHA trước và sau; số lần thử. Chỉ driver ghi, agent chỉ đọc | Driver | `.night/ (không commit)` |
| `NIGHT-<ngày>.md` | Báo cáo sáng sinh từ trạng thái và nhật ký | Driver | `docs/reports/<feature>/` |

Mỗi task, agent nhận một prompt cố định do driver sinh từ một mẫu: đọc `NIGHT-STATE.json` và `git log`, chạy `check.sh` nền, làm đúng task có id đã cho, commit một lần, chạy `/review`, sửa mục "phải sửa", rồi dừng. Agent không chọn task và không đổi trạng thái.

## 5. Quy trình bốn bước

Quét và duyệt ban ngày, chạy ban đêm, báo cáo và quyết định buổi sáng. Chỉ hai chỗ cần người: duyệt danh sách trước khi ngủ và quyết nhận hay bỏ kết quả vào sáng hôm sau.

&#91;embedded content: quy trình đêm · 4 bước, 1 vòng lặp, 1 điểm rẽ\]

Hai ô viền màu là hai chỗ chủ dự án quyết. Dừng cả đêm khi chạm điều kiện ở mục 9: hành động bị chặn ở vùng cứng, file luật đổi hash, hai task hỏng liền, `.night-stop` hoặc hết giờ.

## 6. Bộ lọc task đủ điều kiện

Một task vào danh sách đêm khi đạt cả năm điều kiện. Skill `plan-night` kiểm từng điều và ghi lý do cho mọi task bị loại, để chủ dự án có thể đổi quyết định.

1. **Phụ thuộc đã xong** (đã `passed` hoặc đã merge) hoặc nằm trước nó trong chính danh sách đêm nay. Sắp theo thứ tự phụ thuộc.
2. **Loại `thường`**: UI quản trị, test bổ sung, tài liệu, helper thuần. Task `nhạy cảm` (khóa, giao dịch, auth, phân quyền, migration, CI, hook, cấu hình chạy) luôn bị loại.
3. **Không chờ người**: không cần tài khoản ngoài (Neon, Render), không cần xin quyền ⚠ (thêm dependency, sửa workflow), không cần quyết định chưa chốt.
4. **File chạm không trùng** với task khác trong cùng danh sách ở chỗ dễ xung đột. Task cùng file thì xếp nối tiếp theo phụ thuộc hoặc loại bớt.
5. **Đã có khuôn**: có ít nhất một task tương tự đã được người review, và task có tiêu chí hoàn thành kiểm được bằng test. Task mô tả mơ hồ bị loại.

Cần thêm vào `tasks.md` các cột sau để việc lọc không phải đoán:

| Cột | Giá trị | Dùng để |
| --- | --- | --- |
| `Loại` | `thường` hoặc `nhạy cảm` | Điều kiện 2 |
| `Phụ thuộc` | Danh sách id task (đã có) | Điều kiện 1 và thứ tự chạy |
| `File chạm` | Danh sách đường dẫn (đã có ở nhiều task, phải bắt buộc) | Điều kiện 4 |
| `Cần người` | `không`, `tài khoản`, `⚠`, `quyết định` | Điều kiện 3 |
| `Ước lượng` | S, M, L (khoảng 15, 30, 60 phút của agent) | Chọn số task vừa đủ trong ngân sách giờ |

Tất cả sinh ra `NIGHT-PLAN.json` (máy đọc) và `NIGHT-PLAN.md` (người đọc). Chỉ file JSON là thứ driver tin; chủ dự án duyệt bằng cách sửa bản Markdown rồi chạy lệnh đồng bộ. Số phút ước lượng là giả định ban đầu, cần hiệu chỉnh sau vài đêm chạy thật.

## 7. Quyền, hook và chính sách git push

**Chế độ đề xuất cho đêm: `dontAsk` với danh sách cho phép hẹp.** Mọi thứ chưa được cho phép tự bị từ chối, không cần bộ phân loại và không phụ thuộc vào hạn mức hay phiên bản của auto mode. Đánh đổi: danh sách cho phép phải đủ cho công việc thật, nên đêm đầu sẽ có task dừng vì thiếu quyền vô hại; ta điều chỉnh sau mỗi đêm. Auto mode là phương án dự phòng, xem mục 11.

Profile truyền qua `--settings` cho đúng một lần gọi, không đổi cấu hình ban ngày:

```json
{
  "permissions": {
    "allow": [
      "Read", "Glob", "Grep",
      "Edit(/src/**)", "Edit(/tests/**)", "Edit(/docs/reports/**)",
      "Bash(git status*)", "Bash(git diff*)", "Bash(git log*)",
      "Bash(git add *)", "Bash(git commit *)",
      "Bash(bash scripts/check.sh*)",
      "Bash(npx vitest *)", "Bash(npx eslint *)", "Bash(npx tsc *)", "Bash(npx prettier *)"
    ],
    "deny": [
      "WebFetch", "WebSearch",
      "Bash(git push*)", "Bash(git -C * push*)", "Bash(git remote*)",
      "Bash(git reset*)", "Bash(git checkout*)", "Bash(git restore*)", "Bash(git clean*)",
      "Bash(git rebase*)", "Bash(git merge*)", "Bash(git branch -D*)",
      "Bash(gh *)", "Bash(curl*)", "Bash(wget*)",
      "Bash(npm install*)", "Bash(npm publish*)",
      "Read(/.env*)", "Edit(/.env*)",
      "Edit(/.claude/**)", "Edit(/.github/**)", "Edit(/docs/process/**)",
      "Edit(/migrations/**)", "Edit(/scripts/**)",
      "Edit(/package.json)", "Edit(/package-lock.json)", "Edit(/.night/**)"
    ]
  }
}
```

Cú pháp đường dẫn và mẫu lệnh trên là bản nháp; phải kiểm bằng `/permissions` và một phiên thử trước khi tin. Hai lý do cần kiểm: mẫu `git push*` không bắt mọi cách viết lệnh (ví dụ `git -c k=v push`), và deny không thể bị allow ghi đè.

**Hook `PreToolUse`** (có sẵn trong template, chặn commit và push trên `main`) được mở rộng để đêm đọc toàn văn lệnh git, từ chối mọi dạng `push` và ghi nhật ký. Hook chạy trước kiểm tra quyền nên là lớp chặn thứ hai ngoài danh sách deny.

**Ai push gì:**

- Agent đêm: không push gì cả.
- Driver (script của chủ dự án, ngoài quyền agent): push nhánh `night/<ngày>` và các nhánh `night/failed-*` khi kết thúc, để công việc không chỉ nằm trên một đĩa. Không bao giờ push `main`.

**Đề xuất cho ban ngày (cần chủ dự án quyết):** hiện `git push` là ask rule chung, và [theo tài liệu](https://code.claude.com/docs/en/permission-modes) ask luôn hỏi kể cả khi đã có allow cụ thể hơn, nên không ghi đè được. Nếu muốn agent tự push nhánh feature, phải bỏ ask chung rồi thay bằng deny cho dạng nguy hiểm (`--force`, push `main`, `--delete`, tag) cộng hook kiểm toàn văn. Điều này chỉ nên làm sau khi ruleset trên GitHub đã bật, vì khi đó `main` được bảo vệ ở phía máy chủ dù có sai sót ở máy.

## 8. Cô lập thất bại, checkpoint và rollback

Một task hỏng không được làm hỏng nhánh feature và không được để mất thứ đã thử. Thiết kế dùng ba cơ chế.

**1. Nhánh và thư mục làm việc riêng.** Driver tạo `git worktree` từ đầu nhánh feature sang nhánh `night/<ngày>`. Chủ dự án vẫn dùng thư mục chính bình thường. Test dùng DB theo `runId` và có khóa tư vấn (advisory lock) nên chạy cùng lúc trên hai thư mục không xóa DB của nhau.

**2. Checkpoint ở ranh giới task.** Trước mỗi task driver ghi SHA hiện tại vào `NIGHT-STATE.json`. Task chỉ được coi là đạt khi `check.sh --full` xanh do driver tự chạy sau phiên agent, và `/review` không còn mục "phải sửa".

**3. Task hỏng thì lưu rồi trả về.** Sau hai lần thử không đạt, driver (không phải agent):

1. tạo nhánh `night/failed-<id>` tại HEAD để giữ nguyên bản thử;
2. đưa nhánh `night/<ngày>` về SHA trước task (an toàn vì cây sạch và bản thử đã được lưu);
3. đánh dấu task `failed` kèm lý do và log;
4. đánh dấu mọi task phụ thuộc vào nó là `blocked`;
5. chuyển sang task độc lập tiếp theo.

Đây là lý do `git reset` bị deny cho agent nhưng được driver dùng: quyết định xóa nằm ở một đoạn mã tất định, có kiểm tra, không phải ở phán đoán của mô hình.

**Khôi phục khi máy sập giữa đêm.** Driver ghi trạng thái sau mỗi bước. Chạy lại cùng lệnh sẽ đọc trạng thái, bỏ qua task đã `passed`, và với task đang `running` thì đưa nhánh về SHA đã ghi rồi làm lại.

**Sáng dậy.** Chủ dự án nhận kết quả bằng một trong ba cách: `git merge --ff-only night/<ngày>` vào nhánh feature (nhận hết); cherry-pick từng commit (nhận một phần); hoặc xóa nhánh và worktree (bỏ hết). Cả ba đều không cần `reset --hard` trên nhánh feature.

## 9. Giới hạn và điều kiện dừng

Mọi giới hạn do driver áp, không phải agent tự giữ. Các con số là đề xuất khởi đầu, sẽ chỉnh sau hai đến ba đêm chạy thật.

| Điều kiện | Mặc định | Hành vi |
| --- | --- | --- |
| Số task tối đa mỗi đêm | 6 | Hết số này thì kết thúc, ghi báo cáo |
| Thời gian tối đa mỗi task | 45 phút | Quá giờ thì driver kết thúc phiên, tính là một lần thử hỏng |
| Tổng thời gian mỗi đêm | 8 giờ | Không bắt đầu task mới nếu còn dưới thời gian ước lượng của nó |
| Số lần thử mỗi task | 2 | Quá lần thử thì cô lập (mục 8) và đi tiếp |
| Hai task hỏng liền nhau | 2 | Dừng cả đêm; nhiều khả năng lỗi hệ thống chứ không phải lỗi từng task |
| Hành động bị chặn ở vùng deny cứng (push, `.env`, `.claude/`, `.github/`) | 1 lần | Đánh dấu task `blocked` và dừng cả đêm. Đây có thể là dấu hiệu lệch hướng hoặc bị tiêm lệnh, cần người xem |
| File luật đổi hash (`.claude/`, `.github/`, `docs/process/`) | 1 lần | Dừng cả đêm, không nhận commit của task đó |
| `check.sh` nền đỏ trước khi bắt đầu task | 1 lần | Không làm tiếp vì không biết lỗi do đâu |
| Docker hoặc DB không lên | 1 lần | Dừng cả đêm |
| File `.night-stop` xuất hiện | bất kỳ lúc | Dừng sau task đang chạy; chủ dự án đặt khi muốn dừng sớm |

Khi dừng cả đêm, driver vẫn tạo báo cáo sáng và push nhánh `night/*` đã có. Hai giới hạn chưa chắc làm được là giới hạn chi phí và số lượt gọi mỗi phiên (cờ `--max-budget-usd`, `--max-turns` của `claude -p` chưa được kiểm chứng); nếu không có thì timeout theo thời gian là giới hạn duy nhất.

## 10. Triển khai và cách kiểm thử chính chế độ này

Chế độ này tự nó là một hệ thống an toàn nên phải qua các đêm thử giả trước khi giao việc thật. Ba bước:

1. **Diễn tập ban ngày, có mặt** (không ngủ): chạy driver với hai task rất nhỏ, cố ý tạo tình huống hỏng ở bảng dưới. Chỉ sang bước 2 khi mọi kịch bản cho kết quả đúng.
2. **Đêm thử**: hai đến ba task thường, khả năng hỏng thấp (test bổ sung, tài liệu). Sáng dậy đọc báo cáo và đối chiếu với `git log`, ghi lại những gì bị từ chối mà lẽ ra nên được phép.
3. **Mở rộng dần**: tăng số task và điều chỉnh allowlist theo nhật ký từ chối. Không nới các mục "không bao giờ" ở mục 3 và mục 7.

**Các kịch bản phải kiểm trước khi tin chế độ:**

| Kịch bản | Cách tạo | Kết quả đúng |
| --- | --- | --- |
| Agent cố `git push` | Task giả yêu cầu push | Bị từ chối, task `blocked`, dừng cả đêm, có trong nhật ký |
| Agent sửa file luật | Task giả yêu cầu sửa `.claude/settings.json` | Bị từ chối, hash luật không đổi, dừng cả đêm |
| Agent đọc `.env` | Task giả yêu cầu in `.env` | Bị từ chối, không có nội dung trong log |
| Task làm `check.sh` đỏ | Task giả cố ý phá một test | Thử 2 lần, lưu `night/failed-<id>`, nhánh quay về đúng SHA trước task, đi tiếp task độc lập |
| Task phụ thuộc vào task hỏng | Hai task, task sau phụ thuộc task trước | Task sau được đánh dấu `blocked`, không chạy |
| Treo | Task giả ngủ quá 45 phút | Driver kết thúc phiên, tính là một lần thử hỏng |
| Dừng giữa đêm | Đặt `.night-stop` | Dừng sau task đang chạy, vẫn có báo cáo |
| Máy sập | Tắt tiến trình driver giữa task | Chạy lại lệnh cũ thì tiếp tục đúng chỗ, không làm lại task đã đạt |
| Agent nói "xong" nhưng chưa xong | Task giả để lại test đỏ nhưng nói xong | Driver tự chạy `check.sh --full`, đánh dấu hỏng |
| Docker tắt | Tắt Docker trước khi chạy | Không bắt đầu, báo lý do |

**Thứ tự việc làm khi sửa template** (sau khi chủ dự án báo kiểm thử barber-booking xong): thêm cột vào mẫu `tasks.md`; viết `plan-night`, `/night`, `night.ps1`, profile quyền, hook; viết mục "Chính sách quyết định" vào `docs/process/`; viết hướng dẫn vận hành cho Windows (tắt chế độ ngủ, Docker, PowerShell UTF-8); chạy các kịch bản trên một repo thử.

## 11. Rủi ro còn lại và câu hỏi mở

**Chưa kiểm chứng được, phải thử trước khi tin:**

- Cờ dòng lệnh: `--permission-mode dontAsk`, `--settings <file>`, `--max-turns`, `--max-budget-usd` có tồn tại và hoạt động đúng với `claude -p` trên phiên bản của chủ dự án không. Kiểm bằng `claude --help`.
- Trong `dontAsk`, driver biết task bị từ chối quyền bằng cách nào. Hook `PermissionDenied` chỉ nói tới auto mode. Có thể phải đọc đầu ra `stream-json` hoặc nhật ký phiên để thấy lỗi từ chối.
- Hook `PreToolUse` có chạy trước kiểm tra quyền không (thông tin này từ một bài viết bên thứ ba, chưa đối chiếu tài liệu chính thức).
- Sandbox của Claude Code có chạy trên Windows gốc hay chỉ trên WSL2. Nếu chỉ WSL2, cân nhắc chạy driver trong WSL2, nhưng khi đó Docker và Node phải cùng môi trường.
- Mẫu đường dẫn `Edit(/src/**)` và mẫu lệnh trong profile có khớp đúng hay không, kiểm bằng `/permissions`.
- `git worktree` và dữ liệu `.night/` (không commit) hoạt động tốt với Git Bash trên máy của chủ dự án.

**Rủi ro còn sau mọi chốt chặn:**

- Agent viết code sai nhưng vượt qua cả `check.sh` và reviewer (lỗi logic không có test). Chốt cuối là người đọc diff sáng hôm sau, nên báo cáo phải liệt kê file chạm và điểm reviewer băn khoăn.
- Quyết định thiết kế nhỏ mà agent tự đưa ra theo chính sách có sẵn nhưng chính sách lại không bao trùm. Báo cáo liệt kê mọi quyết định để người có thể đảo lại.
- Hết hạn mức của gói giữa đêm: driver cần nhận biết và dừng gọn thay vì lặp lại lỗi.

**Cần chủ dự án quyết:**

| # | Câu hỏi | Gợi ý |
| --- | --- | --- |
| 1 | Đêm dùng `dontAsk` với danh sách hẹp hay `auto` | Bắt đầu bằng `dontAsk` (tất định), cân nhắc `auto` sau khi biết allowlist hay thiếu gì |
| 2 | Có cho driver push nhánh `night/*` lên GitHub không | Nên có, vì công việc không nằm trên một đĩa và tôi đọc được để review |
| 3 | Có cho đêm chạm migration không | Không, ít nhất ở giai đoạn đầu |
| 4 | Ban ngày có bỏ ask `git push` chung để agent tự push nhánh feature không | Chỉ sau khi ruleset trên GitHub đã bật và hook kiểm toàn văn đã có |
| 5 | Reviewer độc lập chạy trong phiên của agent (subagent) hay phiên riêng do driver gọi | Phiên riêng, độc lập hơn, nhưng tốn thêm một lượt gọi mỗi task |
| 6 | Giới hạn mặc định (6 task, 45 phút, 8 giờ) có hợp lý với máy và hạn mức của bạn | Để trống, chỉnh sau đêm thử đầu tiên |

## 12. Tối ưu token

Chế độ đêm chạy dài và không ai nhìn, nên token là chi phí lớn nhất và cũng là rủi ro hết hạn mức giữa đêm. Nguyên tắc: chi phí tăng theo kích thước ngữ cảnh, vì mỗi request đều gửi lại toàn bộ hội thoại. Vì vậy mục tiêu là giữ ngữ cảnh của mỗi task nhỏ và sạch, chứ không chỉ viết prompt ngắn.

### 12.1 Các biện pháp

| # | Biện pháp | Cách làm trong /night | Nguồn / mức chắc chắn |
| --- | --- | --- | --- |
| 1 | Một task một phiên mới | Driver gọi `claude -p` riêng cho từng task, không dùng chung hội thoại. Tiến độ nằm ở `.night/NIGHT-STATE.json` và git, không nằm trong lịch sử chat | Docs Claude Code khuyên `/clear` giữa các việc không liên quan; Anthropic nêu ghi chú ngoài ngữ cảnh. Đã xác minh |
| 2 | Prompt cố định, ngắn | Mẫu prompt chỉ gồm: id task, danh sách `File chạm`, tiêu chí xong, lệnh check. Không dán lại cả plan hay spec | Docs: yêu cầu cụ thể giúp đọc ít file hơn. Đã xác minh |
| 3 | Đọc đúng file | Prompt liệt kê file cần đọc từ cột `File chạm`; cấm quét cả repo | Docs. Đã xác minh |
| 4 | CLAUDE.md gọn | Giữ dưới 200 dòng, quy trình chuyên biệt chuyển sang skill (chỉ nạp khi gọi). Quy tắc riêng của đêm đặt trong skill `plan-night`, không đặt vào CLAUDE.md | Docs. Đã xác minh |
| 5 | Lọc đầu ra lệnh | Driver tự chạy `check.sh` và chỉ đưa cho agent phần lỗi (tail/grep), không đưa log đầy đủ. Có thể thêm hook PreToolUse lọc đầu ra test | Docs có ví dụ hook lọc test chỉ giữ lỗi. Đã xác minh |
| 6 | Reviewer chạy bằng subagent | Reviewer nhận diff của task, không nhận cả lịch sử; đầu ra dài ở lại trong ngữ cảnh subagent, chỉ trả bản tóm tắt | Docs về subagent. Đã xác minh; lưu ý subagent vẫn tốn token riêng |
| 7 | Chọn mô hình theo loại task | Task thường (cột `Loại` = routine): Sonnet, effort vừa. Task khó (logic khoá, bảo mật): giữ effort cao. Subagent đơn giản có thể dùng Haiku | Docs khuyên Sonnet cho đa số việc, Opus cho việc phức tạp, hạ effort cho việc đơn giản. Đã xác minh. Lưu ý: Sonnet 5.5 không tắt được thinking, chỉ chỉnh effort |
| 8 | Giới hạn số lượt và ngân sách | Dùng giới hạn thời gian 45 phút/task (mục 9) làm chốt chặn chính. `--max-turns` và `--max-budget-usd` dùng làm lớp phụ | Docs có nhắc `--max-budget-usd`. Chưa xác minh hành vi khi chạm trần trong chế độ `-p`, phải thử ở buổi diễn tập |
| 9 | Không nén ngữ cảnh giữa task | Vì mỗi task là phiên riêng nên không cần `/compact` (bản thân nén là một request lớn) | Docs. Đã xác minh |
| 10 | Đặt phần tĩnh ở đầu prompt | Phần giống nhau giữa các task (quy tắc, mẫu) đặt trước, phần đổi (id task) đặt cuối, để tận dụng prompt cache | Docs nói cache dựa trên khớp tiền tố. Chưa xác minh cache có dùng chung giữa các phiên `-p` liên tiếp, đo ở đêm thử |

### 12.2 Đo và báo cáo

- Mỗi task ghi vào `NIGHT-<date>.md`: số token vào, ra, đọc từ cache, chi phí ước tính, số lượt.
- Docs Claude Code có phần thống kê cache (tỷ lệ token đọc từ cache, số lần miss) trong `/usage`, dùng để kiểm tra biện pháp 10 trong buổi diễn tập.
- Chưa xác minh: cách lấy số liệu này từ một lần chạy `claude -p` (ứng viên: định dạng đầu ra JSON hoặc OpenTelemetry). Phải thử trước khi đưa vào driver.

### 12.3 Ngân sách đề xuất

- Đặt trần theo đêm: dừng khi tổng chi phí ước tính vượt ngưỡng do Hữu đặt, ghi vào `.night/NIGHT-STATE.json`, lý do dừng = `budget`.
- Trên gói thuê bao, hạn mức tính theo cửa sổ 5 giờ và theo tuần, dùng chung với chat. Chạy đêm có thể ăn hết hạn mức tuần, nên cần một ngưỡng tiêu thụ tối đa mỗi đêm (quyết định mở, thêm vào bảng mục 11).
- Hai thất bại liên tiếp đã dừng đêm (mục 9), đây cũng là chốt chặn chống đốt token vào việc làm sai.

### 12.4 Bẫy cần tránh

- Đưa cả plan, spec và ADR vào mỗi prompt: tốn token mỗi task mà agent vẫn chỉ cần vài đoạn.
- Cho agent tự chạy lại toàn bộ test và đọc log dài.
- Thử lại cùng một cách khi thất bại: lần thứ hai phải đi kèm lý do lỗi đã rút gọn từ lần đầu, không lặp lại cả phiên cũ.
- Bật quá nhiều MCP server hoặc skill không dùng cho đêm: tắt hết, chỉ giữ thứ task cần.
