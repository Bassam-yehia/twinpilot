@echo off
setlocal
set "EXE=%~dp0dist-release\win-unpacked\TwinPilot.exe"
if exist "%EXE%" (
  start "" "%EXE%"
) else (
  cd /d "%~dp0"
  npm start
)
