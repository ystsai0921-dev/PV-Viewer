[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$Host.UI.RawUI.WindowTitle = "PV Viewer - Web CAD Viewer"

Write-Host "======================================================================" -ForegroundColor Cyan
Write-Host "         PV Viewer - Web CAD Viewer (One-Click Launcher)" -ForegroundColor Cyan
Write-Host "======================================================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "  Supported Formats:" -ForegroundColor White
Write-Host "    1. AutoCAD    : .dwg, .dxf, .dwf, .dwfx, .dws, .dwt" -ForegroundColor Gray
Write-Host "    2. SolidWorks : .sldasm, .slddrw, .sldprt" -ForegroundColor Gray
Write-Host ""
Write-Host "  Mouse Controls:" -ForegroundColor Yellow
Write-Host "    * Left Click       : Select Object (View dimensions & properties)" -ForegroundColor Gray
Write-Host "    * Right Click      : Context Menu (Section cut, Export, Edit)" -ForegroundColor Gray
Write-Host "    * Middle Drag      : Orbit (Rotate 3D View)" -ForegroundColor Gray
Write-Host "    * Shift + Mid Drag : Pan (Translate View)" -ForegroundColor Gray
Write-Host "    * Scroll Wheel     : Zoom View" -ForegroundColor Gray
Write-Host ""
Write-Host "======================================================================" -ForegroundColor Cyan
Write-Host ""

$baseDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$backendDir = Join-Path $baseDir "backend"
$frontendDir = Join-Path $baseDir "frontend"

# Ensure Node.js & Python are in PATH
$localApp = [System.Environment]::GetFolderPath('LocalApplicationData')
$env:Path = "C:\Program Files\nodejs;$localApp\Programs\Python\Python314;$env:Path"

# Stop existing processes on 8000 & 5173 if any
$p8000 = Get-NetTCPConnection -LocalPort 8000 -ErrorAction SilentlyContinue
if ($p8000) {
    Stop-Process -Id $p8000.OwningProcess -Force -ErrorAction SilentlyContinue
}
$p5173 = Get-NetTCPConnection -LocalPort 5173 -ErrorAction SilentlyContinue
if ($p5173) {
    Stop-Process -Id $p5173.OwningProcess -Force -ErrorAction SilentlyContinue
}

# 1. Start Backend
Write-Host "[1/3] Starting Backend CAD Parser (FastAPI - Port 8000)..." -ForegroundColor Green
$backendVenvPython = Join-Path $backendDir ".venv\Scripts\python.exe"
Start-Process -FilePath "cmd.exe" -ArgumentList "/c cd /d `"$backendDir`" && `"$backendVenvPython`" -m uvicorn app.main:app --host 127.0.0.1 --port 8000" -WindowStyle Minimized

# 2. Start Frontend
Write-Host "[2/3] Starting Frontend 3D Viewport (Vite React - Port 5173)..." -ForegroundColor Green
$npmCmd = "C:\Program Files\nodejs\npm.cmd"
Start-Process -FilePath "cmd.exe" -ArgumentList "/c cd /d `"$frontendDir`" && `"$npmCmd`" run dev -- --host 127.0.0.1 --port 5173" -WindowStyle Minimized

# 3. Open Browser
Write-Host "[3/3] Waiting for services to be ready, opening browser..." -ForegroundColor Green
Start-Sleep -Seconds 3

Start-Process "http://localhost:5173"

Write-Host ""
Write-Host "======================================================================" -ForegroundColor Cyan
Write-Host "  [SUCCESS] PV Viewer is now running in your browser!" -ForegroundColor Green
Write-Host ""
Write-Host "  Frontend URL : http://localhost:5173" -ForegroundColor White
Write-Host "  Backend API  : http://localhost:8000/docs" -ForegroundColor White
Write-Host ""
Write-Host "  To stop the services, run: stop_viewer.bat" -ForegroundColor Yellow
Write-Host "======================================================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "Press any key to close this launcher window..." -ForegroundColor Gray
$null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")