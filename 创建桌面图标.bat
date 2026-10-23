@echo off
rem Recreate the "TimeMate" desktop shortcut.
rem The shortcut runs start-server.bat: it starts the local OCR service AND
rem opens the app in your browser (auto-picks a free port, so Steam on 8080 is fine).
rem
rem Run this file if you moved the project folder, or if the desktop icon is gone.
rem (ASCII only on purpose: Windows PowerShell 5.1 misreads non-ASCII .bat files.)

setlocal
set "HERE=%~dp0"

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ws = New-Object -ComObject WScript.Shell;" ^
  "$d = [Environment]::GetFolderPath('Desktop');" ^
  "$p = Join-Path $d 'TimeMate.lnk';" ^
  "$l = $ws.CreateShortcut($p);" ^
  "$l.TargetPath = '%HERE%start-server.bat';" ^
  "$l.WorkingDirectory = '%HERE%';" ^
  "$l.IconLocation = '%HERE%TimeMate.ico';" ^
  "$l.Description = 'Start TimeMate (timetable + todos + plans), with screenshot OCR service';" ^
  "$l.WindowStyle = 1;" ^
  "$l.Save();" ^
  "Write-Host ('Desktop shortcut created: ' + $p)"

echo.
echo   Double-click the "TimeMate" icon on your desktop from now on:
echo   it starts the service and opens the app in one go.
echo.
pause
