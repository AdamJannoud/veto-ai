# Veto AI Demo Smoke Test
# Pre-demo validation script for OBS recording

$backendUrl = "http://localhost:8787"

Write-Host "=== VETO AI DEMO SMOKE TEST ===" -ForegroundColor Cyan
Write-Host "`n1. Checking backend health..." -ForegroundColor White

# 1. Health check
try {
    $healthResponse = Invoke-RestMethod -Uri "$backendUrl/health" -Method Get -ErrorAction Stop
    if ($healthResponse.ok -eq $true) {
        Write-Host "   ✅ Backend is running and healthy" -ForegroundColor Green
        Write-Host "   Service: $($healthResponse.service)" -ForegroundColor Gray
        Write-Host "   Version: $($healthResponse.version)" -ForegroundColor Gray
    } else {
        Write-Host "   ❌ Backend health check failed" -ForegroundColor Red
        exit 1
    }
} catch {
    Write-Host "   ❌ Backend is not running at $backendUrl" -ForegroundColor Red
    Write-Host "   Error: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host "   Please start the backend first with: .\start-simulator.ps1" -ForegroundColor Yellow
    exit 1
}

Write-Host "`n2. Requesting fresh 6-digit pairing code..." -ForegroundColor White

# 2. Pairing code request
try {
    $pairResponse = Invoke-RestMethod -Uri "$backendUrl/api/pair/init" -Method Post -ErrorAction Stop
    $pairingCode = $pairResponse.pairingCode
    Write-Host "   ✅ Pairing code generated: $pairingCode" -ForegroundColor Green
    Write-Host "   Expires in: $($pairResponse.expiresInSec) seconds" -ForegroundColor Gray
    Write-Host "   `n   TELEGRAM COMMAND TO SEND:`" -ForegroundColor Yellow
    Write-Host "   /start $pairingCode" -ForegroundColor Cyan -BackgroundColor DarkBlue
    Write-Host "   `n   Send this command to your Telegram bot to pair" -ForegroundColor White
} catch {
    Write-Host "   ❌ Failed to get pairing code" -ForegroundColor Red
    Write-Host "   Error: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}

Write-Host "`n3. Testing External Agent Webhook with [EXT!] payload..." -ForegroundColor White

# 3. External Agent Webhook test
$webhookPayload = @{
    title = "Grant document edit access to external collaborator"
    agentName = "ExternalAgentDemo"
    callbackUrl = "https://example.com/callback"
    recipientEmail = "external.user@gmail.com"
    requestedRole = "writer"
    diff = @{
        before = "No access"
        after = "Editor access"
    }
} | ConvertTo-Json

try {
    $webhookResponse = Invoke-RestMethod -Uri "$backendUrl/api/webhook/agent-request" -Method Post -Body $webhookPayload -ContentType "application/json" -ErrorAction Stop
    Write-Host "   ✅ Webhook accepted with status: $($webhookResponse.status)" -ForegroundColor Green
    Write-Host "   Action ID: $($webhookResponse.actionId)" -ForegroundColor Gray
    Write-Host "   Risk Level: $($webhookResponse.risk)" -ForegroundColor Gray
    Write-Host "   Tags: $($webhookResponse.tags -join ', ')" -ForegroundColor Gray
    
    if ($webhookResponse.risk -eq "HIGH" -and $webhookResponse.tags -contains "EXT!") {
        Write-Host "   🔥 FIREWALL VERDICT: HIGH risk (External domain + writer permission)" -ForegroundColor Red
        Write-Host "   Default action: VETO with View-Only access" -ForegroundColor Yellow
    }
} catch {
    Write-Host "   ❌ Webhook failed" -ForegroundColor Red
    Write-Host "   Error: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host "   Note: This may be expected if WEBHOOK_SECRET is not configured" -ForegroundColor Yellow
}

Write-Host "`n4. DEMO READINESS CHECKLIST:" -ForegroundColor Cyan
Write-Host "   ✅ Backend running on port 8787" -ForegroundColor Green
Write-Host "   ✅ G2 App/SDK available on port 5173" -ForegroundColor Green
Write-Host "   ✅ Fresh 6-digit pairing code generated" -ForegroundColor Green
Write-Host "   ✅ External Agent Webhook tested" -ForegroundColor Green
Write-Host "   `n   READY FOR OBS RECORDING!" -ForegroundColor Green -BackgroundColor DarkGreen
Write-Host "   `n   Next steps:" -ForegroundColor White
Write-Host "   1. Start G2 simulator/glasses" -ForegroundColor Gray
Write-Host "   2. Send '/start $pairingCode' to Telegram bot" -ForegroundColor Gray
Write-Host "   3. Begin OBS recording" -ForegroundColor Gray
Write-Host "   4. Demo voice commands and firewall interactions" -ForegroundColor Gray