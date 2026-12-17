@echo off
setlocal EnableExtensions
title GENESIS
cd /d "%~dp0"

rem  GENESIS launcher.
rem    Genesis.bat           start (runs setup automatically the first time)
rem    Genesis.bat setup     detect hardware, install/verify the model, run real model tests
rem    Genesis.bat check     full diagnostics, changes nothing
rem    Genesis.bat test      automated test suite
rem  Any extra options (for example --model qwen3:8b) are passed through.

if not exist logs mkdir logs

rem ---------- find Python 3.10+ ----------
set "PY="
py -3 -c "import sys; sys.exit(0 if sys.version_info>=(3,10) else 1)" >nul 2>&1 && set "PY=py -3"
if not defined PY (
  python -c "import sys; sys.exit(0 if sys.version_info>=(3,10) else 1)" >nul 2>&1 && set "PY=python"
)
if not defined PY (
  echo [GENESIS] Python 3.10 or newer was not found.
  where winget >nul 2>&1
  if errorlevel 1 (
    echo Install Python from https://www.python.org/downloads/ ^(tick "Add python.exe to PATH"^), then run Genesis.bat again.
    pause & exit /b 1
  )
  choice /m "Install Python 3.12 now with winget"
  if errorlevel 2 ( pause & exit /b 1 )
  winget install -e --id Python.Python.3.12 --accept-package-agreements --accept-source-agreements
  echo.
  echo Python was installed. Close this window and run Genesis.bat again so Windows picks up the new PATH.
  pause & exit /b 0
)

rem ---------- make sure Ollama is installed ----------
where ollama >nul 2>&1
if errorlevel 1 if not exist "%LOCALAPPDATA%\Programs\Ollama\ollama.exe" (
  echo [GENESIS] Ollama ^(the local model runner^) is not installed.
  where winget >nul 2>&1
  if errorlevel 1 (
    echo Install it from https://ollama.com/download, then run Genesis.bat again.
    pause & exit /b 1
  )
  choice /m "Install Ollama now with winget"
  if errorlevel 2 ( pause & exit /b 1 )
  winget install -e --id Ollama.Ollama --accept-package-agreements --accept-source-agreements
  if errorlevel 1 (
    echo winget could not install Ollama. Install it from https://ollama.com/download and run Genesis.bat again.
    pause & exit /b 1
  )
)

rem ---------- run ----------
%PY% -m genesis %*
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" (
  echo.
  echo GENESIS stopped with an error ^(code %RC%^). Details are above and in logs\diagnostics.txt
  echo Try:  Genesis.bat check
)
pause
exit /b %RC%
