@echo off
rem ===================================================================
rem  Push this project to your own Gitee repository.
rem
rem  It asks for the repository URL, runs a privacy check first, then
rem  configures the remote and pushes. Your Gitee username/password (or
rem  private token) is entered in the window Git itself opens - this
rem  script never sees or stores it.
rem
rem  Before running: create an EMPTY repository on gitee.com
rem  (do NOT tick "initialize repository / README / .gitignore").
rem
rem  ASCII only + CRLF on purpose (cmd reads batch files byte-wise).
rem ===================================================================
setlocal enabledelayedexpansion
set "HERE=%~dp0"
cd /d "%HERE%"

echo.
echo   TimeMate - push to Gitee
echo   ===================================================
echo.
echo   First create an EMPTY repo on gitee.com, then copy its HTTPS
echo   address (looks like https://gitee.com/yourname/timemate.git).
echo.
set /p REPO=  Paste the repository address here: 

if "%REPO%"=="" (
  echo   Nothing entered. Cancelled.
  goto :end
)

echo.
echo   [1/4] Checking for personal data before pushing...
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$py = $null;" ^
  "foreach ($c in @((Join-Path $env:USERPROFILE '.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe'),'py','python')) {" ^
  "  if (-not $py) { if (Test-Path $c) { $py = $c } else { $cmd = Get-Command $c -ErrorAction SilentlyContinue; if ($cmd) { $py = $cmd.Source } } } }" ^
  "if (-not $py) { Write-Host '  (python not found - skipping the scan)' -ForegroundColor Yellow; exit 0 }" ^
  "& $py (Join-Path '%HERE%' 'tools\make-share.py') --check;" ^
  "if ($LASTEXITCODE -ne 0) { Write-Host '  Privacy check FAILED - fix it before pushing.' -ForegroundColor Red; exit 1 }"
if errorlevel 1 goto :end

echo.
echo   [1b/4] Scanning git HISTORY for leaked temp files...
echo          (.gitignore only stops future commits; if a temp file with real
echo           data was ever committed, it stays in history forever)
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$py = $null;" ^
  "foreach ($c in @((Join-Path $env:USERPROFILE '.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe'),'py','python')) {" ^
  "  if (-not $py) { if (Test-Path $c) { $py = $c } else { $cmd = Get-Command $c -ErrorAction SilentlyContinue; if ($cmd) { $py = $cmd.Source } } } }" ^
  "if (-not $py) { Write-Host '  (python not found - skipping)' -ForegroundColor Yellow; exit 0 }" ^
  "$env:GIT_EXE = (Get-Command git).Source;" ^
  "& $py (Join-Path '%HERE%' 'tools\check-history.py');" ^
  "if ($LASTEXITCODE -ne 0) { Write-Host '  History check FAILED - clean it before pushing.' -ForegroundColor Red; exit 1 }"
if errorlevel 1 goto :end

echo.
echo   [2/4] Checking there is nothing uncommitted...
git status --porcelain > "%TEMP%\tm_status.txt"
for /f %%A in ("%TEMP%\tm_status.txt") do set SIZE=%%~zA
if not "%SIZE%"=="0" (
  echo   You have uncommitted changes. Committing them first...
  git add -A
  git commit -m "update before push"
)
del "%TEMP%\tm_status.txt" 2>nul

echo.
echo   [3/4] Setting the remote...
git remote remove origin 2>nul
git remote add origin "%REPO%"
git remote -v

echo.
echo   [4/4] Pushing (Git will ask for your Gitee account / token)...
git push -u origin main
if errorlevel 1 (
  echo.
  echo   Push failed. Two common reasons:
  echo     - the remote repo is not empty: delete it and create an empty one
  echo     - wrong password: use a private token from Gitee settings as the password
  echo   See the docs folder for details.
  goto :end
)

echo.
echo   Done. Open the repository page and check: 88 files, 29 commits.
echo.

:end
echo.
pause
