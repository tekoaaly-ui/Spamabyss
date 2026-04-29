Write-Host "SIP-Sentinel Setup (Zero Cost)" -ForegroundColor Cyan

function Require-Command {
    param([string]$Name)
    if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
        Write-Host "$Name is required but was not found." -ForegroundColor Red
        exit 1
    }
}

Require-Command docker

docker --version | Out-Host

if (-not (Test-Path ".env")) {
    Copy-Item ".env.example" ".env"
    Write-Host "Created .env from .env.example" -ForegroundColor Green
}

$openRouter = Read-Host "OPENROUTER_API_KEY"
$groq = Read-Host "GROQ_API_KEY"

(Get-Content ".env") `
    -replace "^OPENROUTER_API_KEY=.*", "OPENROUTER_API_KEY=$openRouter" `
    -replace "^GROQ_API_KEY=.*", "GROQ_API_KEY=$groq" |
    Set-Content ".env"

docker compose build
docker compose up -d

Start-Sleep -Seconds 10
Invoke-RestMethod "http://localhost:3000/health" | ConvertTo-Json -Depth 5
