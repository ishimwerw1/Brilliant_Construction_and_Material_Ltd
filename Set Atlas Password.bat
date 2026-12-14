@echo off
title Set MongoDB Atlas Password
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0set-atlas-password.ps1"
echo.
pause
