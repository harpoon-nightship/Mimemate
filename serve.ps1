# TimeMate 本地服务：把 App 托管出去，同时提供课表截图识别接口
#
# 用法（在本目录下）：
#   powershell -ExecutionPolicy Bypass -File .\serve.ps1
#   powershell -ExecutionPolicy Bypass -File .\serve.ps1 -Port 9000
# 或者直接双击 start-server.bat
#
# 注意：本文件必须存成 UTF-8 with BOM。Windows PowerShell 5.1 在没有 BOM 时
# 会按系统 ANSI 代码页解析 .ps1，里面的中文会把脚本读成语法错误。

param(
    [int]$Port = 0,          # 0 = 自动挑一个没被占用的端口
    [switch]$NoOpen,         # 不自动打开浏览器
    [switch]$Lan             # 局域网模式：同一个 WiFi 里的手机也能打开（默认只对本机开放）
)

$ErrorActionPreference = 'Stop'
$root = Join-Path $PSScriptRoot 'dist'

# 绑哪个地址。
#   默认 127.0.0.1：只有这台电脑能连 —— 识别接口没有密码，绑 0.0.0.0 等于
#   同一个网络（宿舍/教室/咖啡厅 WiFi）里任何人都能用你的机器做识别、也能扫到这个服务。
#   想让手机用时加 -Lan（或双击 start-server-lan.bat），用完把窗口关掉。
$bind = if ($Lan) { '0.0.0.0' } else { '127.0.0.1' }

# 端口是否真的空闲。
# 必须查"所有监听地址"，不能只看 0.0.0.0：Steam 的调试端口就占着 127.0.0.1:8080，
# 而 Windows 允许别人再绑 0.0.0.0:8080，于是本机浏览器永远先走到 Steam，
# 打开看到的是 Steam 的调试页面（真实踩过这个坑）。
function Test-PortFree([int]$p) {
    $busy = Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue
    if ($busy) { return $false }
    try {
        $l = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Any, $p)
        $l.Start(); $l.Stop()
        return $true
    } catch { return $false }
}

function Get-FreePort([int]$start) {
    foreach ($p in $start..($start + 60)) {
        if (Test-PortFree $p) { return $p }
    }
    return 0
}

# 固定端口。这一点比"端口随便挑"重要得多：
# 浏览器里的 localStorage 是按 协议+主机+端口 隔离的，端口一换就是另一个"仓库"，
# 用户会以为课表丢了（数据其实还在旧地址里）。所以正常情况下永远用同一个端口。
$CANONICAL_PORT = 8765

# 找一个能 import PIL 的 Python（截图识别的依赖；纯静态托管其实不需要）
function Find-Python {
    $cands = @()
    $bundled = Join-Path $env:USERPROFILE '.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe'
    $cands += $bundled
    foreach ($c in @('py', 'python', 'python3')) {
        $cmd = Get-Command $c -ErrorAction SilentlyContinue
        if ($cmd) { $cands += $cmd.Source }
    }
    $cands += (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python314\python.exe')

    $fallback = $null
    foreach ($c in $cands) {
        if (-not (Test-Path $c)) { continue }
        if (-not $fallback) { $fallback = $c }
        & $c -c 'import PIL' 2>$null | Out-Null
        if ($LASTEXITCODE -eq 0) { return $c }
    }
    return $fallback
}

$py = Find-Python
if (-not $py) {
    Write-Host '找不到 Python。请安装 Python 3，或者直接把 TimeMate.html 传到手机用浏览器打开。' -ForegroundColor Red
    exit 1
}

if (-not (Test-Path (Join-Path $root 'index.html'))) {
    Write-Host '还没有 dist/index.html，先构建一次…' -ForegroundColor Yellow
    & $py (Join-Path $PSScriptRoot 'build.py')
}

# 如果固定端口上已经有 TimeMate 在跑，就不要再起一个：
# 再起会占用 8766，等于又开了一个"数据仓库"，用户会以为课表丢了。
# 这种情况只把浏览器打开就好（开机自启之后再双击图标就是走这条路）。
if ($Port -le 0 -and -not (Test-PortFree $CANONICAL_PORT)) {
    $alive = $false
    try {
        $r = Invoke-WebRequest ('http://127.0.0.1:{0}/api/ping' -f $CANONICAL_PORT) -UseBasicParsing -TimeoutSec 3
        if ($r.Content -match 'TimeMate') { $alive = $true }
    } catch { }
    if ($alive) {
        Write-Host ''
        Write-Host ('  识别服务已经在运行（http://127.0.0.1:{0}/），不再重复启动。' -f $CANONICAL_PORT) -ForegroundColor Green
        if (-not $NoOpen) {
            Write-Host '  正在打开浏览器…'
            Start-Process ('http://127.0.0.1:{0}/' -f $CANONICAL_PORT)
        }
        Write-Host ''
        Start-Sleep -Seconds 2
        exit 0
    }
}

# 端口：正常永远用固定的 8765。
# 只有它真的被别的程序占用时才往后挪——并且明确提醒"地址变了，数据看起来会不一样"，
# 因为换了端口就是换了浏览器的存储空间。
if ($Port -le 0) {
    $Port = Get-FreePort $CANONICAL_PORT
    if ($Port -eq 0) {
        Write-Host ('  {0}~{1} 全被占用了，请手动指定：.\serve.ps1 -Port 9000' -f $CANONICAL_PORT, ($CANONICAL_PORT + 60)) -ForegroundColor Red
        exit 1
    }
    if ($Port -ne $CANONICAL_PORT) {
        Write-Host ''
        Write-Host ('  [!] 固定端口 {0} 被别的程序占用了，这次改用 {1}。' -f $CANONICAL_PORT, $Port) -ForegroundColor Yellow
        Write-Host '      注意：浏览器按"地址"分开存数据，这个地址里看到的可能不是你的课表。' -ForegroundColor Yellow
        Write-Host ('      想让数据回到一起：在旧地址里「设置 → 导出备份」，再到新地址「导入」。') -ForegroundColor Yellow
        Write-Host ''
    }
} elseif (-not (Test-PortFree $Port)) {
    Write-Host ('  端口 {0} 已被占用，换一个：.\serve.ps1 -Port {1}' -f $Port, ($Port + 1)) -ForegroundColor Red
    exit 1
}

# 找出局域网 IPv4 地址
$ips = @()
try {
    $ips = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
        Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } |
        Select-Object -ExpandProperty IPAddress -Unique)
} catch { }

