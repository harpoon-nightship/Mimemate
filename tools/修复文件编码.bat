@echo off
rem ===================================================================
rem  Fix file encodings for this project, then verify.
rem
rem  Three different rules, and mixing them up has caused real bugs:
rem
rem    *.ps1 containing Chinese  ->  MUST have a UTF-8 BOM
rem                                  (PowerShell 5.1 reads BOM-less files as ANSI
rem                                   and turns Chinese into a syntax error)
rem    *.bat                     ->  pure ASCII + CRLF line endings
rem                                  (cmd reads them byte-wise and does not
rem                                   understand LF-only files or a BOM)
rem    files inlined into HTML   ->  UTF-8 WITHOUT BOM
rem    (src\*.css, src\*.js)         (a BOM inside <style> is parsed as part of a
rem                                   selector and swallows the :root{...} block,
rem                                   which kills every theme colour)
rem
rem  Run this after editing those files with an external tool; then run
rem  the test suite (node tests\smoke.js) - it checks all of the above.
rem ===================================================================
setlocal
set "HERE=%~dp0.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%HERE%\tools\fix-encoding.ps1"
pause
