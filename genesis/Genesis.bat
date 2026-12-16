@echo off
setlocal
title Genesis - observation laboratory
cd /d "%~dp0"

rem ---- find Python 3.10+ -------------------------------------------------
set "PY="
py -3 -c "import sys; sys.exit(0 if sys.version_info>=(3,10) else 1)" >nul 2>nul
if not errorlevel 1 set "PY=py -3"
if defined PY goto have_python
python -c "import sys; sys.exit(0 if sys.version_info>=(3,10) else 1)" >nul 2>nul
if not errorlevel 1 set "PY=python"
if defined PY goto have_python

echo.
echo  Python 3.10 or newer was not found.
where winget >nul 2>nul
if errorlevel 1 goto manual_python
choice /M " Install Python 3.12 now with winget"
if errorlevel 2 goto manual_python
winget install -e --id Python.Python.3.12 --accept-package-agreements --accept-source-agreements
echo.
echo  Python installed. Close this window and double-click Genesis.bat again.
pause
exit /b 0

:manual_python
echo  Install Python from https://www.python.org/downloads/windows/
echo  (tick "Add python.exe to PATH" in the installer), then run Genesis.bat again.
pause
exit /b 1

:have_python
rem ---- find Ollama, offer to install ---------------------------------------
where ollama >nul 2>nul
if not errorlevel 1 goto run
if exist "%LOCALAPPDATA%\Programs\Ollama\ollama.exe" goto run
echo.
echo  Ollama (the local AI model server) was not found.
where winget >nul 2>nul
if errorlevel 1 goto run
choice /M " Install Ollama now with winget"
if errorlevel 2 goto run
winget install -e --id Ollama.Ollama --accept-package-agreements --accept-source-agreements
set "PATH=%PATH%;%LOCALAPPDATA%\Programs\Ollama"

:run
%PY% -m genesis %*
if not errorlevel 1 goto end
echo.
echo  Genesis stopped with an error. Scroll up for the message.
echo  Recovery options:
echo    Genesis.bat --check       re-run all checks
echo    Genesis.bat --no-llm      run without language minds
echo    Genesis.bat --port 8766   use another port
echo    delete genesis_config.json to restore default settings
pause

:end
endlocal
