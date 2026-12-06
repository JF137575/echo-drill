@echo off
cd /d "%~dp0"
set PATH=C:\Program Files\nodejs;%LOCALAPPDATA%\Programs\Ollama;%PATH%
call npm run build
if errorlevel 1 exit /b 1
start "" /B "%~dp0node_modules\electron\dist\electron.exe" .
