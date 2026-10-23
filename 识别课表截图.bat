@echo off
setlocal enabledelayedexpansion
title TimeMate timetable OCR

set "HERE=%~dp0"
set "OCR=%HERE%ocr\recognize.py"

rem ---- locate a python that can import PIL ----
set "PY="
set "CAND1=%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe"
set "CAND2="
for /f "delims=" %%P in ('where py 2^>nul') do if not defined CAND2 set "CAND2=%%P"
set "CAND3="
for /f "delims=" %%P in ('where python 2^>nul') do if not defined CAND3 set "CAND3=%%P"
if not defined CAND3 set "CAND3=%LOCALAPPDATA%\Programs\Python\Python314\python.exe"

for %%P in ("%CAND1%" "%CAND2%" "%CAND3%") do (
  if not defined PY if exist "%%~P" (
    "%%~P" -c "import PIL" >nul 2>&1
    if !errorlevel! equ 0 set "PY=%%~P"
  )
)

rem ---- no argument: print the usage (Chinese comes from python) ----
if "%~1"=="" (
  if defined PY (
    "%PY%" "%OCR%" --usage
  ) else (
    echo.
    echo   Drag your timetable screenshot^(s^) onto this .bat file.
    echo   Python with Pillow was not found, so the Chinese help cannot be shown.
    echo.
  )
  pause
  exit /b 0
)

if not defined PY (
  echo.
  echo   [x] No Python with Pillow found - cannot run OCR.
  echo       You can still use "Import timetable" and paste the table instead.
  echo.
  pause
  exit /b 1
)

set "RC=0"
for %%F in (%*) do (
  echo   ------------------------------------------------------------
  "%PY%" "%OCR%" "%%~fF"
  if errorlevel 1 set "RC=1"
  echo.
)

if "%RC%"=="0" (
  echo   ============================================================
  echo    Done. See the steps printed above for each image.
  echo   ============================================================
) else (
  echo   [!] Some image failed. Read the messages above.
)

echo.
pause
