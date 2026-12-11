#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Tạo tài khoản MySQL "netvoucher" CHỈ ĐỌC (quyền SELECT) trên CSDL của FNet, không cần mật khẩu root.

.DESCRIPTION
  Không đổi mật khẩu root, không ghi gì vào CSDL fnet. Các bước:
    1. Kiểm tra FNet đã tắt (MySQL sẽ khởi động lại 2 lần, mỗi lần vài giây).
    2. Dừng MySQL, sao lưu toàn bộ thư mục dữ liệu và file my.ini.
    3. Thêm tạm dòng init-file vào my.ini, bật MySQL: MySQL tự chạy file lệnh tạo tài khoản
       'netvoucher'@'localhost' và 'netvoucher'@'127.0.0.1' với quyền SELECT trên fnet.*.
    4. Đăng nhập thử bằng tài khoản mới, in ra quyền của nó.
    5. LUÔN trả my.ini về như cũ, xóa file lệnh (có mật khẩu), bật lại MySQL bình thường.
    6. Lưu thông tin kết nối vào config.json (mục "fnet") để Net Voucher dùng.
  Chạy lại lần nữa thì tài khoản được đặt mật khẩu mới, quyền vẫn chỉ SELECT.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File deploy\fnet-create-readonly-user.ps1
#>
param(
  [string]$Service = 'MySQL57',
  [string]$Database = 'fnet',
  [switch]$Force
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Latin1 = [Text.Encoding]::GetEncoding(28591)   # đọc / ghi my.ini giữ nguyên từng byte

function Write-Step([string]$Message) { Write-Host ''; Write-Host "==> $Message" -ForegroundColor Cyan }
function Write-Ok([string]$Message) { Write-Host "  [ĐẠT] $Message" -ForegroundColor Green }

function New-Password([int]$Length = 24) {
  $chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
  $bytes = New-Object byte[] $Length
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  -join ($bytes | ForEach-Object { $chars[$_ % $chars.Length] })
}

function Wait-ServiceState([string]$Name, [string]$State, [int]$Seconds = 60) {
  for ($i = 0; $i -lt $Seconds; $i++) {
    if ((Get-Service $Name).Status -eq $State) { return }
    Start-Sleep -Seconds 1
  }
  throw "Dịch vụ $Name không chuyển sang trạng thái $State sau $Seconds giây."
}

# ---------- 1. Tìm MySQL và kiểm tra FNet ----------
Write-Step '1/6 Tìm MySQL của FNet'
$svc = Get-CimInstance Win32_Service -Filter "Name='$Service'"
if (-not $svc) { throw "Không thấy dịch vụ $Service. Xem tên dịch vụ MySQL bằng: Get-Service *sql*" }
if ($svc.PathName -notmatch '^"?(?<exe>[^"]*mysqld\.exe)"?.*--defaults-file=(?:"(?<ini>[^"]+)"|(?<ini>\S+))') {
  throw "Không đọc được đường dẫn mysqld.exe / my.ini từ dịch vụ: $($svc.PathName)"
}
$MysqlExe = Join-Path (Split-Path $Matches.exe) 'mysql.exe'
$Ini = $Matches.ini
$iniText = $Latin1.GetString([IO.File]::ReadAllBytes($Ini))
$DataDir = ([regex]::Match($iniText, '(?m)^\s*datadir\s*=\s*"?(.+?)"?\s*$').Groups[1].Value) -replace '/', '\'
$portMatches = [regex]::Matches($iniText, '(?m)^\s*port\s*=\s*(\d+)')
$Port = if ($portMatches.Count) { [int]$portMatches[$portMatches.Count - 1].Groups[1].Value } else { 3306 }
if (-not (Test-Path $MysqlExe)) { throw "Không thấy $MysqlExe" }
if (-not $DataDir -or -not (Test-Path (Join-Path $DataDir $Database))) { throw "Không thấy CSDL $Database trong thư mục dữ liệu '$DataDir'." }
Write-Ok "my.ini: $Ini"
Write-Ok "Dữ liệu: $DataDir   |   cổng: $Port"

$fnetProcs = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -match '\\FNet' })
$fnetSvcs = @(Get-CimInstance Win32_Service | Where-Object { $_.PathName -match '\\FNet' -and $_.State -eq 'Running' })
if (($fnetProcs.Count -or $fnetSvcs.Count) -and -not $Force) {
  Write-Host ''
  Write-Host '  [LỖI] FNet đang chạy. MySQL sẽ tắt / bật lại 2 lần nên phải tắt FNet trước:' -ForegroundColor Red
  $fnetProcs | Select-Object -Unique Name | ForEach-Object { Write-Host "        - chương trình $($_.Name)" }
  $fnetSvcs | ForEach-Object { Write-Host "        - dịch vụ $($_.Name)  (tắt bằng: Stop-Service '$($_.Name)')" }
  Write-Host '  -> Làm lúc quán đóng cửa: thoát hẳn FNet Server rồi chạy lại script này.'
  exit 1
}

# ---------- 2. Dừng MySQL và sao lưu ----------
Write-Step '2/6 Dừng MySQL và sao lưu thư mục dữ liệu'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$Backup = Join-Path (Split-Path $DataDir) "NetVoucher-backup-$stamp"
Stop-Service $Service
Wait-ServiceState $Service 'Stopped'
New-Item -ItemType Directory -Path $Backup | Out-Null
Copy-Item $DataDir (Join-Path $Backup 'Data') -Recurse
Copy-Item $Ini (Join-Path $Backup 'my.ini')
Write-Ok "Đã sao lưu vào $Backup"

