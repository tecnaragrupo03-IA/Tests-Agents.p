@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe (
  echo Creando entorno virtual...
  python -m venv .venv
  .venv\Scripts\python.exe -m pip install -r requirements.txt
)
if "%GEMINI_API_KEY%"=="" if not exist clave_gemini.txt (
  echo.
  echo No hay clave de Gemini. Creala gratis en https://aistudio.google.com/apikey
  set /p CLAVE="Pega aqui tu clave y pulsa Enter: "
  call echo %%CLAVE%%> clave_gemini.txt
)
echo Abriendo http://localhost:8000
start "" http://localhost:8000
.venv\Scripts\python.exe -m uvicorn server:app --app-dir app --port 8000
