@echo off
chcp 65001 >nul
set PYTHONIOENCODING=utf-8
cd /d "%~dp0"
echo ============================================
echo  剑雅听力导出（全量，支持断点续跑）
echo  默认分开保存题目、录音和归档
echo ============================================
py fetch_ieltscat_listen.py --resume
echo.
pause
