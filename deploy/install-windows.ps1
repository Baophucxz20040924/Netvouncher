#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Cài Net Voucher lên máy tính tiền: tự chạy khi bật máy (Task Scheduler, tài khoản SYSTEM,
  không cần ai đăng nhập), tự chạy lại nếu bị lỗi, và mở cổng tường lửa chỉ cho mạng LAN.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File deploy\install-windows.ps1
  powershell -ExecutionPolicy Bypass -File deploy\install-windows.ps1 -Port 8090
#>
param([int]$Port = 8080)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$TaskName = 'NetVoucher'

function Write-Step([string]$Message) { Write-Host "==> $Message" -ForegroundColor Cyan }

# 1. Node.js: ưu tiên runtime\node.exe đóng gói kèm, nếu không có thì dùng Node đã cài trên máy.
$Node = Join-Path $Root 'runtime\node.exe'
if (-not (Test-Path $Node)) {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if (-not $cmd) { throw 'Chưa có Node.js. Hãy cài Node.js 24 LTS (64-bit) rồi chạy lại script này.' }
  $Node = $cmd.Source
}
$version = (& $Node --version).Trim()
if ([int]($version.TrimStart('v').Split('.')[0]) -lt 24) { throw "Cần Node.js 24 trở lên (máy đang có $version)." }
Write-Step "Node.js: $Node ($version)"

# 2. Kiểm tra đã có bản build và thư viện.
if (-not (Test-Path (Join-Path $Root 'web\dist\index.html'))) { throw 'Thiếu giao diện đã build (web\dist). Chạy "npm run build" trước.' }
if (-not (Test-Path (Join-Path $Root 'node_modules\fastify'))) { throw 'Thiếu thư mục node_modules. Chạy "npm install" trước.' }

# 3. config.json (giữ nguyên nếu đã có; -Port truyền vào sẽ ghi đè cổng).
$ConfigPath = Join-Path $Root 'config.json'
$config = [ordered]@{ port = $Port; host = '0.0.0.0'; dataDir = 'data' }
if (Test-Path $ConfigPath) {
  $existing = Get-Content $ConfigPath -Raw | ConvertFrom-Json
  foreach ($p in $existing.PSObject.Properties) { $config[$p.Name] = $p.Value }
  if ($PSBoundParameters.ContainsKey('Port')) { $config.port = $Port } else { $Port = [int]$config.port }
}
[IO.File]::WriteAllText($ConfigPath, ($config | ConvertTo-Json), (New-Object Text.UTF8Encoding $false))
Write-Step "Cấu hình: $ConfigPath (cổng $Port)"

# 4. Dừng bản đang chạy (nếu cài lại / cập nhật).
if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
}
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
  Where-Object { $_.CommandLine -like '*server\src\index.ts*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -Confirm:$false }
Start-Sleep -Seconds 1

$listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($listener) {
  $owner = Get-Process -Id $listener.OwningProcess -ErrorAction SilentlyContinue
  throw "Cổng $Port đang được dùng bởi '$($owner.ProcessName)'. Chọn cổng khác, ví dụ: -Port 8090"
}

# 5. Tác vụ tự chạy khi bật máy.
$runner = Join-Path $PSScriptRoot 'run-server.ps1'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -WorkingDirectory $Root `
  -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$runner`" -NodePath `"$Node`""
$trigger = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings `
  -Description 'Net Voucher - tích voucher và đổi quà cho quán net' | Out-Null
Write-Step "Đã tạo tác vụ '$TaskName' (tự chạy khi bật máy)"

# 6. Tường lửa: chỉ cho máy trong cùng mạng LAN.
Get-NetFirewallRule -DisplayName 'NetVoucher*' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName "NetVoucher $Port" -Direction Inbound -Protocol TCP -LocalPort $Port `
  -Action Allow -Profile Any -RemoteAddress LocalSubnet | Out-Null
Write-Step "Đã mở cổng $Port cho mạng LAN (LocalSubnet)"

# 7. Khởi động và kiểm tra.
Start-ScheduledTask -TaskName $TaskName
$ok = $false
for ($i = 0; $i -lt 30 -and -not $ok; $i++) {
  Start-Sleep -Seconds 1
  try { $ok = (Invoke-RestMethod "http://127.0.0.1:$Port/api/health" -TimeoutSec 2).ok } catch { $ok = $false }
}
if (-not $ok) { throw "Ứng dụng chưa chạy được. Xem log trong $Root\logs" }
Write-Step 'Net Voucher đang chạy.'

Write-Host ''
Write-Host 'Địa chỉ cho máy trạm:' -ForegroundColor Green
Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | ForEach-Object {
  $kind = if ($_.PrefixOrigin -eq 'Dhcp') { 'IP ĐỘNG (DHCP) - cần cố định trước khi ghi image máy trạm!' } else { 'IP tĩnh' }
  Write-Host ("  http://{0}:{1}   ({2}: {3})" -f $_.IPAddress, $Port, $_.InterfaceAlias, $kind)
}
Write-Host ''
Write-Host 'Bước tiếp theo:' -ForegroundColor Green
Write-Host "  1. Trên máy này, mở http://localhost:$Port/admin/setup để tạo tài khoản quản trị."
Write-Host '  2. Chạy deploy\make-client-chrome-reg.ps1 để tạo file cấu hình Chrome cho image máy trạm.'
