#Requires -Version 5.1
<#
.SYNOPSIS
  Kiểm tra máy tính tiền TRƯỚC KHI cài Net Voucher: máy có đủ điều kiện để host cho cả quán không.

.DESCRIPTION
  Kiểm tra: Windows 10/11 64-bit, RAM, ổ đĩa, thư mục cài, múi giờ; máy không tự ngủ; Node.js 24;
  đủ bộ cài (node_modules, web\dist); IP cố định, card mạng, router; cổng còn trống; tường lửa
  không có luật chặn Node.js; dịch vụ Task Scheduler đang chạy.

  Mặc định chỉ ĐỌC, không thay đổi gì trên máy. Thêm -Fix (mở PowerShell bằng "Run as Administrator")
  để tự sửa: tắt chế độ ngủ / ngủ đông khi cắm điện, tắt Fast Startup, gỡ luật tường lửa đang chặn node.exe.
  Kết quả được lưu vào logs\precheck-<thời điểm>.txt.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File deploy\precheck-windows.ps1
  powershell -ExecutionPolicy Bypass -File deploy\precheck-windows.ps1 -Port 8090
  powershell -ExecutionPolicy Bypass -File deploy\precheck-windows.ps1 -Fix
#>
param([switch]$Fix, [int]$Port)

$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'
# Gọi tới cổng trên chính máy này thì không đi qua proxy (nếu máy có cài proxy).
[Net.WebRequest]::DefaultWebProxy = New-Object Net.WebProxy

$Root = Split-Path -Parent $PSScriptRoot
$LogDir = Join-Path $Root 'logs'
$IsAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator)

if ($Fix -and -not $IsAdmin) {
  Write-Host 'Muốn tự sửa (-Fix) cần mở PowerShell bằng "Run as Administrator" rồi chạy lại.' -ForegroundColor Red
  exit 2
}

# Cổng sẽ dùng: tham số -Port, nếu không thì cổng trong config.json (khi cài lại), mặc định 8080.
if (-not $PSBoundParameters.ContainsKey('Port')) {
  $Port = 8080
  $cfgPath = Join-Path $Root 'config.json'
  if (Test-Path $cfgPath) {
    try {
      $cfg = [IO.File]::ReadAllText($cfgPath).TrimStart([char]0xFEFF) | ConvertFrom-Json -ErrorAction Stop
      if ($cfg.port) { $Port = [int]$cfg.port }
    } catch { }
  }
}

$script:Results = New-Object System.Collections.Generic.List[object]
$script:PendingFixes = New-Object System.Collections.Generic.List[object]
$script:Group = ''

$Label = @{ OK = '[ĐẠT]  '; WARN = '[LƯU Ý]'; FAIL = '[LỖI]  '; INFO = '[--]   ' }
$Color = @{ OK = 'Green'; WARN = 'Yellow'; FAIL = 'Red'; INFO = 'Gray' }

function Write-Section([string]$Title) {
  $script:Group = $Title
  Write-Host ''
  Write-Host ('== ' + $Title) -ForegroundColor Cyan
}

function Add-Result {
  param(
    [ValidateSet('OK', 'WARN', 'FAIL', 'INFO')][string]$Status,
    [string]$Name,
    [string]$Detail = '',
    [string]$Hint = ''
  )
  $script:Results.Add([pscustomobject]@{ Group = $script:Group; Status = $Status; Name = $Name; Detail = $Detail; Hint = $Hint })
  $line = '  {0} {1}' -f $Label[$Status], $Name
  if ($Detail) { $line += ': ' + $Detail }
  Write-Host $line -ForegroundColor $Color[$Status]
  if ($Hint) { Write-Host ('          -> ' + $Hint) -ForegroundColor DarkGray }
}

function Add-Fix([string]$What, [scriptblock]$Action) {
  $script:PendingFixes.Add([pscustomobject]@{ What = $What; Action = $Action })
}

