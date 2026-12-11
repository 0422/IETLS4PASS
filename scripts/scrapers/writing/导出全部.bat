@echo off
chcp 65001 >nul
set PYTHONIOENCODING=utf-8
cd /d "%~dp0"
echo ============================================
echo  剑雅写作导出（Task 1 + Task 2，共 128 题）
echo  默认分开保存写作题库与导出归档
echo ============================================
py fetch_ieltscat_writing.py --html
echo.
pause
