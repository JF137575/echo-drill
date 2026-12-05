@echo off
cd /d "%~dp0"
set PATH=C:\Program Files\nodejs;%LOCALAPPDATA%\Programs\Ollama;%PATH%
start "" /B "%~dp0node_modules\electron\dist\electron.exe" .
