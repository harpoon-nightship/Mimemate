@echo off
rem ===================================================================
rem  Put an evidence copy of MANIFEST.sha256 into your own mailbox.
rem
rem  Why: the receiving time of an email is stamped by the mail server,
rem  not by your computer - so it works as a third-party time proof.
rem  (The Gitee commit history already provides one; this is a second,
rem   independent one. Two independent clocks are harder to argue with.)
rem
rem  This script only OPENS things for you - it never sends mail by
rem  itself and never touches your mailbox password.
rem
rem  ASCII only + CRLF on purpose (cmd reads batch files byte-wise).
rem ===================================================================
setlocal
set "ROOT=%~dp0"
set "FILE=%ROOT%MANIFEST.sha256"

echo.
echo   TimeMate - evidence copy by email
echo   ===================================================
echo.
if not exist "%FILE%" (
  echo   MANIFEST.sha256 not found.
echo   Generate it first:  python tools\make-manifest.py
  goto :end
)

echo   Step 1: opening the folder with the file selected...
start "" explorer /select,"%FILE%"
timeout /t 2 >nul

echo   Step 2: copying the full path to the clipboard...
powershell -NoProfile -Command "Set-Clipboard -Value '%FILE%'" 2>nul
if errorlevel 1 (
  echo   (could not copy automatically - the path is printed below)
) else (
  echo   Path copied. You can paste it anywhere with Ctrl+V.
)
echo.
echo   %FILE%
echo.

echo   Step 3: opening your mailbox in the browser...
start "" "https://mail.qq.com"
timeout /t 1 >nul
start "" "https://mail.163.com"

echo.
echo   ===================================================
echo   Now do this in the mail page (about 30 seconds):
echo.
echo     1. Click "write mail" (xie xin)
echo     2. Send it TO YOURSELF (your own address)
echo     3. Subject:  TimeMate evidence MANIFEST.sha256
echo     4. Attach the file:  drag MANIFEST.sha256 from the
echo        folder window that just opened
echo     5. Send
echo.
echo   Then leave it in your inbox forever. Do not delete it.
echo   The mail server's timestamp cannot be changed afterwards.
echo   ===================================================
echo.

:end
echo.
pause
