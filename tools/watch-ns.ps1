# 轮询检测 timemate-nightship.top 的 NS 是否已经切到 Cloudflare
# 每 60 秒查一次，最多查 60 分钟。看到 ns.cloudflare.com 就报喜并退出。
$domain = "timemate-nightship.top"
$want = "ns.cloudflare.com"
$resolvers = @("223.5.5.5", "119.29.29.29", "180.76.76.76", "1.1.1.1")
$deadline = (Get-Date).AddMinutes(60)

Write-Output "  开始盯着 $domain 的 NS ...（每 60 秒查一次，最多 1 小时）"
$n = 0
while ((Get-Date) -lt $deadline) {
  $n++
  $hits = 0
  $found = @()
  foreach ($srv in $resolvers) {
    try {
      $r = Resolve-DnsName $domain -Type NS -Server $srv -ErrorAction Stop
      $ns = $r | Where-Object { $_.Type -eq 'NS' } | ForEach-Object { $_.NameHost }
      if ($ns) {
        $found += $ns
        if (($ns -join ' ') -match [regex]::Escape($want)) { $hits++ }
      }
    } catch { }
  }
  $uniq = ($found | Sort-Object -Unique)
  $stamp = (Get-Date).ToString("HH:mm:ss")
  if ($hits -ge 2) {
    Write-Output ""
    Write-Output "  [$stamp] ✅ NS 已经切到 Cloudflare 了！"
    $uniq | ForEach-Object { Write-Output "        $_" }
    Write-Output ""
    Write-Output "  下一步：回 Cloudflare 点「我更新了我的名称服务器」，等状态变成 Active，"
    Write-Output "          然后把域名绑到 timemate 这个 Worker（自定义域）。"
    exit 0
  }
  if ($uniq.Count -gt 0) {
    Write-Output "  [$stamp] 第 $n 次：当前 NS = $($uniq -join ', ')  （还没切过去）"
  } else {
    Write-Output "  [$stamp] 第 $n 次：还查不到 NS（域名可能还在发布中）"
  }
  Start-Sleep -Seconds 60
}

Write-Output ""
Write-Output "  ⏰ 盯了 1 小时还没看到 Cloudflare 的 NS。"
Write-Output "     可能原因：① 阿里云那边没提交成功 ② 注册局还没发布 ③ NS 填错了"
Write-Output "     建议回阿里云「DNS 修改」页面确认：当前 DNS 服务器显示的是什么。"
exit 1