# ---------- 3-5. Tạo tài khoản bằng init-file, kiểm tra, rồi trả my.ini về như cũ ----------
$Password = New-Password
$InitSql = Join-Path (Split-Path $Ini) 'netvoucher-init.sql'
$hosts = "'netvoucher'@'localhost'", "'netvoucher'@'127.0.0.1'"
$sql = @()
foreach ($h in $hosts) {
  $sql += "CREATE USER IF NOT EXISTS $h IDENTIFIED BY '$Password';"
  $sql += "ALTER USER $h IDENTIFIED BY '$Password';"
  $sql += "REVOKE ALL PRIVILEGES, GRANT OPTION FROM $h;"
  $sql += "GRANT SELECT ON ``$Database``.* TO $h;"
}
$created = $false
$grants = $null
try {
  Write-Step '3/6 Bật MySQL kèm file lệnh tạo tài khoản chỉ đọc'
  # Mỗi lệnh một dòng, không chú thích, không BOM (yêu cầu của init-file trong MySQL 5.7).
  [IO.File]::WriteAllText($InitSql, ($sql -join "`n") + "`n", (New-Object Text.UTF8Encoding $false))
  $initLine = 'init-file="' + ($InitSql -replace '\\', '/') + '"'
  $re = [regex]'(?m)^\[mysqld\][ \t]*\r?$'
  if (-not $re.IsMatch($iniText)) { throw 'my.ini không có mục [mysqld].' }
  $patched = $re.Replace($iniText, "[mysqld]`r`n$initLine", 1)
  [IO.File]::WriteAllBytes($Ini, $Latin1.GetBytes($patched))
  Start-Service $Service
  Wait-ServiceState $Service 'Running'

  Write-Step '4/6 Đăng nhập thử bằng tài khoản netvoucher'
  $env:MYSQL_PWD = $Password
  for ($i = 0; $i -lt 30 -and -not $grants; $i++) {
    # PS 5.1: chuyển hướng stderr của chương trình ngoài khi đang ở chế độ Stop sẽ gây lỗi, nên hạ xuống Continue.
    $out = & {
      $ErrorActionPreference = 'Continue'
      & $MysqlExe -h 127.0.0.1 -P $Port -u netvoucher --batch --skip-column-names -e "SHOW GRANTS FOR CURRENT_USER(); SELECT COUNT(*) FROM $Database.paymenttb;" 2>$null
    }
    if ($LASTEXITCODE -eq 0) { $grants = $out } else { Start-Sleep -Seconds 1 }
  }
  if (-not $grants) { throw "Không đăng nhập được bằng tài khoản netvoucher. Xem file *.err trong $DataDir" }
  $grants | ForEach-Object { Write-Host "  $_" }
  $bad = @($grants | Where-Object { $_ -match '^GRANT ' -and $_ -notmatch '^GRANT (USAGE|SELECT) ON ' })
  if ($bad.Count) { throw "Tài khoản netvoucher có quyền ngoài SELECT: $($bad -join '; ')" }
  Write-Ok 'Tài khoản netvoucher chỉ có quyền SELECT (đọc)'
  $created = $true
} catch {
  Write-Host ''
  Write-Host "  [LỖI] $($_.Exception.Message)" -ForegroundColor Red
} finally {
  Remove-Item Env:\MYSQL_PWD -ErrorAction SilentlyContinue
  Write-Step '5/6 Trả my.ini về như cũ và bật lại MySQL bình thường'
  if ((Get-Service $Service).Status -ne 'Stopped') { Stop-Service $Service -Force; Wait-ServiceState $Service 'Stopped' }
  Copy-Item (Join-Path $Backup 'my.ini') $Ini -Force
  Remove-Item $InitSql -Force -ErrorAction SilentlyContinue
  Start-Service $Service
  Wait-ServiceState $Service 'Running'
  Write-Ok 'my.ini đã trả về nguyên bản, file lệnh đã xóa, MySQL đang chạy'
}

if (-not $created) {
  Write-Host ''
  Write-Host "Chưa tạo được tài khoản. MySQL đã chạy lại như cũ; bản sao lưu ở $Backup" -ForegroundColor Red
  exit 1
}

# ---------- 6. Lưu thông tin kết nối ----------
Write-Step '6/6 Lưu thông tin kết nối vào config.json'
$ConfigPath = Join-Path $Root 'config.json'
$config = [ordered]@{}
if (Test-Path $ConfigPath) {
  $existing = [IO.File]::ReadAllText($ConfigPath).TrimStart([char]0xFEFF) | ConvertFrom-Json
  foreach ($p in $existing.PSObject.Properties) { $config[$p.Name] = $p.Value }
}
$config['fnet'] = [ordered]@{ host = '127.0.0.1'; port = $Port; user = 'netvoucher'; password = $Password; database = $Database }
[IO.File]::WriteAllText($ConfigPath, ($config | ConvertTo-Json -Depth 5), (New-Object Text.UTF8Encoding $false))
Write-Ok "Đã lưu vào $ConfigPath (mục fnet). File này chỉ nằm trên máy, không đưa lên GitHub."

Write-Host ''
Write-Host 'Xong. Giờ có thể mở lại FNet Server.' -ForegroundColor Green
Write-Host "Bản sao lưu MySQL trước khi làm: $Backup (có dữ liệu khách, giữ trên máy, xóa khi thấy mọi thứ ổn)."
Write-Host 'Bước tiếp: powershell -ExecutionPolicy Bypass -File deploy\fnet-peek.ps1'
