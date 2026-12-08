@echo off
setlocal
cd /d "%~dp0"

set "PYTHON=python"
where python >nul 2>&1
if errorlevel 1 (
  where py >nul 2>&1
  if errorlevel 1 (
    echo No se encontro Python.
    echo Instala Python 3.10 o superior desde https://www.python.org/downloads/
    echo y vuelve a ejecutar este archivo.
    pause
    exit /b 1
  )
  set "PYTHON=py -3"
)

echo Iniciando el servidor local del Asistente Financiero Visual...
echo No cierres la ventana del servidor mientras uses la app.
start "Servidor AFV" /min cmd /k "%PYTHON% -m http.server 8000 --bind 127.0.0.1"
timeout /t 2 /nobreak >nul
start "" "http://127.0.0.1:8000/"
exit /b 0
