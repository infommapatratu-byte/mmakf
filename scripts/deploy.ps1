# Deploy the COMMITTED code (HEAD) of this repository to production on Vercel.
#
#   Inside the project folder:   .\scripts\deploy.ps1
#   From anywhere:               & "C:\Users\user\Downloads\mmakf-astro\mmakf-astro\scripts\deploy.ps1"
#
# WHY A SCRIPT. The hand-typed sequence (archive HEAD, extract, copy the Vercel
# link, deploy) failed silently when it was run from inside the previous export
# folder: "git archive" answered "not a git repository", the OLD archive was
# extracted again, and the OLD code went to production while every step looked
# finished. This always works from the repository root, into a fresh folder,
# stops at the first failure, and puts you back where you started.
#
# Only committed work is deployed. Uncommitted edits in the working tree are
# never shipped.
#
# After a successful deploy, every page in the live sitemap is submitted to
# IndexNow (Bing, Yandex, Seznam, Naver; ChatGPT search and Copilot read Bing),
# so changes are recrawled at once. Skip it with:  .\scripts\deploy.ps1 -SkipIndexNow
#
# KIN Global Security's first director is named once, by the owner, with:
#   .\scripts\deploy.ps1 -GsecFirstDirector <name@karate.net.in> -GsecFirstDirectorName "Full Name"
# The production build, which holds the database, enrols that existing account
# (scripts/migrate-on-deploy.mjs runs scripts/gsec-bootstrap.ts), and this
# script then reads that build's log and says whether it worked
# (scripts/gsec-director-outcome.mjs). Refused once any director is in force;
# after that, directors are made in /security/admin. Add -GsecCreateAccount
# when the address has no account yet: it is made with no password, and its
# holder chooses one with a link from https://www.karate.net.in/recover.

param([switch]$SkipIndexNow, [string]$GsecFirstDirector = '', [string]$GsecFirstDirectorName = '', [switch]$GsecCreateAccount)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$start = Get-Location

