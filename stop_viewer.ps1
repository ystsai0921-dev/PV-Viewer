[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Write-Host "Stopping PV Viewer services..." -ForegroundColor Yellow

$p8000 = Get-NetTCPConnection -LocalPort 8000 -ErrorAction SilentlyContinue
if ($p8000) {
    Stop-Process -Id $p8000.OwningProcess -Force -ErrorAction SilentlyContinue
}

$p5173 = Get-NetTCPConnection -LocalPort 5173 -ErrorAction SilentlyContinue
if ($p5173) {
    Stop-Process -Id $p5173.OwningProcess -Force -ErrorAction SilentlyContinue
}

Write-Host "PV Viewer services stopped successfully!" -ForegroundColor Green
Start-Sleep -Seconds 1