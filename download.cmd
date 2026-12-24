@echo off
chcp 65001 > nul
echo ==========================================
echo GitHub에서 최신 파일을 다운로드합니다...
echo ==========================================

:: 현재 브랜치 이름 자동 확인
for /f "tokens=*" %%i in ('git branch --show-current') do set BRANCH=%%i
if "%BRANCH%"=="" set BRANCH=main

:: 최신 내역 가져오기
git pull origin %BRANCH%

echo.
echo ==========================================
echo 다운로드가 완료되었습니다.
echo ==========================================
pause