try {
  Set-Location $repo

  # Checked before anything else runs, so a typo never costs a deploy.
  $gsecArgs = @()
  if ($GsecFirstDirector) {
    if ($GsecFirstDirector -notmatch '^[^\s@]+@[^\s@]+\.[^\s@]+$') { throw 'GsecFirstDirector must be an email address - nothing was deployed.' }
    # KIN staff use their own name@karate.net.in (src/lib/kin-staff-email.ts); the build refuses any other address, so say so now.
    if ($GsecFirstDirector -notmatch '@karate\.net\.in$') { throw 'GsecFirstDirector must be a name@karate.net.in account - nothing was deployed.' }
    if ($GsecFirstDirectorName.Trim().Length -lt 2) { throw 'GsecFirstDirectorName must be the director''s name - nothing was deployed.' }
    $gsecArgs = @('--build-env', "GSEC_FIRST_DIRECTOR=$GsecFirstDirector", '--build-env', "GSEC_FIRST_DIRECTOR_NAME=$($GsecFirstDirectorName.Trim())")
    if ($GsecCreateAccount) { $gsecArgs += @('--build-env', 'GSEC_FIRST_DIRECTOR_CREATE=yes') }
  }
  elseif ($GsecCreateAccount) { throw 'GsecCreateAccount goes with -GsecFirstDirector - nothing was deployed.' }

  $commit = (git rev-parse --short HEAD 2>$null)
  if ($LASTEXITCODE -ne 0 -or -not $commit) { throw "Not a git repository: $repo" }
  $commit = $commit.Trim()
  $subject = (git log -1 --format=%s).Trim()

  if (-not (Test-Path (Join-Path $repo '.vercel\project.json'))) {
    throw 'This folder is not linked to the Vercel project (.vercel\project.json is missing).'
  }

  # Security gates (security phase 4): no credential in the code, and no
  # destructive migration since the commit that is live. Either stops the
  # deploy before anything is uploaded.
  node (Join-Path $repo 'scripts\security\secret-scan.mjs')
  if ($LASTEXITCODE -ne 0) { throw 'Secret scan failed - nothing was deployed.' }
  node (Join-Path $repo 'scripts\security\migration-check.mjs')
  if ($LASTEXITCODE -ne 0) { throw 'Migration safety check failed - nothing was deployed.' }

  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $out = Join-Path $env:TEMP "mmakf-deploy-$stamp"
  $tar = "$out.tar"
  New-Item -ItemType Directory -Path (Join-Path $out '.vercel') -Force | Out-Null

  git archive HEAD -o $tar
  if ($LASTEXITCODE -ne 0) { throw 'git archive failed - nothing was deployed.' }
  tar -xf $tar -C $out
  if ($LASTEXITCODE -ne 0) { throw 'Extracting the archive failed - nothing was deployed.' }
  Copy-Item (Join-Path $repo '.vercel\project.json') (Join-Path $out '.vercel\project.json')

  Write-Host ''
  Write-Host "Deploying commit $commit : $subject"
  Write-Host "From $out"
  Write-Host ''

  Set-Location $out
  # The federation's own Vercel sign-in, kept apart from this computer's default
  # one (22 November 2026: another project signed the default CLI in to a
  # different account, and the deploy failed with "The specified scope does not
  # exist"). Made once with:  npx vercel login --global-config "$env:USERPROFILE\.vercel-mmakf"
  # Since 23 November 2026 the default CLI login is the federation's too, at the
  # owner's request, and .vercel-mmakf is a junction to the default login folder
  # (%APPDATA%\xdg.data\com.vercel.cli), so the two can never hold diverging
  # copies of one rotating token.
  $mmakfConfig = Join-Path $env:USERPROFILE '.vercel-mmakf'
  $configArgs = @()
  if (Test-Path (Join-Path $mmakfConfig 'auth.json')) { $configArgs = @('--global-config', $mmakfConfig) }
  # The commit travels with the deployment: /api/health reports it as `version`,
  # and the build names its service worker after it.
  npx vercel deploy --prod --yes --scope edurankai --build-env MMAKF_COMMIT=$commit --env MMAKF_COMMIT=$commit @gsecArgs @configArgs
  if ($LASTEXITCODE -ne 0) {
    throw 'vercel deploy failed. If it says "The specified scope does not exist", the CLI is signed in to another account: run  npx vercel login --global-config "$env:USERPROFILE\.vercel-mmakf"  with the account that owns team edurankai, then deploy again.'
  }

  Write-Host ''
  Write-Host "Deployed commit $commit. Check https://www.mmakf.in/api/health"

  # Deployment integrity: the live site must report this commit.
  $live = $null
  for ($i = 0; $i -lt 12 -and $live -ne $commit; $i++) {
    try { $live = (Invoke-RestMethod -Uri 'https://www.mmakf.in/api/health' -TimeoutSec 15).version } catch { $live = $null }
    if ($live -ne $commit) { Start-Sleep -Seconds 5 }
  }
  if ($live -eq $commit) {
    Write-Host "Verified: www.mmakf.in reports $commit."
    # Remembered locally, for the migration check after a dashboard redeploy (which reports "dev").
    Set-Content -Path (Join-Path $repo '.vercel\last-deployed-commit') -Value $commit -Encoding ascii
  }
  else { Write-Host "WARNING: www.mmakf.in reports '$live', not $commit. Check the deployment before relying on it." }

  # The director is named inside Vercel's build, whose log is not shown here:
  # read it and say whether it worked. Only once the live site runs this build,
  # so the log read is this deploy's.
  if ($GsecFirstDirector) {
    Write-Host ''
    if ($live -eq $commit) { node (Join-Path $repo 'scripts\gsec-director-outcome.mjs') 'www.mmakf.in' @configArgs }
    else { Write-Host 'KIN Global Security: not known whether the director was named, because the live site does not run this build yet. Run  node scripts\gsec-director-outcome.mjs  once it does.' }
  }

  if (-not $SkipIndexNow) {
    Write-Host ''
    node (Join-Path $repo 'scripts\indexnow.mjs') 'https://www.mmakf.in'
    if ($LASTEXITCODE -ne 0) { Write-Host 'IndexNow submission did not complete. The deploy itself succeeded; run "npm run seo:indexnow" later.' }
  }
}
finally {
  Set-Location $start
}
