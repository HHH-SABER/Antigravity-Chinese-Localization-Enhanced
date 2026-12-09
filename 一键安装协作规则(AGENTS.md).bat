@echo off
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0"
title Antigravity 全局协作规则 (AGENTS.md) 一键安装

echo ============================================================
echo   Antigravity 全局中文协作规则 (AGENTS.md) 一键安装
echo   目标路径: %USERPROFILE%\.gemini\config\AGENTS.md
echo ============================================================
echo.

set "SRC_RULES=%~dp0rules\AGENTS.md"
if not exist "%SRC_RULES%" (
  echo [错误] 未找到规则模板文件: "%SRC_RULES%"
  pause
  exit /b 1
)

where node >nul 2>&1
if not errorlevel 1 (
  node -e "const [M,m]=process.versions.node.split('.').map(Number);process.exit((M>18||(M===18&&m>=18))?0:1)" >nul 2>&1
  if not errorlevel 1 (
    node "%~dp0scripts\install-agent-rules.js"
    if errorlevel 1 (
      pause
      exit /b 1
    )
    goto DONE
  )
)

set "AGY_RULES_SRC=%SRC_RULES%"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; $src=$env:AGY_RULES_SRC; $cfgDir=Join-Path $env:USERPROFILE '.gemini\config'; $dst=Join-Path $cfgDir 'AGENTS.md'; $legacy=Join-Path $env:USERPROFILE '.gemini\AGENTS.md'; $desired=([IO.File]::ReadAllText($src,[Text.UTF8Encoding]::new($false))).Replace(\"`r`n\",\"`n\"); if(-not(Test-Path -LiteralPath $cfgDir)){[void](New-Item -ItemType Directory -Path $cfgDir -Force)}; if(Test-Path -LiteralPath $dst){ $cur=([IO.File]::ReadAllText($dst,[Text.UTF8Encoding]::new($false))).Replace(\"`r`n\",\"`n\"); if($cur -eq $desired){ Write-Host ('[跳过] 当前全局规则已与套件模板一致，无需重复写入: ' + $dst); exit 0 }; $bak=Join-Path $cfgDir ('AGENTS.md.bak.' + (Get-Date -Format 'yyyyMMdd-HHmmss')); [IO.File]::Copy($dst,$bak,$true); Write-Host ('[备份] 已备份原有规则到: ' + $bak) }; [IO.File]::WriteAllText($dst,$desired,[Text.UTF8Encoding]::new($false)); Write-Host ('[成功] 已安装全局协作规则 AGENTS.md: ' + $dst); if(Test-Path -LiteralPath $legacy){ Write-Host ('[提示] 检测到旧路径同时存在 ' + $legacy + '，建议按需清理或合并。') }"
if errorlevel 1 (
  echo [错误] 安装全局协作规则失败。
  pause
  exit /b 1
)

:DONE
echo.
echo [提示] 规则将在下一次开启新对话或刷新规则配置后生效。
pause
endlocal
