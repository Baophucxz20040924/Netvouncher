<#
.SYNOPSIS
  Ghép sẵn tên đăng nhập cho toàn bộ hội viên FNet TRƯỚC khi chạy thật, từ file "Thống kê doanh thu".

.DESCRIPTION
  FNet mã hóa tên đăng nhập trong CSDL, nên tên phải lấy từ file Excel: mỗi dòng "Tiền nạp hội viên" trong file
  được khớp với giao dịch trong MySQL của FNet (cùng ngày, giờ, số tiền) để biết UserId nào mang tên nào.

  Script CHỈ tạo tài khoản với số dư 0 / điền tên cho tài khoản chưa xác nhận. KHÔNG cộng voucher, KHÔNG ghi
  tiền nạp. Chạy lại nhiều lần, hay chạy khi server đang chạy, đều an toàn.

  Cách lấy file: FNet -> Thống kê doanh thu -> chọn khoảng ngày dài nhất có thể (ví dụ từ 01/06/2025 tới hôm nay)
  -> xuất Excel. FNet không cho chọn dài thì xuất nhiều file (mỗi tháng một file) và truyền tất cả vào.

  Cần config.json có mục "fnet" (tạo bằng deploy\fnet-create-readonly-user.ps1).

.EXAMPLE
  cd C:\NetVoucher
  powershell -ExecutionPolicy Bypass -File deploy\fnet-seed-names.ps1 "C:\Users\Admin\Desktop\thong-ke-2025-2026.xlsx"
  powershell -ExecutionPolicy Bypass -File deploy\fnet-seed-names.ps1 "D:\tk\thang6.xlsx" "D:\tk\thang7.xlsx" "D:\tk\thang8.xlsx"
#>
param([Parameter(Mandatory = $true, ValueFromRemainingArguments = $true)][string[]]$Files)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Chưa có Node.js. Cài Node.js 24 LTS rồi chạy lại.' }
# @( ) để luôn là mảng: chỉ có một file thì PowerShell trả về chuỗi, "@paths" sẽ tách chuỗi thành từng ký tự.
$paths = @(foreach ($f in $Files) {
  if (-not (Test-Path -LiteralPath $f)) { throw "Không thấy file: $f" }
  (Resolve-Path -LiteralPath $f).Path
})

& node server\src\cli.ts fnet-seed-names @paths
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Host ''
Write-Host 'Xong. Mở trang admin -> Người chơi để xem danh sách tài khoản đã có tên.' -ForegroundColor Green
