@echo off
title Simple Core (SC v1) - Local Server
echo Starting Simple Core on http://localhost:3080 ...
start "" "http://localhost:3080"
where python >nul 2>nul
if %ERRORLEVEL% EQU 0 (
    python server.py
) else (
    node server.js
)
pause
