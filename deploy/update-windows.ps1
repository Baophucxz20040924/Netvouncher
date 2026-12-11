#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Cập nhật Net Voucher trên máy tính tiền bằng một lệnh: sao lưu CSDL, tải bản mới (git pull),
  cài lại thư viện, build lại giao diện, khởi động lại server và kiểm tra server đã chạy.

.DESCRIPTION
  Chỉ "git pull" là chưa đủ: server đang chạy vẫn dùng mã cũ cho tới khi khởi động lại, và giao diện
  (web\dist) phải build lại. Dữ liệu (data\), config.json và log không bị đụng tới. CSDL tự nâng cấp khi
  server khởi động. Bản sao lưu trước khi cập nhật nằm trong data\backups\.

  -Force: vẫn cài thư viện, build và khởi động lại dù không có bản mới (ví dụ đã lỡ "git pull" tay trước đó,
  nên server vẫn chạy mã cũ).

.EXAMPLE
  cd C:\NetVoucher
  powershell -ExecutionPolicy Bypass -File deploy\update-windows.ps1
  powershell -ExecutionPolicy Bypass -File deploy\update-windows.ps1 -Force
#>
param([switch]$Force)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$TaskName = 'NetVoucher'
Set-Location $Root

function Write-Step([string]$Message) { Write-Host ''; Write-Host "==> $Message" -ForegroundColor Cyan }

function Invoke-Checked([string]$What, [scriptblock]$Command) {
  & $Command
  if ($LASTEXITCODE -ne 0) { throw "$What thất bại (mã lỗi $LASTEXITCODE)." }
}

function Stop-NetVoucher {
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
    Where-Object { $_.CommandLine -like '*server\src\index.ts*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -Confirm:$false }
  Start-Sleep -Seconds 2
}

if (-not (Get-Command git -ErrorAction SilentlyContinue)) { throw 'Chưa có Git. Cài Git (winget install Git.Git), mở lại PowerShell rồi chạy lại.' }
if (-not (Test-Path (Join-Path $Root '.git'))) { throw 'Thư mục này không được tải bằng git clone nên không cập nhật bằng git được.' }
if (-not (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue)) {
  throw 'Chưa cài Net Voucher trên máy này. Chạy deploy\setup-windows.ps1 trước.'
}

$Port = 8080
$cfgPath = Join-Path $Root 'config.json'
if (Test-Path $cfgPath) {
  $cfg = [IO.File]::ReadAllText($cfgPath).TrimStart([char]0xFEFF) | ConvertFrom-Json
  if ($cfg.port) { $Port = [int]$cfg.port }
}

Write-Step '1/5 Kiểm tra bản mới'
Invoke-Checked 'Tải thông tin bản mới (git fetch)' { git fetch --quiet origin }
$dirty = git status --porcelain --untracked-files=no
if ($dirty) {
  throw "Có file mã nguồn bị sửa trực tiếp trên máy này nên không cập nhật tự động được:`n$($dirty -join "`n")`nHoàn tác bằng: git checkout -- . rồi chạy lại."
}
$local = (git rev-parse HEAD).Trim()
$remote = (git rev-parse '@{u}').Trim()
$hasNew = $local -ne $remote
if (-not $hasNew -and -not $Force) {
  Write-Host 'Đang là bản mới nhất, không cần cập nhật.' -ForegroundColor Green
  Write-Host 'Nếu đã lỡ "git pull" tay mà server chưa chạy mã mới, chạy lại kèm -Force.'
  exit 0
}
if ($hasNew) {
  Write-Host 'Các thay đổi sẽ được cập nhật:'
  git --no-pager log --oneline "$local..$remote"
} else {
  Write-Host 'Không có bản mới; -Force: vẫn cài thư viện, build và khởi động lại server.'
}

Write-Step '2/5 Dừng server và sao lưu CSDL'
Stop-NetVoucher
$db = Join-Path $Root 'data\netvoucher.db'
if (Test-Path $db) {
  $backupDir = Join-Path $Root 'data\backups'
  New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  foreach ($suffix in '', '-wal', '-shm') {
    if (Test-Path "$db$suffix") { Copy-Item "$db$suffix" (Join-Path $backupDir "netvoucher-$stamp-before-update.db$suffix") }
  }
  Write-Host "Đã sao lưu vào data\backups\netvoucher-$stamp-before-update.db"
}

try {
  Write-Step '3/5 Tải bản mới (git pull)'
  if ($hasNew) { Invoke-Checked 'Tải bản mới' { git pull --ff-only --quiet } } else { Write-Host 'Bỏ qua (không có bản mới).' }

  Write-Step '4/5 Cài thư viện và build giao diện'
  Invoke-Checked 'Cài thư viện' { npm ci --no-audit --no-fund }
  Invoke-Checked 'Build giao diện' { npm run build }
} catch {
  Write-Host ''
  Write-Host "Cập nhật lỗi: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host 'Khởi động lại server với mã hiện có...' -ForegroundColor Yellow
  Start-ScheduledTask -TaskName $TaskName
  exit 1
}

Write-Step '5/5 Khởi động lại server'
Start-ScheduledTask -TaskName $TaskName
$health = $null
for ($i = 0; $i -lt 30 -and -not $health; $i++) {
  Start-Sleep -Seconds 1
  try { $health = Invoke-RestMethod "http://127.0.0.1:$Port/api/health" -TimeoutSec 2 } catch { $health = $null }
}
if (-not $health) { throw "Server chưa chạy lại được. Xem log trong $Root\logs" }
Write-Host ("Đã cập nhật xong. Server đang chạy bản {0} (CSDL phiên bản {1})." -f $health.version, $health.schema) -ForegroundColor Green
