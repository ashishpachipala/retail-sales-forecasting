@echo off
setlocal
cd /d "%~dp0"
where py >nul 2>&1
if not errorlevel 1 (
  py -3 -B app.py serve --open
) else (
  python -B app.py serve --open
)
if errorlevel 1 pause
