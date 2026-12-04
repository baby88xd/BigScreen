@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 手写签到墙

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   没有找到 Node.js
  echo   请先安装：https://nodejs.org  （选 LTS 版本，一路下一步）
  echo.
  pause
  exit /b 1
)

echo.
echo   正在启动签到墙...
echo.

node server\server.js

echo.
echo   服务已停止
pause
