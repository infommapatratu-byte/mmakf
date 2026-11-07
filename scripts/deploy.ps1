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

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$start = Get-Location

try {
  Set-Location $repo

  $commit = (git rev-parse --short HEAD 2>$null)
  if ($LASTEXITCODE -ne 0 -or -not $commit) { throw "Not a git repository: $repo" }
  $commit = $commit.Trim()
  $subject = (git log -1 --format=%s).Trim()

  if (-not (Test-Path (Join-Path $repo '.vercel\project.json'))) {
    throw 'This folder is not linked to the Vercel project (.vercel\project.json is missing).'
  }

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
  npx vercel deploy --prod --yes --scope edurankai
  if ($LASTEXITCODE -ne 0) { throw 'vercel deploy failed.' }

  Write-Host ''
  Write-Host "Deployed commit $commit. Check https://www.mmakf.in/api/health"
}
finally {
  Set-Location $start
}
