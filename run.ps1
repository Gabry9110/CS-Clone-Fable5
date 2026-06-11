# CS-Clone launcher (Windows PowerShell): installs dependencies on first run, then starts the server.
Set-Location -Path $PSScriptRoot

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Host "Error: Node.js is not installed (version 18+ required)." -ForegroundColor Red
    Write-Host "Install it from https://nodejs.org" -ForegroundColor Red
    exit 1
}

if (-not (Test-Path "node_modules")) {
    Write-Host "Installing dependencies (three, ws)..."
    npm install
}

Write-Host "Starting CS-Clone server on http://localhost:8087"
npm start
