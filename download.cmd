@echo off
setlocal
chcp 65001 > nul
cd /d "%~dp0"

echo ==========================================
echo GitHub에서 최신 파일을 다운로드합니다...
echo ==========================================

git rev-parse --is-inside-work-tree >nul 2>&1
if errorlevel 1 (
    echo 오류: 이 폴더는 Git 저장소가 아닙니다.
    pause
    exit /b 1
)

git remote get-url origin >nul 2>&1
if errorlevel 1 (
    echo 오류: origin 원격 저장소가 설정되지 않았습니다.
    echo SetAccount.cmd를 먼저 실행하여 저장소를 연결하세요.
    pause
    exit /b 1
)

for /f "delims=" %%B in ('git branch --show-current') do set "BRANCH=%%B"
if not defined BRANCH set "BRANCH=main"

echo 원격 저장소에 연결 중: %BRANCH%
git fetch --prune origin
if errorlevel 1 (
    echo.
    echo 오류: 저장소를 다운로드할 수 없습니다.
    echo 비공개 저장소인 경우 GitHub 로그인 또는 개인용 액세스 토큰 권한을 확인하세요.
    pause
    exit /b 1
)

git merge --ff-only "origin/%BRANCH%"
if errorlevel 1 (
    echo.
    echo 오류: 로컬 변경 사항과 충돌하거나 원격 브랜치가 fast-forward로 갱신될 수 없습니다.
    echo 로컬 변경 사항을 먼저 upload.cmd로 업로드하거나 백업한 뒤 다시 시도하세요.
    pause
    exit /b 1
)

echo.
echo ==========================================
echo 다운로드가 완료되었습니다.
echo ==========================================
pause
exit /b 0
