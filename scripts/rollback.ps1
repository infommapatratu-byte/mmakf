# Roll production back to an earlier deployment (security phase 4).
#
#   & .\scripts\rollback.ps1 -To <deployment-url-or-id> -Expect <commit>
#
# Find the deployment in the Vercel dashboard (Deployments), or list them with
#   npx vercel ls mmakf --scope edurankai
# and take the one whose commit you want back. Vercel switches the domains to it
# at once, without a rebuild, so no migration runs. A rollback never undoes a
# migration that already ran; every migration this repository ships only adds
# (scripts/security/migration-check.mjs refuses destructive ones), so an older
# build keeps working on the newer database.
#
# Run it only on the owner's say-so, like a deploy. It checks afterwards that
# www.mmakf.in reports the commit you expected.
param(
  [Parameter(Mandatory = $true)][string]$To,
  [Parameter(Mandatory = $true)][string]$Expect
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$mmakfConfig = Join-Path $env:USERPROFILE '.vercel-mmakf'
$configArgs = @()
if (Test-Path (Join-Path $mmakfConfig 'auth.json')) { $configArgs = @('--global-config', $mmakfConfig) }

Set-Location $repo
Write-Host "Rolling production back to $To (expecting commit $Expect)"
npx vercel rollback $To --scope edurankai --yes @configArgs
if ($LASTEXITCODE -ne 0) { throw 'vercel rollback failed - production is unchanged.' }

$live = $null
for ($i = 0; $i -lt 12 -and $live -ne $Expect; $i++) {
  try { $live = (Invoke-RestMethod -Uri 'https://www.mmakf.in/api/health' -TimeoutSec 15).version } catch { $live = $null }
  if ($live -ne $Expect) { Start-Sleep -Seconds 5 }
}
if ($live -eq $Expect) { Write-Host "Verified: www.mmakf.in reports $Expect." }
else { Write-Host "WARNING: www.mmakf.in reports '$live', not $Expect. Check the Vercel dashboard." }