# Giá trị "khi cắm điện" (AC) của một cài đặt ngủ, tính bằng giây; 0 = không bao giờ.
# powercfg in nhãn theo ngôn ngữ Windows nên chỉ đọc các số 0x...: nhỏ nhất, lớn nhất, bước, AC, DC.
function Get-AcPowerSeconds([string]$Setting) {
  $out = (& powercfg /q SCHEME_CURRENT SUB_SLEEP $Setting 2>$null) -join "`n"
  $hex = @([regex]::Matches($out, '0x[0-9a-fA-F]{8}') | ForEach-Object { $_.Value })
  if ($hex.Count -lt 4) { return $null }
  return [Convert]::ToInt64($hex[3], 16)
}

Write-Host 'Net Voucher - kiểm tra máy tính tiền trước khi cài' -ForegroundColor White
Write-Host ('Thư mục: {0}   |   Cổng dự định: {1}' -f $Root, $Port)

# ---------------------------------------------------------------------------------------------------------
Write-Section 'Máy tính tiền'

$os = Get-CimInstance Win32_OperatingSystem
$osVer = [version]$os.Version
$osText = '{0} {1}, bản dựng {2}' -f $os.Caption, $os.OSArchitecture, $os.BuildNumber
if ($osVer.Major -ge 10 -and [Environment]::Is64BitOperatingSystem) {
  Add-Result OK 'Hệ điều hành' $osText
} else {
  Add-Result FAIL 'Hệ điều hành' $osText 'Cần Windows 10 hoặc 11 bản 64-bit. Node.js 24 không chạy trên Windows 7/8.1 hoặc bản 32-bit.'
  Write-Host ''
  Write-Host 'Máy này không cài được Net Voucher nên dừng kiểm tra tại đây.' -ForegroundColor Red
  exit 1
}

$ramGb = [math]::Round($os.TotalVisibleMemorySize / 1MB, 1)
if ($ramGb -lt 2) {
  Add-Result WARN 'Bộ nhớ RAM' ('{0} GB' -f $ramGb) 'Hơi ít: ứng dụng cần khoảng 150 MB, nhưng máy còn chạy FNet và phần mềm khác.'
} else {
  Add-Result OK 'Bộ nhớ RAM' ('{0} GB' -f $ramGb)
}

$qualifier = Split-Path -Qualifier $Root
$disk = Get-CimInstance Win32_LogicalDisk -Filter ("DeviceID='{0}'" -f $qualifier) -ErrorAction SilentlyContinue
if ($disk) {
  $freeGb = [math]::Round($disk.FreeSpace / 1GB, 1)
  $diskText = 'Ổ {0} còn trống {1} GB' -f $qualifier, $freeGb
  if ($freeGb -lt 0.5) { Add-Result FAIL 'Ổ đĩa' $diskText 'Dọn bớt ổ đĩa: CSDL và bản sao lưu cần chỗ trống.' }
  elseif ($freeGb -lt 2) { Add-Result WARN 'Ổ đĩa' $diskText 'Sắp đầy, nên dọn bớt.' }
  else { Add-Result OK 'Ổ đĩa' $diskText }
}

if ($Root -match 'OneDrive') {
  Add-Result FAIL 'Thư mục cài đặt' $Root 'Nằm trong OneDrive: file có thể chỉ nằm trên mây nên ứng dụng chạy nền không mở được. Chép sang C:\NetVoucher.'
} elseif ($Root -like ($env:SystemDrive + '\Users\*')) {
  Add-Result WARN 'Thư mục cài đặt' $Root 'Nên chép sang C:\NetVoucher để không phụ thuộc tài khoản Windows của ai.'
} else {
  Add-Result OK 'Thư mục cài đặt' $Root
}

