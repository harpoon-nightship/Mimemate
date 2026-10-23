@echo off
title TimeMate local server
echo.
echo   Starting TimeMate local server (app + timetable OCR)...
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve.ps1" %*
echo.
echo   Server stopped.
pause
