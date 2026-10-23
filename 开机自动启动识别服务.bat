@echo off
rem ---------------------------------------------------------------
rem  Make the TimeMate OCR service start automatically when you log in.
rem
rem  After this you don't have to start anything yourself: just open
rem  TimeMate.html and click "recognize timetable screenshot".
rem
rem  It puts a shortcut in your Startup folder that runs serve.ps1
rem  hidden (no console window), serving http://127.0.0.1:8765/ .
rem  Only the app shell and the OCR endpoint are served - your
rem  timetable data stays in the browser and is never uploaded.
rem
rem  To undo: run the other .bat in this folder whose name starts with
rem  the two Chinese characters meaning "cancel" (see README), or just
rem  delete the shortcut from shell:startup.
rem
rem  ASCII only + CRLF on purpose (cmd reads batch files byte-wise;
rem  LF-only would execute the rem lines as commands).
rem ---------------------------------------------------------------

setlocal
set "HERE=%~dp0"

echo.
echo   Setting up the TimeMate OCR service to start at logon...
echo.

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$serve = Join-Path '%HERE%' 'serve.ps1';" ^
  "$ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe';" ^
  "if (-not (Test-Path $serve)) { Write-Host '  serve.ps1 not found next to this script.' -ForegroundColor Red; exit 1 }" ^
  "$startup = [Environment]::GetFolderPath('Startup');" ^
  "$lnk = Join-Path $startup 'TimeMate-OCR.lnk';" ^
  "$ws = New-Object -ComObject WScript.Shell;" ^
  "$s = $ws.CreateShortcut($lnk);" ^
  "$s.TargetPath = $ps;" ^
  "$s.Arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"' + $serve + '\" -NoOpen';" ^
  "$s.WorkingDirectory = '%HERE%';" ^
  "$s.IconLocation = (Join-Path '%HERE%' 'TimeMate.ico');" ^
  "$s.Description = 'TimeMate OCR service (hidden, port 8765)';" ^
  "$s.WindowStyle = 7;" ^
  "$s.Save();" ^
  "Write-Host ('  Startup shortcut created: ' + $lnk) -ForegroundColor Green"

echo.
echo   Starting it now, so you don't have to reboot...
start "" "%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%HERE%serve.ps1" -NoOpen

timeout /t 15 /nobreak >nul

powershell -NoProfile -Command ^
  "try { $r = Invoke-WebRequest 'http://127.0.0.1:8765/api/ping' -UseBasicParsing -TimeoutSec 8; Write-Host ('  Service is UP: ' + $r.Content) -ForegroundColor Green } catch { Write-Host '  Not answering yet - the first start loads the OCR model and may take ~20s.' -ForegroundColor Yellow }"

echo.
echo   From now on: just open TimeMate.html and click
echo   "recognize timetable screenshot" - no extra steps.
echo.
pause
