@echo off
rem ===================================================================
rem  Build a share package, after scanning it for personal data.
rem
rem  The scan is a GATE: if it finds your real name, student id, real
rem  course names or teacher names anywhere, it REFUSES to package.
rem  (Sending something out is irreversible, so warnings are not enough.)
rem
rem  Private words live in tools\<wordlist>.json which is gitignored,
rem  so the public repo carries the mechanism, not your data.
rem
rem  Output: the folder whose name means "for sharing".
rem  ASCII only + CRLF on purpose (cmd reads batch files byte-wise).
rem ===================================================================
setlocal
set "HERE=%~dp0"

echo.
echo   TimeMate - building a share package...
echo.

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$cands = @();" ^
  "$cands += (Join-Path $env:USERPROFILE '.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe');" ^
  "foreach ($c in @('py','python','python3')) { $cmd = Get-Command $c -ErrorAction SilentlyContinue; if ($cmd) { $cands += $cmd.Source } }" ^
  "$py = $null;" ^
  "foreach ($c in $cands) { if ((Test-Path $c) -and -not $py) { $py = $c } }" ^
  "if (-not $py) { Write-Host '  Python not found.' -ForegroundColor Red; exit 1 }" ^
  "& $py (Join-Path '%HERE%' 'tools\make-share.py');" ^
  "if ($LASTEXITCODE -ne 0) { Write-Host '  Privacy scan failed - NOT packaged. See above.' -ForegroundColor Yellow }"

echo.
pause
