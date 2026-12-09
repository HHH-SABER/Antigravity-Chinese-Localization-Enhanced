@echo off
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0"
title Antigravity 本地一键注入汉化与增强插件

echo ============================================================
echo   Antigravity 中文汉化 + 提示词增强 + 思考过程翻译
echo   纯净源码本地注入模式 (Clean-Room Local Patcher)
echo ============================================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [错误] 未检测到 Node.js 运行环境（需要 Node.js ^>= 18.18.0）。
  echo        请先前往 https://nodejs.org 安装后再运行本脚本。
  pause
  exit /b 1
)

node -e "const [M,m]=process.versions.node.split('.').map(Number);process.exit((M>18||(M===18&&m>=18))?0:1)" >nul 2>&1
if errorlevel 1 (
  echo [错误] 当前 Node.js 版本低于 18.18.0，请升级后再运行。
  pause
  exit /b 1
)

echo 即将备份本机官方原版 app.asar 并本地注入汉化与增强插件（将自动关闭运行中的 Antigravity）...
echo.
node "%~dp0localize.js" --now
if errorlevel 1 (
  echo.
  echo [错误] 本地注入失败，请查看上方日志提示。
  pause
  exit /b 1
)

echo.
echo ============================================================
echo   注入成功！正在启动 Antigravity...
echo ============================================================
if exist "%LOCALAPPDATA%\Programs\antigravity\Antigravity.exe" (
  start "" "%LOCALAPPDATA%\Programs\antigravity\Antigravity.exe"
)
timeout /t 3 /nobreak >nul
endlocal
