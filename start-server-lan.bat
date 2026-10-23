@echo off
title TimeMate local server (LAN mode)
echo.
echo   Starting TimeMate in LAN mode - a phone on the same WiFi can open it too.
echo.
echo   NOTE: the OCR endpoint has no password. Everyone on this network can use
echo   it while this window is open. Close the window when you are done.
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve.ps1" -Lan %*
echo.
echo   Server stopped.
pause
