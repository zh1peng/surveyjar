@echo off
title SurveyJar Packaging
cd /d "%~dp0"
where python >nul 2>nul
if errorlevel 1 (
  echo Python 3.10 or newer is required.
  pause
  exit /b 1
)
python app\package_release.py
set "PACKAGE_EXIT=%ERRORLEVEL%"
pause
exit /b %PACKAGE_EXIT%
