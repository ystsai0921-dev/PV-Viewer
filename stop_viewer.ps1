[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Write-Host "Stopping PV Viewer service..." -ForegroundColor Yellow

$p5173 = Get-NetTCPConnection -LocalPort 5173 -ErrorAction SilentlyContinue
if ($p5173) {
    Stop-Process -Id $p5173.OwningProcess -Force -ErrorAction SilentlyContinue
}

Write-Host "PV Viewer service stopped successfully!" -ForegroundColor Green
Start-Sleep -Seconds 1