$tz = [TimeZoneInfo]::Local
if ($tz.BaseUtcOffset -eq [TimeSpan]::FromHours(7)) {
  Add-Result OK 'Múi giờ' $tz.DisplayName
} else {
  Add-Result WARN 'Múi giờ' $tz.DisplayName 'Nên đặt (UTC+07:00) Bangkok, Hanoi, Jakarta: Settings > Time & language > Date & time.'
}
Add-Result INFO 'Giờ hệ thống' (Get-Date -Format 'dd/MM/yyyy HH:mm:ss') 'Đối chiếu với giờ trên điện thoại. Giờ máy sai thì giờ trên đơn đổi quà và nhật ký cũng sai.'

$schedule = Get-Service -Name Schedule -ErrorAction SilentlyContinue
if ($schedule -and "$($schedule.Status)" -eq 'Running') {
  Add-Result OK 'Dịch vụ Task Scheduler' 'Đang chạy (cần để ứng dụng tự chạy khi bật máy)'
} else {
  Add-Result FAIL 'Dịch vụ Task Scheduler' 'Không chạy' 'Ứng dụng tự chạy khi bật máy nhờ Task Scheduler. Mở services.msc, bật lại dịch vụ Task Scheduler.'
}

# ---------------------------------------------------------------------------------------------------------
Write-Section 'Nguồn điện (máy tính tiền phải luôn thức)'

$sleepAc = Get-AcPowerSeconds 'STANDBYIDLE'
if ($null -eq $sleepAc) {
  Add-Result INFO 'Chế độ ngủ' 'Không đọc được cấu hình nguồn điện'
} elseif ($sleepAc -eq 0) {
  Add-Result OK 'Chế độ ngủ khi cắm điện' 'Không bao giờ ngủ'
} else {
  Add-Result FAIL 'Chế độ ngủ khi cắm điện' ('Tự ngủ sau {0} phút không dùng' -f [math]::Round($sleepAc / 60)) 'Máy ngủ thì máy trạm không vào được trang voucher. Chạy với -Fix, hoặc Settings > System > Power > Sleep: Never.'
  Add-Fix 'Tắt chế độ ngủ khi cắm điện' { powercfg /change standby-timeout-ac 0 }
}

$hibernateOff = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Power' -Name HibernateEnabled -ErrorAction SilentlyContinue).HibernateEnabled -eq 0
$hibernateAc = Get-AcPowerSeconds 'HIBERNATEIDLE'
if ($hibernateOff) {
  Add-Result OK 'Ngủ đông khi cắm điện' 'Đã tắt chức năng ngủ đông'
} elseif ($null -eq $hibernateAc -or $hibernateAc -eq 0) {
  Add-Result OK 'Ngủ đông khi cắm điện' 'Không bao giờ'
} else {
  Add-Result FAIL 'Ngủ đông khi cắm điện' ('Tự ngủ đông sau {0} phút không dùng' -f [math]::Round($hibernateAc / 60)) 'Chạy với -Fix để tắt.'
  Add-Fix 'Tắt ngủ đông khi cắm điện' { powercfg /change hibernate-timeout-ac 0 }
}

$hiberboot = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Power' -Name HiberbootEnabled -ErrorAction SilentlyContinue).HiberbootEnabled
if ($hibernateOff -or $hiberboot -ne 1) {
  Add-Result OK 'Fast Startup' 'Đã tắt: mỗi lần bật máy là khởi động lại từ đầu'
} else {
  Add-Result WARN 'Fast Startup' 'Đang bật' 'Khi bật Fast Startup, Shut down rồi bật lại thực chất là đánh thức máy từ ngủ đông nên ứng dụng không được khởi động lại từ đầu. Chạy với -Fix để tắt.'
  Add-Fix 'Tắt Fast Startup' {
    Set-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Power' -Name HiberbootEnabled -Value 0 -Type DWord
  }
}

if (@(Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue).Count -gt 0) {
  Add-Result INFO 'Pin' 'Máy có pin (laptop)' 'Luôn cắm sạc. Script chỉ kiểm tra cài đặt khi cắm điện.'
}

# ---------------------------------------------------------------------------------------------------------
Write-Section 'Node.js và bộ cài'

