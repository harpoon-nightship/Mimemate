# TimeMate OCR bridge: run the built-in Windows OCR engine on an image and dump
# text boxes as JSON.
#
# Why WinRT from PowerShell 5.1: Windows ships a decent zh-Hans OCR engine, so
# there is nothing to install. We must NOT use StorageFile.GetFileFromPathAsync
# (an unpackaged process gets access-denied for arbitrary paths), so the image
# is read as plain bytes and pushed through an in-memory stream instead.
#
# ASCII only on purpose: PowerShell 5.1 reads .ps1 as ANSI and mangles non-ASCII.
#
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File winocr.ps1 ^
#       -Image path\to\shot.png -OutJson path\to\boxes.json [-Scale 2]

param(
    [Parameter(Mandatory = $true)][string]$Image,
    [Parameter(Mandatory = $true)][string]$OutJson,
    [double]$Scale = 2.0
)

$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null
Add-Type -AssemblyName System.Drawing | Out-Null

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
        $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
    })[0]

function Await($op, $type) {
    $m = $asTaskGeneric.MakeGenericMethod($type)
    $t = $m.Invoke($null, @($op))
    $t.Wait(-1) | Out-Null
    return $t.Result
}

[Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null
[Windows.Storage.Streams.DataWriter, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine, Windows.Media, ContentType = WindowsRuntime] | Out-Null
[Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime] | Out-Null

$src = (Resolve-Path -LiteralPath $Image).Path
$orig = [System.Drawing.Image]::FromFile($src)
$ow = $orig.Width
$oh = $orig.Height
$orig.Dispose()

# The engine likes bigger glyphs; upscale small screenshots before recognition
# (coordinates are divided back by the same factor afterwards).
$tmp = $null
if ($Scale -gt 1.0) {
    $bmp = [System.Drawing.Bitmap]::FromFile($src)
    $nw = [int]($bmp.Width * $Scale)
    $nh = [int]($bmp.Height * $Scale)
    $big = New-Object System.Drawing.Bitmap($nw, $nh)
    $g = [System.Drawing.Graphics]::FromImage($big)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.DrawImage($bmp, 0, 0, $nw, $nh)
    $g.Dispose()
    $tmp = [System.IO.Path]::Combine([System.IO.Path]::GetTempPath(), [System.Guid]::NewGuid().ToString('N') + '.png')
    $big.Save($tmp, [System.Drawing.Imaging.ImageFormat]::Png)
    $big.Dispose()
    $bmp.Dispose()
    $bytes = [System.IO.File]::ReadAllBytes($tmp)
} else {
    $bytes = [System.IO.File]::ReadAllBytes($src)
}

try {
    $stream = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
    $writer = New-Object Windows.Storage.Streams.DataWriter($stream)
    $writer.WriteBytes($bytes)
    Await ($writer.StoreAsync()) ([uint32]) | Out-Null
    Await ($writer.FlushAsync()) ([bool]) | Out-Null
    $writer.DetachStream() | Out-Null
    $stream.Seek(0)

    $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])

    $lang = New-Object Windows.Globalization.Language('zh-Hans-CN')
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
    if ($null -eq $engine) {
        throw 'zh-Hans OCR language is not available on this system'
    }

    $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])

    $lines = New-Object System.Collections.ArrayList
    foreach ($line in $result.Lines) {
        $minX = [double]::MaxValue; $minY = [double]::MaxValue
        $maxX = [double]::MinValue; $maxY = [double]::MinValue
        $words = New-Object System.Collections.ArrayList
        foreach ($w in $line.Words) {
            $r = $w.BoundingRect
            if ($r.X -lt $minX) { $minX = $r.X }
            if ($r.Y -lt $minY) { $minY = $r.Y }
            if (($r.X + $r.Width) -gt $maxX) { $maxX = $r.X + $r.Width }
            if (($r.Y + $r.Height) -gt $maxY) { $maxY = $r.Y + $r.Height }
            [void]$words.Add(@{
                    t = $w.Text
                    x = [math]::Round($r.X / $Scale, 2)
                    y = [math]::Round($r.Y / $Scale, 2)
                    w = [math]::Round($r.Width / $Scale, 2)
                    h = [math]::Round($r.Height / $Scale, 2)
                })
        }
        if ($words.Count -eq 0) { continue }
        $lineText = ($words | ForEach-Object { $_.t }) -join ''
        [void]$lines.Add(@{
                text  = $lineText
                x     = [math]::Round($minX / $Scale, 2)
                y     = [math]::Round($minY / $Scale, 2)
                w     = [math]::Round(($maxX - $minX) / $Scale, 2)
                h     = [math]::Round(($maxY - $minY) / $Scale, 2)
                words = $words
            })
    }

    $payload = @{
        engine   = 'winocr'
        language = 'zh-Hans-CN'
        image    = $src
        width    = $ow
        height   = $oh
        scale    = $Scale
        lines    = $lines
    }
    $json = $payload | ConvertTo-Json -Depth 8 -Compress
    [System.IO.File]::WriteAllText($OutJson, $json, (New-Object System.Text.UTF8Encoding($false)))
    Write-Host ("winocr: " + $lines.Count + " lines -> " + $OutJson)
} finally {
    if ($tmp -and (Test-Path $tmp)) { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
}
