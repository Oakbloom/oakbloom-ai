@echo off
rem Opens the uninstall window (2.32); conhost --headless keeps PowerShell's own console hidden.
set "PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
set "SCRIPT=%LOCALAPPDATA%\Oakbloom2\app\uninstall.ps1"
if not exist "%SCRIPT%" set "SCRIPT=%~dp0uninstall.ps1"
if exist "%SystemRoot%\System32\conhost.exe" (start "" "%SystemRoot%\System32\conhost.exe" --headless "%PS%" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%SCRIPT%") else (start "" "%PS%" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%SCRIPT%")