$Node = Join-Path $Root 'runtime\node.exe'
if (-not (Test-Path $Node)) {
  $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
  $Node = if ($nodeCmd) { $nodeCmd.Source } else { $null }
}
if (-not $Node) {
  Add-Result FAIL 'Node.js' 'Chưa cài' 'Cài Node.js 24 LTS bản Windows 64-bit (.msi) từ nodejs.org, để mặc định, rồi mở lại PowerShell.'
} else {
  $nodeVer = ((& $Node --version 2>$null) -join '').Trim()
  $major = 0
  [void][int]::TryParse($nodeVer.TrimStart('v').Split('.')[0], [ref]$major)
  if ($major -ge 24) {
    Add-Result OK 'Node.js' ('{0} ({1})' -f $nodeVer, $Node)
    & $Node --no-warnings -e "require('node:sqlite')" 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) {
      Add-Result OK 'SQLite trong Node.js' 'Có sẵn'
    } else {
      Add-Result FAIL 'SQLite trong Node.js' 'Không dùng được' 'Cài lại Node.js 24 LTS bản 64-bit.'
    }
  } else {
    Add-Result FAIL 'Node.js' ('{0} ({1})' -f $nodeVer, $Node) 'Cần Node.js 24 trở lên. Cài Node.js 24 LTS bản 64-bit từ nodejs.org.'
  }
}

$missing = @()
if (-not (Test-Path (Join-Path $Root 'server\src\index.ts'))) { $missing += 'server\src (mã nguồn)' }
if (-not (Test-Path (Join-Path $Root 'node_modules\fastify')) -or -not (Test-Path (Join-Path $Root 'node_modules\xlsx'))) {
  $missing += 'node_modules (chạy npm install)'
}
if (-not (Test-Path (Join-Path $Root 'web\dist\index.html'))) { $missing += 'web\dist (chạy npm run build)' }
if ($missing.Count) {
  Add-Result FAIL 'Bộ cài' ('Thiếu ' + ($missing -join ', ')) 'Trên máy phát triển chạy npm install và npm run build, rồi chép lại cả thư mục.'
} else {
  Add-Result OK 'Bộ cài' 'Đủ mã nguồn, thư viện và giao diện đã build'
}

# ---------------------------------------------------------------------------------------------------------
Write-Section 'Mạng LAN và địa chỉ IP'

