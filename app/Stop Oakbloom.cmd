@echo off
if exist "%LOCALAPPDATA%\Oakbloom2\app\stop.ps1" (powershell -NoProfile -ExecutionPolicy Bypass -File "%LOCALAPPDATA%\Oakbloom2\app\stop.ps1") else (powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop.ps1")
