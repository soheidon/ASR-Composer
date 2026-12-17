param(
  [string]$KeyDir = 'C:\Users\Sohei\.tauri\poverello-release-keys',
  [string]$OutputDir
)

$ErrorActionPreference = 'Stop'

$ExpectedKeyId = '86A10C13103638D7'
$RepoRoot = Split-Path -Parent $PSScriptRoot
$PackageJsonPath = Join-Path $RepoRoot 'package.json'
$TauriConfPath = Join-Path $RepoRoot 'src-tauri\tauri.conf.json'
$CargoTomlPath = Join-Path $RepoRoot 'src-tauri\Cargo.toml'

$pkg = Get-Content -LiteralPath $PackageJsonPath -Raw | ConvertFrom-Json
$tauriConf = Get-Content -LiteralPath $TauriConfPath -Raw | ConvertFrom-Json
$cargoRaw = Get-Content -LiteralPath $CargoTomlPath -Raw
if ($cargoRaw -notmatch '(?m)^version\s*=\s*"([^"]+)"') {
  throw 'Failed to read version from src-tauri/Cargo.toml'
}
$cargoVersion = $Matches[1]

$version = [string]$tauriConf.version
if ($pkg.version -ne $version -or $cargoVersion -ne $version) {
  throw "Version mismatch: package.json=$($pkg.version), tauri.conf.json=$version, Cargo.toml=$cargoVersion"
}

$privKeyPath = Join-Path $KeyDir 'production.key'
$passwordPath = Join-Path $KeyDir '.production-password'
$pubKeyPath = Join-Path $KeyDir 'production.key.pub'

foreach ($required in @($privKeyPath, $passwordPath, $pubKeyPath)) {
  if (-not (Test-Path -LiteralPath $required -PathType Leaf)) {
    throw "Required signing key file not found: $required"
  }
}

$pubKeyB64 = (Get-Content -LiteralPath $pubKeyPath -Raw).Trim()
$pubKeyText = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($pubKeyB64))
if ($pubKeyText -notmatch $ExpectedKeyId) {
  throw "Public key ID mismatch: expected $ExpectedKeyId in $pubKeyPath"
}

if ([string]::IsNullOrWhiteSpace($OutputDir)) {
  $OutputDir = Join-Path $RepoRoot "release-artifacts\v$version"
}
New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null

$prevKey = [Environment]::GetEnvironmentVariable('TAURI_SIGNING_PRIVATE_KEY', 'Process')
$prevPass = [Environment]::GetEnvironmentVariable('TAURI_SIGNING_PRIVATE_KEY_PASSWORD', 'Process')

try {
  $privKeyContent = (Get-Content -LiteralPath $privKeyPath -Raw).Trim()
  $privKeyPass = (Get-Content -LiteralPath $passwordPath -Raw).Trim()
  if ([string]::IsNullOrWhiteSpace($privKeyContent) -or [string]::IsNullOrWhiteSpace($privKeyPass)) {
    throw 'Signing private key or password file is empty.'
  }

  [Environment]::SetEnvironmentVariable('TAURI_SIGNING_PRIVATE_KEY', $privKeyContent, 'Process')
  [Environment]::SetEnvironmentVariable('TAURI_SIGNING_PRIVATE_KEY_PASSWORD', $privKeyPass, 'Process')

  Push-Location $RepoRoot
  try {
    npm run tauri build
    if ($LASTEXITCODE -ne 0) {
      throw "tauri build failed with exit code $LASTEXITCODE"
    }
  }
  finally {
    Pop-Location
  }

  $nsisDir = Join-Path $RepoRoot 'src-tauri\target\release\bundle\nsis'
  $rawSetup = Join-Path $nsisDir "ASR Composer_${version}_x64-setup.exe"
  $rawSig = "${rawSetup}.sig"
  if (-not (Test-Path -LiteralPath $rawSetup -PathType Leaf)) {
    throw "Expected NSIS installer not found: $rawSetup"
  }
  if (-not (Test-Path -LiteralPath $rawSig -PathType Leaf)) {
    throw "Expected updater signature not found: $rawSig"
  }

  $normSetup = Join-Path $OutputDir "ASR-Composer_${version}_x64-setup.exe"
  $normSig = "${normSetup}.sig"
  $manifestOut = Join-Path $OutputDir 'latest.json'

  Copy-Item -LiteralPath $rawSetup -Destination $normSetup -Force
  Copy-Item -LiteralPath $rawSig -Destination $normSig -Force

  node (Join-Path $PSScriptRoot 'generate-updater-manifest.mjs') `
    --version $version `
    --installer $normSetup `
    --sig $normSig `
    --output $manifestOut
  if ($LASTEXITCODE -ne 0) {
    throw "generate-updater-manifest.mjs failed with exit code $LASTEXITCODE"
  }

  Write-Host "Release artifacts ready in: $OutputDir"
}
finally {
  [Environment]::SetEnvironmentVariable('TAURI_SIGNING_PRIVATE_KEY', $prevKey, 'Process')
  [Environment]::SetEnvironmentVariable('TAURI_SIGNING_PRIVATE_KEY_PASSWORD', $prevPass, 'Process')
}
