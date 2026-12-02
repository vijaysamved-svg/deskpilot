# DeskPilot one-step setup (run it yourself; no administrator rights needed):
#   1. installs uv if missing, 2. installs/updates DeskPilot,
#   3. connects DeskPilot to the AI apps found on this PC and installs the DeskPilot skill.
# Every settings file it changes is backed up first (<file>.deskpilot.bak).
#   setup.ps1             install + connect
#   setup.ps1 -DryRun     only show what would happen
#   setup.ps1 -Uninstall  disconnect from all AI apps and remove the skill
#   setup.ps1 -NoEngines  skip installing helper programs (FFmpeg, Ghostscript, Pandoc, 7-Zip, ripgrep)
param([switch]$DryRun, [switch]$Uninstall, [string]$Only, [switch]$NoEngines)
$ErrorActionPreference = 'Stop'
$exe = "$env:LOCALAPPDATA\Programs\DeskPilot\.venv\Scripts\deskpilot.exe"
$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')

if (-not $Uninstall) {
    Write-Host "1. DeskPilot program" -ForegroundColor Cyan
    if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
        if ($DryRun) { Write-Host "  would install uv with winget" -ForegroundColor Yellow }
        else {
            winget install --id astral-sh.uv -e --source winget --silent --accept-package-agreements --accept-source-agreements | Out-Null
            $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')
        }
    }
    if ($DryRun) { Write-Host "  would install/update DeskPilot in $env:LOCALAPPDATA\Programs\DeskPilot" -ForegroundColor Yellow }
    else { & powershell -NoProfile -ExecutionPolicy Bypass -File "$PSScriptRoot\install.ps1" | Out-Null; Write-Host "  DeskPilot installed: $exe" -ForegroundColor Green }
}
if (-not (Test-Path $exe)) { Write-Host "DeskPilot is not installed; run setup.ps1 without -Uninstall first." -ForegroundColor Red; exit 1 }

Write-Host "2. Helper programs, AI apps + skill" -ForegroundColor Cyan
$a = @('--setup'); if ($DryRun) { $a += '--dry-run' }; if ($Uninstall) { $a += '--uninstall' }; if ($Only) { $a += @('--only', $Only) }
if (-not $NoEngines) { $a += '--engines' }
& $exe @a
