<#
  Được Task Scheduler gọi khi bật máy. Chạy server và tự khởi động lại sau 5 giây nếu server dừng.
  Log mỗi lần chạy nằm trong thư mục logs\, tự xóa log cũ hơn 30 ngày.
#>
param([Parameter(Mandatory = $true)][string]$NodePath)

$Root = Split-Path -Parent $PSScriptRoot
$Logs = Join-Path $Root 'logs'
$Entry = Join-Path $Root 'server\src\index.ts'
New-Item -ItemType Directory -Force -Path $Logs | Out-Null
$env:NODE_ENV = 'production'

while ($true) {
  Get-ChildItem -Path $Logs -Filter 'server-*.log' -ErrorAction SilentlyContinue |
    Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-30) } |
    Remove-Item -Force -ErrorAction SilentlyContinue

  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  Start-Process -FilePath $NodePath -ArgumentList "`"$Entry`"" -WorkingDirectory $Root -NoNewWindow -Wait `
    -RedirectStandardOutput (Join-Path $Logs "server-$stamp.log") `
    -RedirectStandardError (Join-Path $Logs "server-$stamp.err.log")

  Start-Sleep -Seconds 5
}
