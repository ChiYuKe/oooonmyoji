@echo off
setlocal
cd /d "%~dp0" || exit /b 1
if not exist "..\autoflow-device-sdk\autoflow\__init__.py" (
  echo Clone ChiYuKe/autoflow-device-sdk beside this repository first.
  goto failed
)
if not exist ".venv\Scripts\python.exe" py -3.12 -m venv .venv
if not exist ".venv\Scripts\python.exe" goto failed
set "PY=.venv\Scripts\python.exe"
"%PY%" -m pip install --disable-pip-version-check "setuptools>=77" wheel -r config\requirements\dev.txt textual==8.2.8 || goto failed
"%PY%" -m pip install --no-deps --no-build-isolation -e ..\autoflow-device-sdk || goto failed
if not exist "config\config.json" copy /y "config\config.example.json" "config\config.json" >nul
if not exist "config\config.json" goto failed
cd desktop || goto failed
if not exist "node_modules\electron\package.json" (
  call npm ci --prefer-offline --no-audit --no-fund || goto failed
)
node -e "require('electron')" || goto failed
if not exist "node_modules\electron\dist\electron.exe" goto failed
echo Ready. Run .\desktop\start-desktop.bat
exit /b 0
:failed
echo Setup failed. Check the output above.
if /i not "%~1"=="--no-pause" pause
exit /b 1