# 把"默认路由那张网卡"的地址排到最前面 —— 手机要连的就是它。
# 列表里常混进 VPN / 虚拟网卡（本项目实测见过 vgate0 / utun），手机到不了，
# 照抄那个地址只会得到"连不上"。
try {
    $defAlias = (Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue |
        Sort-Object RouteMetric | Select-Object -First 1).InterfaceAlias
    if ($defAlias) {
        $preferred = @(Get-NetIPAddress -AddressFamily IPv4 -InterfaceAlias $defAlias -ErrorAction SilentlyContinue |
            Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } |
            Select-Object -ExpandProperty IPAddress)
        if ($preferred.Count) {
            $ips = @($preferred) + @($ips | Where-Object { $preferred -notcontains $_ })
        }
    }
} catch { }

$url = 'http://127.0.0.1:{0}/' -f $Port

Write-Host ''
Write-Host '  TimeMate 本地服务' -ForegroundColor Cyan
Write-Host '  ---------------------------------------------'
Write-Host ('  本机打开：  {0}' -f $url) -ForegroundColor Green
if ($Lan) {
    $firstIp = $true
    foreach ($ip in $ips) {
        if ($firstIp) {
            Write-Host ('  手机打开：  http://{0}:{1}/   ← 优先用这个（需连同一个 WiFi）' -f $ip, $Port) -ForegroundColor Green
            $firstIp = $false
        } else {
            Write-Host ('  也可能是：  http://{0}:{1}/   （其它网卡，手机多半连不上）' -f $ip, $Port) -ForegroundColor DarkGray
        }
    }
    if (-not $ips) {
        Write-Host '  （没检测到局域网地址，请用 ipconfig 查看本机 IP）' -ForegroundColor DarkGray
    }
    Write-Host '  ⚠ 局域网模式：同一个网络里任何人都能访问这个服务和识别接口（没有密码）。' -ForegroundColor Yellow
} else {
    Write-Host '  只对本机开放（默认）：别的设备连不上。' -ForegroundColor DarkGray
    Write-Host '  想让同一个 WiFi 里的手机也能用 → 双击 start-server-lan.bat' -ForegroundColor DarkGray
}
Write-Host ('  使用 Python：{0}' -f $py)
Write-Host ''
Write-Host '  这个服务同时提供课表截图识别，App 里「导入课表 - 识别课表截图」直接可用。'
Write-Host '  访问日志：logs\ocr-access.log（谁连过、有没有人调过识别接口）'
Write-Host '  按 Ctrl+C 停止服务。'
Write-Host ''

# 自动打开浏览器：双击一下就能用，不用自己复制地址。
# 用后台任务延迟 2 秒，等服务真的起来再开，避免打开一个连接失败的页面。
if (-not $NoOpen) {
    $null = Start-Job -ScriptBlock {
        param($u)
        Start-Sleep -Seconds 2
        Start-Process $u
    } -ArgumentList $url
}

# 提示：第一次运行 Windows 可能会弹出防火墙询问，选择「允许访问专用网络」
$server = Join-Path $PSScriptRoot 'ocr\server.py'
if (Test-Path $server) {
    & $py $server --port $Port --bind $bind --root $root
} else {
    Write-Host '  （没找到 ocr\server.py，只做静态托管：截图识别不可用）' -ForegroundColor DarkGray
    & $py -m http.server $Port --directory $root --bind $bind
}