$LanIp = $null
$route = Get-NetRoute -AddressFamily IPv4 -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Sort-Object RouteMetric | Select-Object -First 1
if (-not $route) {
  Add-Result FAIL 'Kết nối mạng' 'Không có card mạng nào nối tới router' 'Kiểm tra dây mạng và card mạng của máy tính tiền.'
} else {
  $ifIndex = $route.InterfaceIndex
  $adapter = Get-NetAdapter -InterfaceIndex $ifIndex -ErrorAction SilentlyContinue
  $addr = Get-NetIPAddress -AddressFamily IPv4 -InterfaceIndex $ifIndex -ErrorAction SilentlyContinue |
    Where-Object { $_.IPAddress -notlike '169.254.*' } | Select-Object -First 1
  $ipIf = Get-NetIPInterface -AddressFamily IPv4 -InterfaceIndex $ifIndex -ErrorAction SilentlyContinue
  $LanIp = $addr.IPAddress

  $adapterText = '{0} ({1}, {2})' -f $adapter.Name, $adapter.InterfaceDescription, $adapter.LinkSpeed
  if ("$($adapter.PhysicalMediaType)" -match '802\.11|Wireless') {
    Add-Result WARN 'Card mạng chính' $adapterText 'Máy tính tiền đang dùng Wi-Fi. Nên cắm dây mạng để máy trạm kết nối ổn định.'
  } else {
    Add-Result OK 'Card mạng chính' $adapterText
  }

  $ipText = '{0}/{1}, router {2}' -f $LanIp, $addr.PrefixLength, $route.NextHop
  if ("$($addr.AddressState)" -eq 'Duplicate') {
    Add-Result FAIL 'Địa chỉ IP' ($ipText + ', BỊ TRÙNG với một máy khác') 'Đổi sang một IP chưa máy nào dùng.'
  } elseif ("$($ipIf.Dhcp)" -eq 'Enabled') {
    Add-Result WARN 'Địa chỉ IP' ($ipText + ', IP động (DHCP)') 'Nếu đã đặt DHCP Reservation cho máy này trên router thì bỏ qua. Nếu chưa, hãy cố định IP trước khi cài (README, mục Cố định IP); nếu không, IP có thể đổi sau khi khởi động lại và máy trạm mất kết nối.'
  } else {
    Add-Result OK 'Địa chỉ IP' ($ipText + ', IP tĩnh')
    $dns = @((Get-DnsClientServerAddress -InterfaceIndex $ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue).ServerAddresses)
    if (-not $dns.Count) {
      Add-Result WARN 'DNS' 'Chưa đặt' 'Máy tính tiền có thể mất Internet. Đặt DNS là IP router hoặc 8.8.8.8.'
    } else {
      Add-Result OK 'DNS' ($dns -join ', ')
    }
  }

  if (Test-Connection -ComputerName $route.NextHop -Count 1 -Quiet -ErrorAction SilentlyContinue) {
    Add-Result OK 'Kết nối tới router' ('{0} trả lời' -f $route.NextHop)
  } else {
    Add-Result WARN 'Kết nối tới router' ('{0} không trả lời ping' -f $route.NextHop) 'Có thể router chặn ping. Nếu máy vẫn vào mạng bình thường thì bỏ qua.'
  }

  $others = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
      Where-Object { $_.InterfaceIndex -ne $ifIndex -and $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' })
  foreach ($o in $others) {
    Add-Result INFO 'Card mạng khác' ('{0}: {1}' -f $o.InterfaceAlias, $o.IPAddress) 'Máy trạm không dùng địa chỉ này.'
  }
  Add-Result INFO 'Địa chỉ máy trạm sẽ dùng' ('http://{0}:{1}' -f $LanIp, $Port)
}

# ---------------------------------------------------------------------------------------------------------
Write-Section ('Cổng {0} và tường lửa' -f $Port)

$listeners = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
if (-not $listeners.Count) {
  Add-Result OK ('Cổng {0}' -f $Port) 'Đang trống, dùng được'
} else {
  $health = $null
  try { $health = Invoke-RestMethod -Uri ('http://127.0.0.1:{0}/api/health' -f $Port) -TimeoutSec 4 -ErrorAction Stop } catch { }
  if ($health -and $health.ok) {
    Add-Result INFO ('Cổng {0}' -f $Port) 'Net Voucher đã chạy ở cổng này (đã cài trước đó); cài lại sẽ thay thế bản đang chạy'
  } else {
    $ownerProc = Get-Process -Id $listeners[0].OwningProcess -ErrorAction SilentlyContinue
    $ownerName = if ($ownerProc) { '{0} (PID {1})' -f $ownerProc.ProcessName, $ownerProc.Id } else { 'PID ' + $listeners[0].OwningProcess }
    Add-Result FAIL ('Cổng {0}' -f $Port) ('Đang bị chương trình khác dùng: {0}' -f $ownerName) 'Chọn cổng khác, ví dụ 8090: kiểm tra lại bằng precheck-windows.ps1 -Port 8090, rồi cài bằng install-windows.ps1 -Port 8090.'
  }
}

$fwOn = @(Get-NetFirewallProfile -ErrorAction SilentlyContinue | Where-Object { "$($_.Enabled)" -eq 'True' })
if ($fwOn.Count) {
  Add-Result INFO 'Tường lửa Windows' ('Đang bật cho mạng {0}; bước cài đặt sẽ tự mở cổng {1} cho mạng LAN' -f (($fwOn | ForEach-Object { $_.Name }) -join ', '), $Port)
} else {
  Add-Result INFO 'Tường lửa Windows' 'Đang tắt'
}

# Luật CHẶN được ưu tiên hơn luật cho phép. Windows tự tạo luật chặn node.exe khi ai đó bấm Cancel
# ở hộp thoại "Windows Defender Firewall has blocked some features".
$isInboundBlock = { "$($_.Action)" -eq 'Block' -and "$($_.Direction)" -eq 'Inbound' -and "$($_.Enabled)" -eq 'True' }
$nodeBlocks = @(Get-NetFirewallApplicationFilter -ErrorAction SilentlyContinue | Where-Object { $_.Program -like '*node.exe' } |
    Get-NetFirewallRule -ErrorAction SilentlyContinue | Where-Object $isInboundBlock)
if ($nodeBlocks.Count) {
  Add-Result FAIL 'Luật chặn Node.js' ('{0} luật đang CHẶN node.exe: {1}' -f $nodeBlocks.Count, (($nodeBlocks | ForEach-Object { $_.DisplayName }) -join '; ')) 'Thường do ai đó bấm Cancel khi Windows hỏi quyền mạng cho Node.js. Luật chặn được ưu tiên nên máy trạm sẽ không vào được. Chạy với -Fix để gỡ.'
  $blockNames = @($nodeBlocks | ForEach-Object { $_.Name })
  Add-Fix 'Gỡ các luật tường lửa đang chặn node.exe' { foreach ($n in $blockNames) { Remove-NetFirewallRule -Name $n } }.GetNewClosure()
} else {
  Add-Result OK 'Luật chặn Node.js' 'Không có'
}

$portBlocks = @(Get-NetFirewallPortFilter -ErrorAction SilentlyContinue |
    Where-Object { "$($_.Protocol)" -eq 'TCP' -and @($_.LocalPort) -contains "$Port" } |
    Get-NetFirewallRule -ErrorAction SilentlyContinue | Where-Object $isInboundBlock)
if ($portBlocks.Count) {
  Add-Result FAIL ('Luật chặn cổng {0}' -f $Port) (($portBlocks | ForEach-Object { $_.DisplayName }) -join '; ') 'Mở Windows Defender Firewall > Advanced settings > Inbound Rules và tắt các luật này, hoặc chọn cổng khác.'
} else {
  Add-Result OK ('Luật chặn cổng {0}' -f $Port) 'Không có'
}

try {
  $fwProducts = @(Get-CimInstance -Namespace 'root/SecurityCenter2' -ClassName FirewallProduct -ErrorAction Stop)
  $avProducts = @(Get-CimInstance -Namespace 'root/SecurityCenter2' -ClassName AntiVirusProduct -ErrorAction Stop |
      Where-Object { $_.displayName -notmatch 'Windows Defender|Microsoft Defender' })
  if ($fwProducts.Count) {
    Add-Result WARN 'Phần mềm tường lửa khác' (($fwProducts | ForEach-Object { $_.displayName } | Sort-Object -Unique) -join ', ') ('Sau khi cài, phải mở cổng TCP {0} cho mạng LAN trong phần mềm này nữa, nếu không máy trạm vẫn bị chặn.' -f $Port)
  }
  if ($avProducts.Count) {
    Add-Result INFO 'Phần mềm diệt virus' (($avProducts | ForEach-Object { $_.displayName } | Sort-Object -Unique) -join ', ') 'Nếu sau khi cài máy trạm không vào được, kiểm tra phần bảo vệ mạng của phần mềm này.'
  }
} catch { }

# ---------------------------------------------------------------------------------------------------------
$ok = @($Results | Where-Object { $_.Status -eq 'OK' }).Count
$warn = @($Results | Where-Object { $_.Status -eq 'WARN' }).Count
$fail = @($Results | Where-Object { $_.Status -eq 'FAIL' }).Count

Write-Host ''
Write-Host '== Tổng kết' -ForegroundColor Cyan
$summaryColor = if ($fail) { 'Red' } elseif ($warn) { 'Yellow' } else { 'Green' }
Write-Host ('  {0} mục đạt, {1} mục cần lưu ý, {2} mục lỗi' -f $ok, $warn, $fail) -ForegroundColor $summaryColor
if ($fail) {
  Write-Host '  Cần xử lý các mục [LỖI] trước khi cài.' -ForegroundColor Red
} else {
  Write-Host '  Máy đủ điều kiện để cài. Bước tiếp theo (PowerShell "Run as Administrator"):' -ForegroundColor Green
  $installCmd = 'powershell -ExecutionPolicy Bypass -File deploy\install-windows.ps1'
  if ($Port -ne 8080) { $installCmd += ' -Port ' + $Port }
  Write-Host ('    ' + $installCmd) -ForegroundColor Green
}

# Lưu báo cáo.
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$report = New-Object System.Collections.Generic.List[string]
$report.Add('Net Voucher - kiểm tra máy tính tiền trước khi cài')
$report.Add(('Thời điểm: {0:dd/MM/yyyy HH:mm:ss}   Máy: {1}   Cổng dự định: {2}' -f (Get-Date), $env:COMPUTERNAME, $Port))
$report.Add(('Thư mục: {0}' -f $Root))
$reportLabel = @{ OK = 'ĐẠT'; WARN = 'LƯU Ý'; FAIL = 'LỖI'; INFO = '--' }
$currentGroup = ''
foreach ($r in $Results) {
  if ($r.Group -ne $currentGroup) { $report.Add(''); $report.Add('== ' + $r.Group); $currentGroup = $r.Group }
  $report.Add(('  [{0}] {1}{2}' -f $reportLabel[$r.Status], $r.Name, $(if ($r.Detail) { ': ' + $r.Detail } else { '' })))
  if ($r.Hint) { $report.Add('        -> ' + $r.Hint) }
}
$report.Add('')
$report.Add(('Tổng kết: {0} đạt, {1} lưu ý, {2} lỗi' -f $ok, $warn, $fail))
$utf8Bom = New-Object Text.UTF8Encoding $true
$reportPath = Join-Path $LogDir ('precheck-{0}.txt' -f $stamp)
try {
  New-Item -ItemType Directory -Force -Path $LogDir -ErrorAction Stop | Out-Null
  [IO.File]::WriteAllLines($reportPath, $report, $utf8Bom)
} catch {
  $reportPath = Join-Path $env:TEMP ('netvoucher-precheck-{0}.txt' -f $stamp)
  [IO.File]::WriteAllLines($reportPath, $report, $utf8Bom)
}
Write-Host ('  Báo cáo đã lưu: {0}' -f $reportPath) -ForegroundColor DarkGray

if ($PendingFixes.Count) {
  Write-Host ''
  if ($Fix) {
    Write-Host '== Tự sửa' -ForegroundColor Cyan
    foreach ($f in $PendingFixes) {
      try {
        & $f.Action
        Write-Host ('  [ĐÃ SỬA] ' + $f.What) -ForegroundColor Green
      } catch {
        Write-Host ('  [KHÔNG SỬA ĐƯỢC] {0}: {1}' -f $f.What, $_.Exception.Message) -ForegroundColor Red
      }
    }
    Write-Host ''
    Write-Host 'Kiểm tra lại sau khi sửa:' -ForegroundColor Cyan
    & $PSCommandPath -Port $Port
    exit $LASTEXITCODE
  }
  Write-Host ('  {0} mục có thể tự sửa: {1}.' -f $PendingFixes.Count, (($PendingFixes | ForEach-Object { $_.What }) -join '; ')) -ForegroundColor Yellow
  Write-Host '  Mở PowerShell bằng "Run as Administrator" rồi chạy:' -ForegroundColor Yellow
  Write-Host '    powershell -ExecutionPolicy Bypass -File deploy\precheck-windows.ps1 -Fix' -ForegroundColor Yellow
}

if ($fail) { exit 1 }
exit 0
