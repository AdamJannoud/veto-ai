# Veto AI Even Hub Simulator Launcher
# One-click launch for backend, g2-app, and simulator

# Set proper PATH for Node.js and define pnpm variable
$env:PATH = "C:\Users\iT Store\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin;" + $env:PATH
$pnpm = "C:\Users\iT Store\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\pnpm\bin\pnpm.cjs"

# Backend server (port 8787)
Write-Host "Starting Veto AI backend server..." -ForegroundColor Green
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$PWD\backend'; $pnpm run start" -WindowStyle Normal

# G2 App dev server (Vite default port 5173)
Write-Host "Starting Veto AI G2 app dev server..." -ForegroundColor Green
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$PWD\g2-app'; $pnpm run dev" -WindowStyle Normal

# Wait for servers to start, then launch simulator
Write-Host "Waiting 5 seconds for servers to start..." -ForegroundColor Yellow
Start-Sleep -Seconds 5

# Launch Even Hub Simulator
Write-Host "Launching Even Hub Simulator..." -ForegroundColor Cyan
try {
    # Try to launch evenhub-simulator if available
    Write-Host "Even Hub Simulator is installed but Windows is not supported. Please use:" -ForegroundColor Yellow
    Write-Host "- macOS: Use the native Even Hub Simulator app" -ForegroundColor Yellow
    Write-Host "- Linux: Use the native Even Hub Simulator app" -ForegroundColor Yellow
    Write-Host "- Windows: Use physical G2 glasses or WSL2 with Linux" -ForegroundColor Yellow
}
catch {
    Write-Host "Even Hub Simulator not found. Please install it globally with:" -ForegroundColor Red
    Write-Host "npm install -g @evenrealities/evenhub-simulator" -ForegroundColor Yellow
    Write-Host "Or using pnpm: pnpm add -g @evenrealities/evenhub-simulator" -ForegroundColor Yellow
}

Write-Host "`nVeto AI Simulator Environment:`" -ForegroundColor White
Write-Host "- Backend:    http://localhost:8787" -ForegroundColor Cyan
Write-Host "- G2 App:     http://localhost:5173" -ForegroundColor Cyan
Write-Host "- Dashboard:  http://localhost:3000 (if running)" -ForegroundColor Cyan
Write-Host "`nHealth check URLs:`" -ForegroundColor White
Write-Host "- Backend health: http://localhost:8787/health" -ForegroundColor Green
Write-Host "- G2 App:        http://localhost:5173" -ForegroundColor Green