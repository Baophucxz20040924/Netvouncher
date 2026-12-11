#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Cài Net Voucher lên máy tính tiền bằng một lệnh, sau khi đã tải mã nguồn bằng git clone:
  cài thư viện, build giao diện, kiểm tra máy (tự tắt chế độ ngủ, Fast Startup, gỡ luật tường lửa chặn
  Node.js nếu có), rồi cài tác vụ tự chạy và mở cổng tường lửa cho mạng LAN.

.EXAMPLE
  git clone https://github.com/Baophucxz20040924/Netvouncher.git C:\NetVoucher
  cd C:\NetVoucher
  powershell -ExecutionPolicy Bypass -File deploy\setup-windows.ps1
  powershell -ExecutionPolicy Bypass -File deploy\setup-windows.ps1 -Port 8090
#>
param([int]$Port = 8080)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

function Write-Step([string]$Message) { Write-Host ''; Write-Host "==> $Message" -ForegroundColor Cyan }

function Invoke-Checked([string]$What, [scriptblock]$Command) {
  & $Command
  if ($LASTEXITCODE -ne 0) { throw "$What thất bại (mã lỗi $LASTEXITCODE)." }
}

if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
  throw 'Chưa có Node.js. Cài Node.js 24 LTS bản 64-bit (nodejs.org hoặc: winget install OpenJS.NodeJS.LTS), mở lại PowerShell rồi chạy lại.'
}

Write-Step '1/4 Cài thư viện (npm ci)'
Invoke-Checked 'Cài thư viện' { npm ci --no-audit --no-fund }

Write-Step '2/4 Build giao diện (npm run build)'
Invoke-Checked 'Build giao diện' { npm run build }

Write-Step '3/4 Kiểm tra máy tính tiền (tự sửa nguồn điện và luật tường lửa chặn Node.js nếu cần)'
& (Join-Path $PSScriptRoot 'precheck-windows.ps1') -Port $Port -Fix
if ($LASTEXITCODE -ne 0) {
  Write-Host ''
  Write-Host 'Còn mục [LỖI] ở trên phải sửa tay nên chưa cài. Sửa xong rồi chạy lại setup-windows.ps1.' -ForegroundColor Red
  exit 1
}

Write-Step '4/4 Cài tác vụ tự chạy và mở cổng'
& (Join-Path $PSScriptRoot 'install-windows.ps1') -Port $Port
