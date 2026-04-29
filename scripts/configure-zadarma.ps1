param(
  [string]$User,
  [string]$Password,
  [string]$Server = "sip.zadarma.com"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$envPath = Join-Path $root ".env"
$templatePath = Join-Path $root "asterisk\pjsip.conf.template"
$outputPath = Join-Path $root "asterisk\pjsip.conf"

function Read-DotEnv($path) {
  $values = @{}
  if (Test-Path $path) {
    Get-Content $path | ForEach-Object {
      if ($_ -match '^\s*#' -or $_ -notmatch '=') { return }
      $key, $value = $_ -split '=', 2
      $values[$key.Trim()] = $value.Trim()
    }
  }
  return $values
}

function Set-DotEnvValue($path, $key, $value) {
  if (-not (Test-Path $path)) {
    New-Item -ItemType File -Path $path | Out-Null
  }

  $lines = @(Get-Content $path)
  $updated = $false
  $escapedKey = [regex]::Escape($key)
  $nextLines = $lines | ForEach-Object {
    if ($_ -match "^\s*$escapedKey\s*=") {
      $updated = $true
      "$key=$value"
    } else {
      $_
    }
  }

  if (-not $updated) {
    $nextLines += "$key=$value"
  }

  Set-Content -Path $path -Value $nextLines -Encoding utf8
}

$values = Read-DotEnv $envPath

if ([string]::IsNullOrWhiteSpace($User)) {
  $User = $values["ZADARMA_SIP_USER"]
}
if ([string]::IsNullOrWhiteSpace($Password)) {
  $Password = $values["ZADARMA_SIP_PASSWORD"]
}
if ([string]::IsNullOrWhiteSpace($Server)) {
  $Server = $values["ZADARMA_SIP_SERVER"]
}

if ([string]::IsNullOrWhiteSpace($User) -or [string]::IsNullOrWhiteSpace($Password)) {
  throw "Faltan ZADARMA_SIP_USER o ZADARMA_SIP_PASSWORD. Ejecuta: .\scripts\configure-zadarma.ps1 -User 452669 -Password TU_PASSWORD"
}

Set-DotEnvValue $envPath "ZADARMA_SIP_USER" $User
Set-DotEnvValue $envPath "ZADARMA_SIP_PASSWORD" $Password
Set-DotEnvValue $envPath "ZADARMA_SIP_SERVER" $Server

$config = Get-Content $templatePath -Raw
$config = $config.Replace("{{ZADARMA_SIP_USER}}", $User)
$config = $config.Replace("{{ZADARMA_SIP_PASSWORD}}", $Password)
$config = $config.Replace("{{ZADARMA_SIP_SERVER}}", $Server)

Set-Content -Path $outputPath -Value $config -Encoding ascii
Write-Host "OK: generado asterisk\pjsip.conf para Zadarma ($User@$Server)."
