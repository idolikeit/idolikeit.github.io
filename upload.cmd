@echo off
setlocal
chcp 65001 > nul
cd /d "%~dp0"

echo ==========================================
echo           Git 업로드 (Add / Commit / Push)
echo ==========================================
echo.

:: Git 저장소 확인
git rev-parse --is-inside-work-tree >nul 2>&1
if errorlevel 1 (
    echo 오류: Git 저장소가 아닙니다.
    pause
    exit /b 1
)

:: 현재 브랜치 확인
for /f "delims=" %%B in ('git branch --show-current') do set "branch=%%B"
if not defined branch set "branch=main"

echo 현재 브랜치: %branch%
git status --short
echo.

:: 커밋 메시지 입력 받기
set "commit_msg="
set /p "commit_msg=커밋 메시지를 입력하세요 (미입력 시 기본 메시지 사용): "
if not defined commit_msg set "commit_msg=Update website"

echo.
echo [1/4] 변경된 파일 추가 중...
git add -A

echo [2/4] 커밋 생성 중... ("%commit_msg%")
git commit -m "%commit_msg%"

echo [3/4] 원격 변경 사항 동기화 중...
git pull --rebase origin "%branch%"
if errorlevel 1 goto :git_error

echo [4/4] 원격 저장소로 업로드(Push) 중...
git push -u origin "%branch%"
if errorlevel 1 goto :git_error

echo.
echo ==========================================
echo               업로드 완료!
echo ==========================================
pause
exit /b 0

:git_error
echo.
echo 오류: Git 작업이 실패했습니다. 위 메시지를 확인하세요.
pause
exit /b 1
