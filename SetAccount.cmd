@echo off
chcp 65001 > nul
echo ==========================================
echo Git 로컬 설정을 진행합니다.
echo ==========================================

:: 1. Git 저장소 초기화
git init

:: 2. 작성자(커밋 로그) 정보 설정
git config --local user.name "idolikeit"
git config --local user.email "idolikeit@naver.com"

:: 3. 원격 저장소(origin) 연결 (일반 HTTPS 주소 사용)
set REPO_NAME=TextViwer
git remote remove origin 2>nul
git remote add origin https://github.com/idolikeit/idolikeit.github.io.git

echo.
echo 설정이 완료되었습니다! 현재 연결된 원격 주소:
git remote -v
pause