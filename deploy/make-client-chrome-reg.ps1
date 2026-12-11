<#
.SYNOPSIS
  Tạo file client-chrome.reg cho image máy trạm: mở Chrome là vào thẳng trang Net Voucher,
  nút Home về trang này, và tắt việc Chrome đề nghị lưu mật khẩu trên máy dùng chung.

.DESCRIPTION
  Chạy trên máy tính tiền (tự lấy IP và cổng). Sau đó chép deploy\client-chrome.reg sang máy trạm
  ở chế độ ghi image, nhấp đúp để nạp, rồi lưu image. Kiểm tra bằng cách mở chrome://policy.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File deploy\make-client-chrome-reg.ps1
  powershell -ExecutionPolicy Bypass -File deploy\make-client-chrome-reg.ps1 -Ip 192.168.1.10 -Port 8080
#>
param([string]$Ip, [int]$Port)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot

if (-not $Port) {
  $Port = 8080
  $cfgPath = Join-Path $Root 'config.json'
  if (Test-Path $cfgPath) {
    $cfg = Get-Content $cfgPath -Raw | ConvertFrom-Json
    if ($cfg.port) { $Port = [int]$cfg.port }
  }
}

if (-not $Ip) {
  $route = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Sort-Object RouteMetric | Select-Object -First 1
  if (-not $route) { throw 'Không tìm thấy card mạng chính. Hãy truyền IP: -Ip 192.168.x.x' }
  $addr = Get-NetIPAddress -AddressFamily IPv4 -InterfaceIndex $route.InterfaceIndex | Where-Object { $_.IPAddress -notlike '169.254.*' } | Select-Object -First 1
  $Ip = $addr.IPAddress
  if ($addr.PrefixOrigin -eq 'Dhcp') {
    Write-Warning "IP $Ip đang là IP động (DHCP). Hãy cố định IP máy tính tiền trước, nếu không máy trạm sẽ mất kết nối khi IP đổi."
  }
}

$url = "http://${Ip}:$Port"
$reg = @"
Windows Registry Editor Version 5.00

[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Google\Chrome]
"RestoreOnStartup"=dword:00000004
"HomepageLocation"="$url"
"HomepageIsNewTabPage"=dword:00000000
"ShowHomeButton"=dword:00000001
"PasswordManagerEnabled"=dword:00000000

[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Google\Chrome\RestoreOnStartupURLs]
"1"="$url"
"@

$out = Join-Path $PSScriptRoot 'client-chrome.reg'
Set-Content -Path $out -Value $reg -Encoding Unicode
Write-Host "Đã tạo $out cho địa chỉ $url" -ForegroundColor Green
