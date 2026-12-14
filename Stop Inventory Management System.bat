@echo off
title Stop Inventory Management System
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop-ims.ps1"
