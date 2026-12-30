[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$Host.UI.RawUI.WindowTitle = "PV Viewer - Web CAD Viewer"

Write-Host "======================================================================" -ForegroundColor Cyan
Write-Host "         PV Viewer - Web CAD Viewer (One-Click Launcher)" -ForegroundColor Cyan
Write-Host "======================================================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "  Supported Formats (100% Client-Side WASM):" -ForegroundColor White
Write-Host "    1. AutoCAD    : .dwg, .dxf, .dwf, .dwfx, .dws, .dwt" -ForegroundColor Gray
Write-Host "    2. SolidWorks : .sldasm, .slddrw, .sldprt" -ForegroundColor Gray
Write-Host "    3. 3D Models  : .step, .stp, .iges, .igs, .glb, .gltf, .stl, .skp" -ForegroundColor Gray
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
$frontendDir = Join-Path $baseDir "frontend"

# Ensure Node.js is in PATH
$env:Path = "C:\Program Files\nodejs;$env:Path"

# Stop existing process on 5173 if any
$p5173 = Get-NetTCPConnection -LocalPort 5173 -ErrorAction SilentlyContinue
if ($p5173) {
    Stop-Process -Id $p5173.OwningProcess -Force -ErrorAction SilentlyContinue
}

# 1. Start Frontend
Write-Host "[1/2] Starting Frontend 3D Viewport (Vite React - Port 5173)..." -ForegroundColor Green
$npmCmd = "C:\Program Files\nodejs\npm.cmd"
Start-Process -FilePath "cmd.exe" -ArgumentList "/c cd /d `"$frontendDir`" && `"$npmCmd`" run dev -- --host 127.0.0.1 --port 5173" -WindowStyle Minimized

# 2. Open Browser
Write-Host "[2/2] Waiting for service to be ready, opening browser..." -ForegroundColor Green
Start-Sleep -Seconds 2

Start-Process "http://localhost:5173"

Write-Host ""
Write-Host "======================================================================" -ForegroundColor Cyan
Write-Host "  [SUCCESS] PV Viewer is now running in your browser!" -ForegroundColor Green
Write-Host ""
Write-Host "  Frontend URL : http://localhost:5173" -ForegroundColor White
Write-Host ""
Write-Host "  To stop the service, run: stop_viewer.bat" -ForegroundColor Yellow
Write-Host "======================================================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "Press any key to close this launcher window..." -ForegroundColor Gray
$null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
