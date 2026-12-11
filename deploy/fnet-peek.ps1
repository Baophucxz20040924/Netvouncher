<#
.SYNOPSIS
  Xem cấu trúc và số tổng trong CSDL FNet bằng tài khoản CHỈ ĐỌC "netvoucher" (tạo bằng
  fnet-create-readonly-user.ps1). Chỉ chạy lệnh SELECT / DESCRIBE, không ghi gì.

.DESCRIPTION
  Kết quả in ra màn hình và lưu vào logs\fnet-peek-<thời điểm>.txt. Phần lớn là số tổng theo ngày /
  loại giao dịch, không có tên khách. Riêng mục "Ghi chú" có thể có tên hoặc số điện thoại do nhân viên gõ:
  xóa hoặc thay bằng xxx trước khi gửi cho người khác.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File deploy\fnet-peek.ps1
  powershell -ExecutionPolicy Bypass -File deploy\fnet-peek.ps1 -From 2026-11-26
#>
param([string]$From = '2026-11-26')

$ErrorActionPreference = 'Continue'
$Root = Split-Path -Parent $PSScriptRoot
$ConfigPath = Join-Path $Root 'config.json'
if (-not (Test-Path $ConfigPath)) { throw 'Chưa có config.json. Chạy deploy\fnet-create-readonly-user.ps1 trước.' }
$fnet = ([IO.File]::ReadAllText($ConfigPath).TrimStart([char]0xFEFF) | ConvertFrom-Json).fnet
if (-not $fnet) { throw 'config.json chưa có mục fnet. Chạy deploy\fnet-create-readonly-user.ps1 trước.' }
if ($From -notmatch '^\d{4}-\d{2}-\d{2}$') { throw '-From phải có dạng yyyy-MM-dd' }

$MysqlExe = 'C:\Program Files\MySQL\MySQL Server 5.7\bin\mysql.exe'
$svc = Get-CimInstance Win32_Service -Filter "Name LIKE 'MySQL%'" | Select-Object -First 1
if ($svc -and $svc.PathName -match '^"?(?<exe>[^"]*mysqld\.exe)') { $MysqlExe = Join-Path (Split-Path $Matches.exe) 'mysql.exe' }
if (-not (Test-Path $MysqlExe)) { throw "Không thấy $MysqlExe" }

$db = $fnet.database
$queries = [ordered]@{
  'Cấu trúc paymenttb'                     = 'DESCRIBE paymenttb'
  'Cấu trúc usertb'                        = 'DESCRIBE usertb'
  'Cấu trúc wallettb'                      = 'DESCRIBE wallettb'
  'Kiểu bảng và số dòng'                   = "SELECT TABLE_NAME, ENGINE, TABLE_ROWS, UPDATE_TIME FROM information_schema.TABLES WHERE TABLE_SCHEMA = '$db' AND TABLE_NAME IN ('paymenttb','usertb','wallettb','paymentwaittb','reportdaily')"
  'Mã giao dịch lớn nhất'                  = 'SELECT MIN(VoucherId) min_id, MAX(VoucherId) max_id, COUNT(*) total FROM paymenttb'
  "Số tổng theo ngày từ $From"             = "SELECT DATE(VoucherDate) ngay, PaymentType, Active, COUNT(*) so_dong, SUM(Amount) amount, SUM(AutoAmount) auto_amount, SUM(ServicePaid) service_paid, SUM(Amount < 0) so_dong_am FROM paymenttb WHERE VoucherDate >= '$From' GROUP BY ngay, PaymentType, Active ORDER BY ngay, PaymentType, Active"
  '15 giao dịch mới nhất (không có tên khách)' = 'SELECT VoucherId, VoucherNo, VoucherDate, VoucherTime, ServeDate, ServeTime, Amount, AutoAmount, TimeTotal, ServicePaid, Active, PaymentType, StaffId, PaymentWaitId, MachineName FROM paymenttb ORDER BY VoucherId DESC LIMIT 15'
  "Ghi chú hay gặp từ $From (KIỂM TRA TRƯỚC KHI GỬI)" = "SELECT PaymentType, LEFT(Note, 60) note, LEFT(UserNote, 60) user_note, COUNT(*) so_dong FROM paymenttb WHERE VoucherDate >= '$From' GROUP BY PaymentType, note, user_note ORDER BY so_dong DESC LIMIT 30"
}

New-Item -ItemType Directory -Force -Path (Join-Path $Root 'logs') | Out-Null
$Report = Join-Path $Root ("logs\fnet-peek-{0}.txt" -f (Get-Date -Format 'yyyyMMdd-HHmmss'))
$lines = New-Object System.Collections.Generic.List[string]

$env:MYSQL_PWD = $fnet.password
try {
  foreach ($title in $queries.Keys) {
    $lines.Add('')
    $lines.Add("===== $title")
    $out = & $MysqlExe -h $fnet.host -P $fnet.port -u $fnet.user --default-character-set=utf8 --table -e $queries[$title] $db 2>&1 | ForEach-Object { "$_" }
    foreach ($l in $out) { $lines.Add($l) }
  }
} finally {
  Remove-Item Env:\MYSQL_PWD -ErrorAction SilentlyContinue
}

$lines | ForEach-Object { Write-Host $_ }
[IO.File]::WriteAllLines($Report, $lines, (New-Object Text.UTF8Encoding $true))
Write-Host ''
Write-Host "Đã lưu vào $Report" -ForegroundColor Green
Write-Host 'Trước khi gửi: xem mục "Ghi chú hay gặp", xóa tên / số điện thoại khách nếu có.' -ForegroundColor Yellow
