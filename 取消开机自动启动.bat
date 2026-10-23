@echo off
rem ---------------------------------------------------------------
rem  Undo: stop the TimeMate OCR service from starting at logon.
rem  Your timetable data is NOT touched (it lives in the browser).
rem  ASCII only + CRLF on purpose (cmd reads batch files byte-wise).
rem ---------------------------------------------------------------

setlocal
set "TASK=TimeMate-OCR"

echo.
echo   Removing the logon task / startup shortcut...
echo.

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$done = $false;" ^
  "try { Unregister-ScheduledTask -TaskName '%TASK%' -Confirm:$false -ErrorAction Stop; Write-Host '  Removed the scheduled task.' -ForegroundColor Green; $done = $true } catch { }" ^
  "$startup = [Environment]::GetFolderPath('Startup');" ^
  "$lnk = Join-Path $startup 'TimeMate-OCR.lnk';" ^
  "if (Test-Path $lnk) { Remove-Item $lnk -Force; Write-Host '  Removed the startup shortcut.' -ForegroundColor Green; $done = $true }" ^
  "if (-not $done) { Write-Host '  Nothing was registered (already off).' -ForegroundColor Yellow }"

echo.
echo   It will not start automatically next time you log in.
echo   A copy that is running right now keeps running until you stop it
echo   (Task Manager: end python.exe) or restart the computer.
echo.
pause
