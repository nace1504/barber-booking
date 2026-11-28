# Cách ly và chạy song song

## Vì sao
Agent chạy lệnh thật trên máy bạn. Quyền và hook giảm rủi ro nhưng cách ly mới giới hạn thiệt hại.

## Mức 1: devcontainer (khuyến nghị cho việc rủi ro hơn)
- Mở repo trong VS Code → "Reopen in Container" (cần Docker). Cấu hình ở `.devcontainer/devcontainer.json`.
- Chạy `claude` bên trong container: agent chỉ thấy mã nguồn repo, không thấy `~/.ssh`, `~/.aws` của máy chủ.
- Không mount thư mục home, không truyền token rộng quyền vào container.

## Mức 2: worktree cho nhiều phiên song song
Mỗi yêu cầu một thư mục làm việc riêng, tránh hai agent sửa chung một cây thư mục:
```
git worktree add ../<repo>-feat-12 -b feat/12-ten-tinh-nang
cd ../<repo>-feat-12 ; claude
```
Xong việc: `git worktree remove ../<repo>-feat-12`. Mỗi phiên bám đúng một issue, một nhánh.

## Quy tắc
- Tối đa 2-3 phiên song song; bạn là người duyệt nên đừng mở nhiều hơn số bạn kịp duyệt.
- Không bao giờ bật chế độ bỏ qua quyền (`--dangerously-skip-permissions`) ngoài devcontainer.
