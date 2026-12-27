@echo off
setlocal
cd /d "%~dp0"
set "NODE=C:\Program Files\nodejs\node.exe"
if not exist "%NODE%" set "NODE=node"
title Oobliterated Remote - Ponte do PC
echo Iniciando a ponte do Oobliterated Remote...
"%NODE%" "%~dp0bridge\server.mjs" %*
echo.
echo A ponte foi encerrada. Pressione qualquer tecla para fechar.
pause >nul
