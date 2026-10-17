@echo off
rem 사용법: sync-restore.bat <UNIX초 타임스탬프>
rem D1 Time Travel 복원 + epoch 증가를 한 번에 실행한다 (epoch 증가 누락 시 기기별 레코드 누락)
cd /d %~dp0
if "%~1"=="" (echo 복원 시점 UNIX 타임스탬프를 인자로 주세요 & exit /b 1)
call npx wrangler d1 time-travel restore expense-sync --timestamp=%1 || exit /b 1
call npx wrangler d1 execute expense-sync --remote --command "UPDATE spaces SET epoch = epoch + 1" || exit /b 1
echo 복원 완료. 각 기기는 다음 동기화 때 자동으로 서버 데이터에 다시 맞춥니다.
pause
