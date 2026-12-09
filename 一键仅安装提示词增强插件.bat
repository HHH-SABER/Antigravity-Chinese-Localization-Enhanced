@echo off
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0"
title Antigravity 独立安装提示词增强与思考过程翻译插件

echo ============================================================
echo   Antigravity 提示词增强 + AI 思考过程翻译 插件独立安装器
echo   （保留英文原版界面，仅注入对话框增强与思考过程翻译）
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

node "%~dp0scripts\inject-prompt-enhancer.js" --now
if errorlevel 1 (
  echo.
  echo [错误] 插件注入失败，请查看上方日志提示。
  pause
  exit /b 1
)

echo.
echo ============================================================
echo   插件安装完成！正在启动 Antigravity...
echo   1. 输入框旁 ✨ 按钮（Ctrl+Shift+E）可智能增强提示词；
echo   2. 思考过程折叠栏旁「译」按钮支持自动/手动汉化并切换原文。
echo ============================================================
if exist "%LOCALAPPDATA%\Programs\antigravity\Antigravity.exe" (
  start "" "%LOCALAPPDATA%\Programs\antigravity\Antigravity.exe"
)
timeout /t 3 /nobreak >nul
endlocal
