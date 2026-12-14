@echo off
rem ===================================================================
rem  Package the files to upload, after checking they can actually be
rem  installed as an app.
rem
rem  Produces: a fresh static release ZIP. Preset pages stay local.
rem
rem  Why a check first: "can this be installed as an app" depends on
rem  details (manifest fields, icon pixel sizes, service-worker
rem  registration). Browsers do NOT complain when these are wrong -
rem  they just silently hide the install button. So we verify instead.
rem
rem  ASCII only + CRLF on purpose (cmd reads batch files byte-wise).
rem ===================================================================
setlocal
set "HERE=%~dp0"

echo.
echo   TimeMate - packaging for upload...
echo.

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$cands = @();" ^
  "$cands += (Join-Path $env:USERPROFILE '.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe');" ^
  "foreach ($c in @('py','python','python3')) { $cmd = Get-Command $c -ErrorAction SilentlyContinue; if ($cmd) { $cands += $cmd.Source } }" ^
  "$cands += (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python314\python.exe');" ^
  "$py = $null;" ^
  "foreach ($c in $cands) { if ((Test-Path $c) -and -not $py) { $py = $c } }" ^
  "if (-not $py) { Write-Host '  Python not found. Install Python 3 before packaging.' -ForegroundColor Red; exit 1 }" ^
  "& $py (Join-Path '%HERE%' 'build.py');" ^
  "if ($LASTEXITCODE -ne 0) { Write-Host '  Build failed - do not upload yet.' -ForegroundColor Red; exit 1 }" ^
  "& $py (Join-Path '%HERE%' 'tools\make-deploy.py');" ^
  "if ($LASTEXITCODE -ne 0) { Write-Host '  Check failed - do not upload yet.' -ForegroundColor Yellow }"

echo.
pause
