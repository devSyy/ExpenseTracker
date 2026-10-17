@echo off
cd /d %~dp0
call npx wrangler deploy
pause
