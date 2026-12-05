@echo off
setlocal

where node.exe >nul 2>nul
if not errorlevel 1 (
  node.exe "%~dp0dist\index.js"
  exit /b
)

if exist "%LOCALAPPDATA%\Programs\Kimi\Kimi.exe" (
  set "ELECTRON_RUN_AS_NODE=1"
  "%LOCALAPPDATA%\Programs\Kimi\Kimi.exe" "%~dp0dist\index.js"
  exit /b
)

echo Node.js 22+ is required, or install Kimi Desktop to use its embedded runtime. 1>&2
exit /b 1
