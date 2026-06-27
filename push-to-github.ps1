# Push rent-a-car to GitHub (one-time: paste your token when prompted)
# 1. Opens GitHub token page in browser
# 2. You create token, copy it, paste here
# 3. Script pushes and removes token from git config

$repo = "https://github.com/Flamur_Hoti/rent-a-car.git"
$tokenPage = "https://github.com/settings/tokens/new?description=rent-a-car&scopes=repo"

Write-Host "Opening GitHub token creation page in your browser..." -ForegroundColor Cyan
Start-Process $tokenPage

Write-Host ""
Write-Host "1. Click 'Generate token' at the bottom" -ForegroundColor Yellow
Write-Host "2. Copy the token (starts with ghp_)" -ForegroundColor Yellow
Write-Host "3. Paste it below when prompted" -ForegroundColor Yellow
Write-Host ""

$token = Read-Host "Paste your token here" -AsSecureString
$BSTR = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($token)
$plainToken = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($BSTR)
[System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($BSTR)

if ([string]::IsNullOrWhiteSpace($plainToken)) {
    Write-Host "No token entered. Exiting." -ForegroundColor Red
    exit 1
}

# Push using token in URL (not stored)
$pushUrl = "https://Flamur_Hoti:$plainToken@github.com/Flamur_Hoti/rent-a-car.git"
$plainToken = $null

Set-Location $PSScriptRoot
git push $pushUrl main
$pushOk = $LASTEXITCODE -eq 0

if ($pushOk) {
    git branch --set-upstream-to=origin/main main 2>$null
    Write-Host ""
    Write-Host "Done! Your code is at https://github.com/Flamur_Hoti/rent-a-car" -ForegroundColor Green
} else {
    Write-Host "Push failed. Check your token and try again." -ForegroundColor Red
    exit 1
}
