@echo off
title Inventory Management System
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-ims.ps1" %*
if errorlevel 1 pause
