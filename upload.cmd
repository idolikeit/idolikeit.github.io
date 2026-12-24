@echo off
chcp 65001 > nul
echo ==========================================
echo           Git 업로드 (Add / Commit / Push)
echo ==========================================
echo.

:: 변경 사항 확인
git status
echo.

:: 커밋 메시지 입력 받기
set /p commit_msg="커밋 메시지를 입력하세요 (미입력 시 현재 시간으로 자동 저장): "

if "%commit_msg%"=="" (
    set commit_msg=Update: %date% %time%
)

echo.
echo [1/3] 변경된 파일 추가 중...
git add .

echo [2/3] 커밋 생성 중... ("%commit_msg%")
git commit -m "%commit_msg%"

echo [3/3] 원격 저장소로 업로드(Push) 중...
git push origin main

echo.
echo ==========================================
echo               업로드 완료!
echo ==========================================
pause
