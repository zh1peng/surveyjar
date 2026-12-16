@echo off
title SurveyJar
cd /d "%~dp0"
where python >nul 2>nul
if errorlevel 1 (
  echo Python 3 is required. Install Python and try again.
  pause
  exit /b 1
)
python app\server.py
pause
