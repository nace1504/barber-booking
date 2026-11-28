<#
Chạy một lần sau khi tạo repo từ template:
  .\scripts\init-project.ps1 -Name "Ten Du An" -GitHubUser "ten-github" -Stack python
Stack: python | node | none
Việc làm: chép add-on theo stack, điền tên dự án và CODEOWNERS, đặt ngôn ngữ CodeQL, xóa addons/.
#>
param(
  [Parameter(Mandatory = $true)][string]$Name,
  [Parameter(Mandatory = $true)][string]$GitHubUser,
  [ValidateSet("python", "node", "none")][string]$Stack = "none"
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$utf8 = New-Object System.Text.UTF8Encoding($false)

function Edit-File($rel, $pairs) {
  $p = Join-Path $root $rel
  if (-not (Test-Path $p)) { return }
  $t = [IO.File]::ReadAllText($p, $utf8)
  foreach ($k in $pairs.Keys) { $t = $t.Replace($k, $pairs[$k]) }
  [IO.File]::WriteAllText($p, $t, $utf8)
}

if ($Stack -ne "none") {
  $src = Join-Path $root "addons\$Stack"
  if (-not (Test-Path $src)) { throw "Không thấy add-on: $src" }
  Get-ChildItem -Force $src | Copy-Item -Destination $root -Recurse -Force
  Write-Host "Đã chép add-on '$Stack'."
}

$codeql = @{ python = "python"; node = "javascript-typescript" }
if ($codeql.ContainsKey($Stack)) {
  Edit-File ".github\workflows\security.yml" @{ '[ "TODO" ]' = "[ `"$($codeql[$Stack])`" ]" }
}
Edit-File "CLAUDE.md" @{ "# <Tên dự án>" = "# $Name" }
Edit-File "README.md" @{ "# <Tên dự án>" = "# $Name" }
foreach ($f in @(".github\CODEOWNERS", "docs\process\ROLES.md")) {
  Edit-File $f @{ "<github-username>" = $GitHubUser; "<tên>" = $GitHubUser }
}

Remove-Item -Recurse -Force (Join-Path $root "addons")
Write-Host "Xong. Tiếp theo: mở docs/SETUP.md, làm từ Bước 3."
