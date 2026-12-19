@echo off
set "ROOT=%~dp0"
set "PYTHON=%ROOT%backend\.venv\Scripts\python.exe"
set "SECRETS=%ROOT%backend\local-secrets.txt"
set "PYTHONIOENCODING=utf-8"
set "PYTHONDONTWRITEBYTECODE=1"
rem Interactive API docs at http://127.0.0.1:8002/docs - only on this computer
set "ENEV_ENABLE_DOCS=1"

rem First run: copy the shared settings from Enev Group Management
if not exist "%SECRETS%" "%PYTHON%" "%ROOT%backend\setup_secrets.py" "%ROOT%..\..\Enev Group Management\enev-group-management"

if not exist "%SECRETS%" (
    echo The settings were not created. Run backend\setup_secrets.py with the path to enev-group-management.
    pause
    exit /b 1
)

for /f "usebackq tokens=1,* delims==" %%A in ("%SECRETS%") do set "%%A=%%B"

rem Dated copy of the rooming data in backend\backups (the last 30 are kept)
"%PYTHON%" "%ROOT%backend\backup_db.py"

rem Management must run too (its start.bat, API on :8001): rooming reads trips from it
cd /d "%ROOT%backend"
"%PYTHON%" -m uvicorn main:app --host 127.0.0.1 --port 8002
pause
