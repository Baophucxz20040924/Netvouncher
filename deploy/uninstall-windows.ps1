#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Gỡ tác vụ tự chạy và luật tường lửa của Net Voucher. Dữ liệu (thư mục data\) được giữ nguyên.
#>
$ErrorActionPreference = 'Stop'
$TaskName = 'NetVoucher'

if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
}
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
  Where-Object { $_.CommandLine -like '*server\src\index.ts*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -Confirm:$false }
Get-NetFirewallRule -DisplayName 'NetVoucher*' -ErrorAction SilentlyContinue | Remove-NetFirewallRule

Write-Host 'Đã gỡ Net Voucher. Dữ liệu trong thư mục data\ vẫn được giữ nguyên.' -ForegroundColor Green
