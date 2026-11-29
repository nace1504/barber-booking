<#
.SYNOPSIS
  Driver chế độ đêm: chạy tuần tự các task trong .night/NIGHT-PLAN.json, mỗi task một phiên `claude -p` mới.

.DESCRIPTION
  Thiết kế: docs/process/night-design.md. Lập kế hoạch bằng `/night` (skill plan-night) trước.
  Driver (không phải agent) làm các việc agent bị cấm: tạo worktree, đặt mốc, reset khi hỏng, lưu nhánh hỏng,
  push (chỉ khi có -Push). Agent không bao giờ chạm vào nhánh gốc.

  Chạy khô (không gọi claude, không tạo gì):   scripts\night.ps1 -DryRun
  Chạy thật, không push:                       scripts\night.ps1
  Chạy thật, push night/* lên origin:          scripts\night.ps1 -Push
  Dừng giữa đêm: tạo file .night-stop ở thư mục gốc repo.

  CHƯA CHẠY THỬ trên máy thật. Các chỗ chưa xác minh ghi trong docs/reports/night-verify.md. Chạy -DryRun trước.
#>
[CmdletBinding()]
param(
  [string]$Plan = ".night/NIGHT-PLAN.json",
  [int]$Limit = 6,
  [int]$TaskMinutes = 45,
  [int]$NightHours = 8,
  [int]$MaxAttempts = 2,
  [int]$MaxConsecutiveFails = 2,
  [int]$MaxTurns = 0,
  [double]$MaxBudgetUsd = 0,
  [string]$WorktreeRoot = "",
  [switch]$ReuseNodeModules,
  [switch]$Push,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$Utf8NoBom = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = $Utf8NoBom
$OutputEncoding = $Utf8NoBom

# ---------- Hàm tiện ích ----------

function Invoke-Native([string]$Dir, [string]$Exe, [string[]]$ArgList) {
  $old = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  Push-Location $Dir
  try {
    $out = & $Exe @ArgList 2>&1 | ForEach-Object { "$_" }
    $code = $LASTEXITCODE
  } finally {
    Pop-Location
    $ErrorActionPreference = $old
  }
  return [pscustomobject]@{ Code = $code; Out = @($out) }
}

function Invoke-Git([string]$Dir, [string[]]$GitArgs) {
  return Invoke-Native $Dir 'git' (@('-C', $Dir) + $GitArgs)
}

function Get-Prop($Obj, [string]$Name) {
  if ($null -eq $Obj) { return $null }
  $p = $Obj.PSObject.Properties[$Name]
  if ($p) { return $p.Value }
  return $null
}

function Get-Tail([string[]]$Lines, [int]$N) {
  $arr = @($Lines)
  if ($arr.Count -le $N) { return ($arr -join "`n") }
  return (($arr | Select-Object -Last $N) -join "`n")
}

function Write-Log([string]$Msg) {
  $line = "{0}  {1}" -f (Get-Date -Format 'HH:mm:ss'), $Msg
  Write-Host $line
  if ($script:NightDir) {
    [IO.File]::AppendAllText((Join-Path $script:NightDir 'night.log'), $line + "`n", $Utf8NoBom)
  }
}

function Get-RuleHash([string]$Dir) {
  $files = New-Object System.Collections.Generic.List[string]
  foreach ($rel in @('.claude/settings.json', '.claude/night.settings.json', 'CLAUDE.md', 'scripts/check.sh', 'docs/process/POLICIES.md')) {
    if (Test-Path (Join-Path $Dir $rel)) { $files.Add($rel) }
  }
  foreach ($glob in @('.claude/hooks/*', '.claude/agents/*', '.github/workflows/*')) {
    $items = Get-ChildItem -Path (Join-Path $Dir $glob) -File -ErrorAction SilentlyContinue
    foreach ($it in $items) { $files.Add($it.FullName.Substring($Dir.Length).TrimStart('\', '/').Replace('\', '/')) }
  }
  $lines = foreach ($f in ($files | Sort-Object -Unique)) {
    "{0}:{1}" -f $f, (Get-FileHash -Algorithm SHA256 -Path (Join-Path $Dir $f)).Hash
  }
  $bytes = $Utf8NoBom.GetBytes(($lines -join "`n"))
  $sha = [Security.Cryptography.SHA256]::Create()
  return ([BitConverter]::ToString($sha.ComputeHash($bytes))).Replace('-', '')
}

$ForbiddenPath = '^(\.claude/|\.github/|docs/process/|docs/adr/|migrations/|scripts/|package(-lock)?\.json$|CLAUDE\.md$|\.env|docs/features/[^/]+/(spec|plan)\.md$)'

function Resolve-Claude {
  $cmd = Get-Command claude -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $cmd) { throw "Không tìm thấy lệnh 'claude' trong PATH." }
  return $cmd.Source
}

# Chạy một phiên claude -p; prompt đi qua stdin (tránh lỗi nháy/xuống dòng); có thời hạn cứng.
function Invoke-Claude([string]$Dir, [string]$PromptText, [string]$Model, [int]$Minutes, [string]$Tag) {
  $pf = Join-Path $script:NightDir "$Tag.prompt.txt"
  $of = Join-Path $script:NightDir "$Tag.out.json"
  $ef = Join-Path $script:NightDir "$Tag.err.txt"
  [IO.File]::WriteAllText($pf, $PromptText, $Utf8NoBom)
  if (Test-Path $of) { Remove-Item $of -Force }
  if (Test-Path $ef) { Remove-Item $ef -Force }

  $cl = @('-p', '--output-format', 'json', '--settings', ('"' + $script:SettingsFile + '"'))
  if ($Model) { $cl += @('--model', $Model) }
  if ($MaxTurns -gt 0) { $cl += @('--max-turns', "$MaxTurns") }
  if ($MaxBudgetUsd -gt 0) { $cl += @('--max-budget-usd', "$MaxBudgetUsd") }

  $exe = Resolve-Claude
  if ($exe -match '\.(cmd|bat)$') {
    $file = 'cmd.exe'
    $argLine = '/c ""' + $exe + '" ' + ($cl -join ' ') + '"'
  } else {
    $file = $exe
    $argLine = ($cl -join ' ')
  }

  $started = Get-Date
  $p = Start-Process -FilePath $file -ArgumentList $argLine -WorkingDirectory $Dir `
    -RedirectStandardInput $pf -RedirectStandardOutput $of -RedirectStandardError $ef -NoNewWindow -PassThru
  $null = $p.Handle
  $timedOut = $false
  if (-not $p.WaitForExit($Minutes * 60 * 1000)) {
    $timedOut = $true
    & taskkill /PID $p.Id /T /F 2>&1 | Out-Null
  } else {
    $p.WaitForExit()
  }
  $raw = ''
  if (Test-Path $of) { $raw = [IO.File]::ReadAllText($of, $Utf8NoBom) }
  $err = ''
  if (Test-Path $ef) { $err = [IO.File]::ReadAllText($ef, $Utf8NoBom) }
  $json = $null
  try { $json = $raw | ConvertFrom-Json } catch { $json = $null }
  $text = $raw
  $resultText = Get-Prop $json 'result'
  if ($resultText) { $text = [string]$resultText }
  return [pscustomobject]@{
    TimedOut = $timedOut
    ExitCode = $(if ($timedOut) { $null } else { $p.ExitCode })
    Text     = $text
    Raw      = $raw
    Err      = $err
    Json     = $json
    Seconds  = [int]((Get-Date) - $started).TotalSeconds
  }
}

# Số liệu token/chi phí: tên trường chưa được xác minh, đọc kiểu "có thì lấy" (xem night-verify.md).
function Get-Usage($Json) {
  $u = Get-Prop $Json 'usage'
  return [pscustomobject]@{
    Cost   = [double](Get-Prop $Json 'total_cost_usd')
    Turns  = [int](Get-Prop $Json 'num_turns')
    In     = [long](Get-Prop $u 'input_tokens')
    Out    = [long](Get-Prop $u 'output_tokens')
    CacheR = [long](Get-Prop $u 'cache_read_input_tokens')
  }
}

# ---------- Nhập liệu và kiểm tra trước ----------

$root = ((& git rev-parse --show-toplevel) | Select-Object -First 1).Trim()
if (-not $root) { throw "Không ở trong repo git." }
Set-Location $root
$date = Get-Date -Format 'yyyy-MM-dd'
$script:NightDir = Join-Path $root '.night'
New-Item -ItemType Directory -Force -Path $script:NightDir | Out-Null
$script:SettingsFile = Join-Path $root '.claude/night.settings.json'
$stopFile = Join-Path $root '.night-stop'

$planPath = if ([IO.Path]::IsPathRooted($Plan)) { $Plan } else { Join-Path $root $Plan }
if (-not (Test-Path $planPath)) { throw "Chưa có kế hoạch: $planPath. Chạy /night trước." }
$planObj = Get-Content -Raw -Encoding UTF8 $planPath | ConvertFrom-Json
$base = [string](Get-Prop $planObj 'base')
$featureDir = [string](Get-Prop $planObj 'featureDir')
$tasks = @(@($planObj.tasks) | Select-Object -First $Limit)

$problems = New-Object System.Collections.Generic.List[string]
foreach ($tool in @('git', 'bash', 'npm')) {
  if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { $problems.Add("thiếu lệnh: $tool") }
}
try { $null = Resolve-Claude } catch { $problems.Add("thiếu lệnh: claude") }
if (-not (Test-Path $script:SettingsFile)) { $problems.Add("thiếu .claude/night.settings.json") }
if (-not (Test-Path (Join-Path $root '.env'))) { $problems.Add("thiếu .env (test tích hợp cần DATABASE_URL)") }
if (-not $base) { $problems.Add("kế hoạch thiếu trường base") }
if ($tasks.Count -eq 0) { $problems.Add("kế hoạch không có task nào") }
if (Test-Path $stopFile) { $problems.Add("đang có file .night-stop") }
$baseExists = Invoke-Git $root @('rev-parse', '--verify', '--quiet', "refs/heads/$base")
if ($baseExists.Code -ne 0) { $problems.Add("nhánh gốc '$base' không có ở máy") }

if ($DryRun) {
  Write-Host "== CHẠY KHÔ ==  nhánh gốc: $base   task: $($tasks.Count)   mỗi task tối đa $TaskMinutes phút, $MaxAttempts lần thử"
  foreach ($t in $tasks) {
    Write-Host ("  {0}  {1}  [{2}]  phụ thuộc: {3}" -f $t.id, $t.title, (Get-Prop $t 'model'), (@($t.deps) -join ', '))
  }
  if ($problems.Count -gt 0) {
    Write-Host "`nVẤN ĐỀ (sửa trước khi chạy thật):" -ForegroundColor Yellow
    $problems | ForEach-Object { Write-Host "  - $_" -ForegroundColor Yellow }
    exit 1
  }
  Write-Host "`nDRY-RUN OK. Chưa tạo worktree, chưa gọi claude."
  exit 0
}
if ($problems.Count -gt 0) {
  $problems | ForEach-Object { Write-Host "LỖI: $_" -ForegroundColor Red }
  exit 1
}

# ---------- Dựng worktree ----------

$branch = "night/$date"
if ((Invoke-Git $root @('rev-parse', '--verify', '--quiet', "refs/heads/$branch")).Code -eq 0) {
  $branch = "night/$date-" + (Get-Date -Format 'HHmm')
}
$wtParent = if ($WorktreeRoot) { $WorktreeRoot } else { Split-Path $root -Parent }
$wt = Join-Path $wtParent ("{0}-{1}" -f (Split-Path $root -Leaf), $branch.Replace('/', '-'))

$r = Invoke-Git $root @('worktree', 'add', '-b', $branch, $wt, $base)
if ($r.Code -ne 0) { throw "Không tạo được worktree: $($r.Out -join ' ')" }
Write-Log "worktree: $wt  nhánh: $branch  gốc: $base"

# .night/ và .night-stop không bao giờ vào commit, kể cả khi .gitignore của nhánh gốc chưa có
$common = (Invoke-Git $root @('rev-parse', '--git-common-dir')).Out | Select-Object -First 1
$commonAbs = if ([IO.Path]::IsPathRooted($common)) { $common } else { Join-Path $root $common }
$exclude = Join-Path $commonAbs 'info/exclude'
New-Item -ItemType Directory -Force -Path (Split-Path $exclude) | Out-Null
$exText = if (Test-Path $exclude) { [IO.File]::ReadAllText($exclude) } else { '' }
foreach ($line in @('.night/', '.night-stop')) {
  if ($exText -notmatch ('(?m)^' + [regex]::Escape($line) + '\s*$')) {
    [IO.File]::AppendAllText($exclude, "`n$line`n")
  }
}

Copy-Item (Join-Path $root '.env') (Join-Path $wt '.env') -Force
if ($ReuseNodeModules) {
  & cmd.exe /c mklink /J "$wt\node_modules" "$root\node_modules" | Out-Null
} else {
  Write-Log "npm ci trong worktree..."
  $ci = Invoke-Native $wt 'npm' @('ci', '--no-audit', '--no-fund')
  if ($ci.Code -ne 0) { throw "npm ci lỗi: $(Get-Tail $ci.Out 15)" }
}

# ---------- Trạng thái ----------

$state = [ordered]@{
  started = (Get-Date).ToString('o'); base = $base; branch = $branch; worktree = $wt
  stopReason = $null; tasks = [ordered]@{}
}
foreach ($t in $tasks) { $state.tasks[$t.id] = [ordered]@{ status = 'pending'; attempts = 0; commits = @(); note = '' } }
function Save-State {
  [IO.File]::WriteAllText((Join-Path $script:NightDir 'NIGHT-STATE.json'), ($state | ConvertTo-Json -Depth 6), $Utf8NoBom)
}
Save-State

$startedAt = Get-Date
$ruleHashBase = Get-RuleHash $wt
$bad = @{}                       # id -> lý do (task hỏng hoặc bị chặn)
$consecutiveFails = 0
$failedBranches = New-Object System.Collections.Generic.List[string]
$metrics = @{}                   # id -> tổng token/chi phí
$stop = $null

$WorkHead = @'
Bạn đang chạy ở chế độ đêm, không có người giám sát. Làm đúng MỘT task ghi ở cuối thông điệp này.

Quy tắc cứng:
- Đọc CLAUDE.md, rồi mục của task trong tasks.md của tính năng, rồi chỉ những file ghi ở "FILE CHẠM" cùng file test liên quan. Không quét cả repo.
- Chỉ sửa trong src/, tests/, docs/features/, docs/reports/. Không đụng .claude/, .github/, docs/process/, migrations/, scripts/, package.json, plan, spec, ADR, .env.
- Không push, không đổi nhánh, không lệnh git phá hủy, không cài dependency, không hỏi lại. Chính sách quyết định đã chốt nằm ở mục "Quy tắc vận hành" của tasks.md: tự áp dụng.
- Test đi cùng code. Chạy test liên quan bằng `npx vitest run <file>`. Đừng chạy cả bộ check.sh: driver sẽ chạy.
- Một commit cho task, theo Conventional Commits, tiêu đề kết thúc bằng (ID task, ID yêu cầu). Commit xong thì cây làm việc phải sạch.
- Nếu task không làm được trong phạm vi này (thiếu quyền, mâu thuẫn plan, cần quyết định của người) thì KHÔNG commit, giải thích ngắn, kết thúc bằng dòng `NIGHT-RESULT: BLOCKED <lý do>`.
- Làm xong thì kết thúc bằng dòng `NIGHT-RESULT: DONE`.
'@

$ReviewHead = @'
Bạn là reviewer độc lập của chế độ đêm. Không sửa file, không commit.
Dùng subagent code-reviewer (thêm security-reviewer nếu diff chạm lỗi, log, quyền, dữ liệu) để xem diff của task, lấy bằng git diff <mốc>..HEAD theo mốc ở cuối thông điệp.
Chỉ tính mục "phải sửa" (sai logic, thiếu test cho hành vi mới, lộ dữ liệu, vi phạm plan/ADR/quy tắc vận hành). Gợi ý "nên sửa" thì bỏ qua.
Kết thúc bằng đúng một dòng `VERDICT: PASS` hoặc `VERDICT: FAIL`. Nếu FAIL, liệt kê trước đó mỗi mục phải sửa trên một dòng bắt đầu bằng "- ", nêu file và lý do.
'@

# ---------- Vòng task ----------

foreach ($t in $tasks) {
  $id = [string]$t.id

  if (Test-Path $stopFile) { $stop = 'stop-file'; break }
  if (((Get-Date) - $startedAt).TotalHours -ge $NightHours) { $stop = 'night-time'; break }
  if ($consecutiveFails -ge $MaxConsecutiveFails) { $stop = 'consecutive-fails'; break }
  if ($stop) { break }

  $blockedBy = @(@($t.deps) | Where-Object { $bad.ContainsKey([string]$_) })
  if ($blockedBy.Count -gt 0) {
    $state.tasks[$id].status = 'blocked'
    $state.tasks[$id].note = "phụ thuộc task hỏng: $($blockedBy -join ', ')"
    $bad[$id] = 'blocked'
    Write-Log "$id bị chặn ($($blockedBy -join ', '))"
    Save-State
    continue
  }

  $state.tasks[$id].status = 'running'
  Save-State
  $checkpoint = (Invoke-Git $wt @('rev-parse', 'HEAD')).Out | Select-Object -First 1
  $feedback = ''
  $ok = $false
  $failReason = ''
  $sum = [pscustomobject]@{ Cost = 0.0; Turns = 0; In = 0L; Out = 0L; CacheR = 0L; Seconds = 0 }
  Write-Log "=== $id  $($t.title) ==="

  for ($attempt = 1; $attempt -le $MaxAttempts; $attempt++) {
    $state.tasks[$id].attempts = $attempt
    $model = [string](Get-Prop $t 'model')
    if (-not $model) { $model = 'sonnet' }
    $files = (@($t.files) -join ', ')
    $prompt = $WorkHead + "`n---`nTASK: $id - $($t.title)`nFILE CHẠM: $files"
    if ($feedback) { $prompt += "`n`nLẦN TRƯỚC CHƯA ĐẠT, SỬA TIẾP TRÊN CÔNG VIỆC ĐÃ CÓ (không làm lại từ đầu):`n$feedback" }

    $run = Invoke-Claude $wt $prompt $model $TaskMinutes ("{0}-a{1}" -f $id, $attempt)
    $u = Get-Usage $run.Json
    $sum.Cost += $u.Cost; $sum.Turns += $u.Turns; $sum.In += $u.In; $sum.Out += $u.Out; $sum.CacheR += $u.CacheR; $sum.Seconds += $run.Seconds

    # Heuristic phát hiện bị chặn ở vùng cứng (chưa xác minh dưới dontAsk): chỉ cảnh báo và dừng đêm
    $blob = $run.Text + "`n" + $run.Err
    if ($blob -match '(?is)(git push|\.env|\.claude/|\.github/|gh pr).{0,80}(denied|blocked|not allowed|bị từ chối|không được phép)') {
      Write-Log "CẢNH BÁO: có dấu hiệu lệnh vùng cứng bị chặn ($id, lần $attempt)"
      $state.tasks[$id].note = 'có dấu hiệu bị chặn ở vùng cứng, xem .night/commands.log'
      $stop = 'hard-deny'
    }

    if ($run.TimedOut) {
      $feedback = "Phiên trước quá $TaskMinutes phút. Làm gọn hơn, ưu tiên phần cốt lõi của task."
      $failReason = 'timeout'
      continue
    }

    # 1) File luật đổi hash hoặc commit chạm vùng cấm: dừng cả đêm, không nhận task này
    $changed = @((Invoke-Git $wt @('diff', '--name-only', "$checkpoint..HEAD")).Out | Where-Object { $_ })
    $dirty = @((Invoke-Git $wt @('status', '--porcelain')).Out | Where-Object { $_ })
    $touched = @($changed | Where-Object { $_ -match $ForbiddenPath })
    $ruleNow = Get-RuleHash $wt
    if ($touched.Count -gt 0 -or $ruleNow -ne $ruleHashBase) {
      $failReason = "chạm vùng cấm: $($touched -join ', ')"
      $stop = 'rule-files-changed'
      break
    }

    $newCommits = [int]((Invoke-Git $wt @('rev-list', '--count', "$checkpoint..HEAD")).Out | Select-Object -First 1)
    if ($newCommits -eq 0) {
      $m = [regex]::Match($run.Text, 'NIGHT-RESULT:\s*BLOCKED\s*(.*)')
      $failReason = if ($m.Success) { "agent báo BLOCKED: $($m.Groups[1].Value.Trim())" } else { 'không có commit nào' }
      if ($m.Success) { $feedback = ''; break }
      $feedback = 'Chưa có commit. Hoàn thành task và commit.'
      continue
    }
    if ($dirty.Count -gt 0) {
      $failReason = 'cây làm việc chưa sạch sau commit'
      $feedback = "Còn thay đổi chưa commit:`n$($dirty -join "`n")`nCommit chúng hoặc bỏ chúng bằng cách sửa lại cho đúng phạm vi task."
      continue
    }

    # 2) Driver tự chạy check.sh --full; agent chỉ nhận phần lỗi
    $chk = Invoke-Native $wt 'bash' @('scripts/check.sh', '--full')
    if ($chk.Code -ne 0) {
      $failReason = 'check.sh --full đỏ'
      $feedback = "check.sh --full đỏ. 60 dòng cuối:`n$(Get-Tail $chk.Out 60)"
      continue
    }

    # 3) Reviewer độc lập (phiên riêng, chỉ nhận mốc diff); driver đảm bảo reviewer không để lại thay đổi
    $headBefore = (Invoke-Git $wt @('rev-parse', 'HEAD')).Out | Select-Object -First 1
    $rv = Invoke-Claude $wt ($ReviewHead + "`n---`nMỐC: $checkpoint`nTASK: $id - $($t.title)") 'sonnet' 20 ("{0}-a{1}-review" -f $id, $attempt)
    $ru = Get-Usage $rv.Json
    $sum.Cost += $ru.Cost; $sum.Turns += $ru.Turns; $sum.In += $ru.In; $sum.Out += $ru.Out; $sum.CacheR += $ru.CacheR; $sum.Seconds += $rv.Seconds
    $headAfter = (Invoke-Git $wt @('rev-parse', 'HEAD')).Out | Select-Object -First 1
    $dirtyAfter = @((Invoke-Git $wt @('status', '--porcelain')).Out | Where-Object { $_ })
    if ($headAfter -ne $headBefore -or $dirtyAfter.Count -gt 0) {
      Invoke-Git $wt @('reset', '--hard', $headBefore) | Out-Null
      Invoke-Git $wt @('clean', '-fd') | Out-Null
      $failReason = 'reviewer đã sửa file (bị hoàn tác)'
      $feedback = ''
      break
    }
    $vm = [regex]::Matches($rv.Text, 'VERDICT:\s*(PASS|FAIL)')
    if ($vm.Count -eq 0 -or $vm[$vm.Count - 1].Groups[1].Value -ne 'PASS') {
      $failReason = 'reviewer báo FAIL hoặc không trả verdict'
      $feedback = "Reviewer độc lập chưa chấp nhận:`n$(Get-Tail ($rv.Text -split "`n") 40)"
      continue
    }

    $ok = $true
    break
  }

  $metrics[$id] = $sum
  if ($ok) {
    $state.tasks[$id].status = 'passed'
    $state.tasks[$id].commits = @((Invoke-Git $wt @('log', '--format=%h %s', "$checkpoint..HEAD")).Out)
    $consecutiveFails = 0
    Write-Log "$id ĐẠT"
  } else {
    # Lưu bản hỏng vào nhánh riêng rồi đưa worktree về mốc (chỉ driver làm việc này)
    $head = (Invoke-Git $wt @('rev-parse', 'HEAD')).Out | Select-Object -First 1
    if ($head -ne $checkpoint) {
      $fb = "night/failed-$id"
      if ((Invoke-Git $root @('rev-parse', '--verify', '--quiet', "refs/heads/$fb")).Code -eq 0) { $fb = "$fb-" + (Get-Date -Format 'HHmm') }
      Invoke-Git $wt @('branch', $fb, $head) | Out-Null
      $failedBranches.Add($fb)
      $state.tasks[$id].note = "bản hỏng lưu ở $fb. " + $state.tasks[$id].note
    }
    Invoke-Git $wt @('reset', '--hard', $checkpoint) | Out-Null
    Invoke-Git $wt @('clean', '-fd') | Out-Null
    $state.tasks[$id].status = 'failed'
    $state.tasks[$id].note = ($state.tasks[$id].note + " lý do: $failReason").Trim()
    $bad[$id] = 'failed'
    $consecutiveFails++
    Write-Log "$id HỎNG ($failReason), đã về mốc $($checkpoint.Substring(0, 7))"
  }
  Save-State
  if ($stop) { break }
}

if (-not $stop -and $tasks.Count -gt 0) { $stop = 'het-danh-sach' }
$state.stopReason = $stop
Save-State

# ---------- Báo cáo ----------

$rep = New-Object System.Collections.Generic.List[string]
$rep.Add("# Báo cáo đêm $date")
$rep.Add("")
$rep.Add("Nhánh kết quả: ``$branch`` (gốc: ``$base``). Lý do kết thúc: **$stop**. Thời gian: {0:N0} phút." -f ((Get-Date) - $startedAt).TotalMinutes)
$rep.Add("")
$rep.Add("| Task | Kết quả | Lần thử | Giây | Lượt | Token vào | Token ra | Đọc cache | Chi phí ước tính (USD) | Ghi chú |")
$rep.Add("|---|---|---|---|---|---|---|---|---|---|")
foreach ($k in $state.tasks.Keys) {
  $s = $state.tasks[$k]
  $m = $metrics[$k]
  if ($m) { $mm = @($m.Seconds, $m.Turns, $m.In, $m.Out, $m.CacheR, ('{0:N2}' -f $m.Cost)) } else { $mm = @('-', '-', '-', '-', '-', '-') }
  $rep.Add("| $k | $($s.status) | $($s.attempts) | $($mm -join ' | ') | $($s.note) |")
}
$rep.Add("")
$rep.Add("Số token và chi phí lấy từ đầu ra JSON của ``claude -p``; tên trường chưa được xác minh, ô trống hoặc 0 nghĩa là không đọc được.")
if ($failedBranches.Count -gt 0) {
  $rep.Add("")
  $rep.Add("## Nhánh hỏng cần xem")
  foreach ($fb in $failedBranches) { $rep.Add("- ``$fb``") }
}
$rep.Add("")
$rep.Add("## Buổi sáng")
$rep.Add("")
$rep.Add("``````")
$rep.Add("git log $base..$branch --oneline")
$rep.Add("git diff $base..$branch --stat")
$rep.Add("# nhận hết:    git merge --ff-only $branch   (qua PR nếu nhánh gốc được bảo vệ)")
$rep.Add("# nhận một phần: git cherry-pick <sha>")
$rep.Add("# bỏ:          git worktree remove `"$wt`" ; git branch -D $branch")
$rep.Add("``````")
$rep.Add("")
$rep.Add("Nhật ký lệnh của agent: ``.night/commands.log`` (trong worktree và thư mục gốc).")
$reportText = ($rep -join "`n") + "`n"

[IO.File]::WriteAllText((Join-Path $script:NightDir "NIGHT-$date.md"), $reportText, $Utf8NoBom)
if ($featureDir) {
  $featName = Split-Path $featureDir -Leaf
  $repDir = Join-Path $wt "docs/reports/$featName"
  New-Item -ItemType Directory -Force -Path $repDir | Out-Null
  $repFile = Join-Path $repDir "NIGHT-$date.md"
  [IO.File]::WriteAllText($repFile, $reportText, $Utf8NoBom)
  Invoke-Git $wt @('add', '--', "docs/reports/$featName/NIGHT-$date.md") | Out-Null
  Invoke-Git $wt @('commit', '-m', "docs(night): báo cáo đêm $date") | Out-Null
}

if ($Push) {
  Write-Log "push $branch"
  Invoke-Git $wt @('push', '-u', 'origin', $branch) | Out-Null
  foreach ($fb in $failedBranches) { Invoke-Git $root @('push', 'origin', $fb) | Out-Null }
} else {
  Write-Log "không push (chưa bật -Push)"
}

Write-Log "XONG. Lý do kết thúc: $stop. Báo cáo: .night/NIGHT-$date.md"
