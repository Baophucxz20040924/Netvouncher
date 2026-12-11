#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Làm trống dữ liệu Net Voucher sau thời gian chạy thử, để bắt đầu chạy thật.

.DESCRIPTION
  1. Dừng server Net Voucher.
  2. Sao lưu CSDL vào data\backups\netvoucher-<thời điểm>-before-reset.db.
  3. Xóa: người chơi, voucher, đơn đổi quà, lô import, dữ liệu đã đọc từ FNet, nhật ký thao tác.
     GIỮ: tài khoản admin / nhân viên, cài đặt, danh sách quà. (-All: xóa luôn, như mới cài.)
  4. Đánh dấu vị trí giao dịch mới nhất của FNet: tiền nạp TRƯỚC lúc này không bao giờ được cộng voucher.
  5. Bật lại server.

  Sau đó chạy deploy\fnet-seed-names.ps1 để ghép sẵn tên cho mọi hội viên (không cộng voucher).
  Lưu ý: số lượng tồn kho của quà không được trả lại cho các đơn đổi quà lúc chạy thử; chỉnh lại trong Gian hàng nếu cần.

.EXAMPLE
  cd C:\NetVoucher
  powershell -ExecutionPolicy Bypass -File deploy\reset-data.ps1
  powershell -ExecutionPolicy Bypass -File deploy\reset-data.ps1 -All
#>
param([switch]$All)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$TaskName = 'NetVoucher'
Set-Location $Root

$what = if ($All) { 'TOÀN BỘ dữ liệu (kể cả admin, nhân viên, cài đặt, quà)' } else { 'người chơi, voucher, đơn đổi quà, lịch sử import' }
Write-Host "Sắp xóa $what của Net Voucher. CSDL được sao lưu trước khi xóa." -ForegroundColor Yellow
$answer = Read-Host 'Gõ XOA (chữ hoa) rồi Enter để tiếp tục'
if ($answer -cne 'XOA') { Write-Host 'Đã hủy, không thay đổi gì.'; exit 1 }

$hasTask = [bool](Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue)
if ($hasTask) { Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue }
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
  Where-Object { $_.CommandLine -like '*server\src\index.ts*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -Confirm:$false }
Start-Sleep -Seconds 2

$cliArgs = @('server\src\cli.ts', 'reset-data', '--yes')
if ($All) { $cliArgs += '--all' }
& node @cliArgs
$code = $LASTEXITCODE

if ($hasTask) {
  Start-ScheduledTask -TaskName $TaskName
  Write-Host 'Đã bật lại server.'
}
if ($code -ne 0) { Write-Host 'Làm trống dữ liệu bị lỗi (xem dòng Lỗi ở trên). Dữ liệu cũ vẫn còn nguyên hoặc có trong data\backups.' -ForegroundColor Red; exit $code }
Write-Host ''
Write-Host 'Bước tiếp: ghép tên cho hội viên bằng deploy\fnet-seed-names.ps1 <file Thống kê doanh thu>.' -ForegroundColor Green
