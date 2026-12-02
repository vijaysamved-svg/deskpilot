@echo off
rem Double-click: installs DeskPilot and connects it to the AI apps on this PC (backups are kept).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup.ps1"
echo.
pause
