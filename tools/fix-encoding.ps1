# =====================================================================
#  按项目规则修正文件编码 / 换行（跑完再执行 node tests\smoke.js 验证）
#
#  规则（踩过坑，所以写成脚本，别再靠记）：
#    *.ps1 含中文       → UTF-8 with BOM   （PowerShell 5.1 没 BOM 会按 ANSI 读，
#                                            中文直接变语法错误）
#    *.bat              → 纯 ASCII + CRLF  （cmd 逐字节读，不认裸 LF 也不认 BOM）
#    src\ 下会被内联的  → UTF-8 无 BOM     （BOM 出现在 <style> 里会被当成选择器，
#      (*.css / *.js)                       把 :root{...} 整块吃掉 → 全站没颜色）
#
#  本文件自身含中文，所以它也必须是 UTF-8 with BOM。
# =====================================================================
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$utf8Bom = New-Object System.Text.UTF8Encoding($true)
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Get-CrlfStats([string]$path) {
    $b = [System.IO.File]::ReadAllBytes($path)
    $crlf = 0; $lf = 0
    for ($i = 0; $i -lt $b.Length; $i++) {
        if ($b[$i] -eq 10) { if ($i -gt 0 -and $b[$i - 1] -eq 13) { $crlf++ } else { $lf++ } }
    }
    return @{ crlf = $crlf; lf = $lf; bytes = $b }
}

function Test-Bom([byte[]]$b) {
    return ($b.Length -ge 3 -and $b[0] -eq 0xEF -and $b[1] -eq 0xBB -and $b[2] -eq 0xBF)
}

function Has-NonAscii([byte[]]$b) {
    foreach ($x in $b) { if ($x -gt 127) { return $true } }
    return $false
}

$fixed = @()

# ---------- 1. .ps1 ----------
Get-ChildItem $root -Recurse -File -Filter '*.ps1' | Where-Object { $_.FullName -notmatch '\\ocr\\vendor\\' } | ForEach-Object {
    $b = [System.IO.File]::ReadAllBytes($_.FullName)
    $nonAscii = Has-NonAscii $b
    $hasBom = Test-Bom $b
    $wantBom = $nonAscii
    if ($hasBom -ne $wantBom) {
        $txt = [System.IO.File]::ReadAllText($_.FullName, [System.Text.Encoding]::UTF8)
        [System.IO.File]::WriteAllText($_.FullName, $txt, $(if ($wantBom) { $utf8Bom } else { $utf8NoBom }))
        $fixed += "$($_.Name): BOM -> $wantBom"
    }
}

# ---------- 2. .bat：纯 ASCII + CRLF ----------
Get-ChildItem $root -Recurse -File -Filter '*.bat' | ForEach-Object {
    $st = Get-CrlfStats $_.FullName
    $nonAscii = Has-NonAscii $st.bytes
    $needFix = $st.lf -gt 0 -or $nonAscii -or (Test-Bom $st.bytes) -or $st.crlf -eq 0
    if ($needFix) {
        $txt = [System.IO.File]::ReadAllText($_.FullName, [System.Text.Encoding]::UTF8)
        $txt = ($txt -replace "`r`n", "`n") -replace "`n", "`r`n"
        [System.IO.File]::WriteAllText($_.FullName, $txt, $utf8NoBom)
        $why = @()
        if ($st.lf -gt 0) { $why += "裸LF $($st.lf)" }
        if ($nonAscii) { $why += '含非ASCII' }
        if (Test-Bom $st.bytes) { $why += '有BOM' }
        $fixed += "$($_.Name): $($why -join '/') -> CRLF+ASCII"
    }
}

# ---------- 3. src 下会被内联的文件：无 BOM ----------
Get-ChildItem (Join-Path $root 'src') -Recurse -File | ForEach-Object {
    $b = [System.IO.File]::ReadAllBytes($_.FullName)
    if (Test-Bom $b) {
        $txt = [System.IO.File]::ReadAllText($_.FullName, [System.Text.Encoding]::UTF8)
        [System.IO.File]::WriteAllText($_.FullName, $txt, $utf8NoBom)
        $fixed += "$($_.Name): 去掉 BOM（会被内联进 HTML，有 BOM 会让全站没颜色）"
    }
}

Write-Host ''
if ($fixed.Count -eq 0) {
    Write-Host '  所有文件编码 / 换行都已符合规则 ✅' -ForegroundColor Green
} else {
    Write-Host '  已修正：' -ForegroundColor Yellow
    $fixed | ForEach-Object { Write-Host "    $_" }
}
Write-Host ''
Write-Host '  下一步：node tests\smoke.js' -ForegroundColor Cyan
Write-Host ''
