# DeskPilot installer: copies DeskPilot to your user programs folder, sets up its Python
# environment, and adds Pause / Resume shortcuts. No administrator rights needed.
param([string]$Dest = "$env:LOCALAPPDATA\Programs\DeskPilot")
$ErrorActionPreference = 'Stop'
$src = $PSScriptRoot

$uv = (Get-Command uv -ErrorAction SilentlyContinue).Source
if (-not $uv) { throw "uv is not installed. Install it with: winget install astral-sh.uv" }

Write-Host "Installing DeskPilot to $Dest"
New-Item -ItemType Directory -Force $Dest | Out-Null
Copy-Item "$src\pyproject.toml", "$src\README.md" $Dest -Force
if (Test-Path "$Dest\deskpilot") { Remove-Item "$Dest\deskpilot" -Recurse -Force }
Copy-Item "$src\deskpilot" "$Dest\deskpilot" -Recurse -Force
Get-ChildItem "$Dest\deskpilot" -Recurse -Directory -Filter __pycache__ | Remove-Item -Recurse -Force

# One download/build at a time: works on low-memory PCs (4 GB RAM)
$env:UV_CONCURRENT_DOWNLOADS = '1'; $env:UV_CONCURRENT_BUILDS = '1'; $env:UV_CONCURRENT_INSTALLS = '1'
Push-Location $Dest
try { & $uv sync --python 3.12 --quiet; if ($LASTEXITCODE) { throw "uv sync failed" } } finally { Pop-Location }

$exe = "$Dest\.venv\Scripts\deskpilot.exe"
if (-not (Test-Path $exe)) { throw "Install failed: $exe not found" }

# Pause / Resume shortcuts (Start menu + Pause on the desktop)
# Profile root, not AppData: packaged apps get a private AppData copy, which would split the switch.
$data = "$env:USERPROFILE\.deskpilot"
New-Item -ItemType Directory -Force $data | Out-Null
$menu = "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\DeskPilot"
New-Item -ItemType Directory -Force $menu | Out-Null
$ws = New-Object -ComObject WScript.Shell
function Make-Link($path, $psCommand, $desc, $icon) {
    $l = $ws.CreateShortcut($path)
    $l.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
    $l.Arguments = "-NoProfile -WindowStyle Hidden -Command `"$psCommand`""
    $l.Description = $desc
    $l.IconLocation = "$env:SystemRoot\System32\shell32.dll,$icon"
    $l.Save()
}
# Each shortcut checks the result and says what is really true now (never fails silently).
$box    = "Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show(`$m,'DeskPilot') | Out-Null"
$pause  = "try { New-Item -ItemType File -Force '$data\PAUSED' -EA Stop | Out-Null } catch { `$e = `$_.Exception.Message }; " +
          "if (Test-Path '$data\PAUSED') { `$m = 'DeskPilot is PAUSED. AI cannot control this PC until you click Resume DeskPilot.' } else { `$m = 'Could not pause: ' + `$e }; $box"
$resume = "try { Remove-Item -Force '$data\PAUSED' -EA Stop } catch [System.Management.Automation.ItemNotFoundException] { } catch { `$e = `$_.Exception.Message }; " +
          "if (Test-Path '$data\PAUSED') { `$m = 'Could not resume, still paused: ' + `$e } else { `$m = 'DeskPilot is ACTIVE. AI can use it again.' }; $box"
$log    = "notepad.exe '$data\audit.log'"
Make-Link "$menu\Pause DeskPilot.lnk"  $pause  "Stop AI from controlling this PC" 109
Make-Link "$menu\Resume DeskPilot.lnk" $resume "Let AI control this PC again" 137
Make-Link "$menu\DeskPilot activity log.lnk" $log "See everything AI did through DeskPilot" 70
Make-Link "$([Environment]::GetFolderPath('Desktop'))\Pause DeskPilot.lnk" $pause "Stop AI from controlling this PC" 109
Make-Link "$([Environment]::GetFolderPath('Desktop'))\Resume DeskPilot.lnk" $resume "Let AI control this PC again" 137
if (-not (Test-Path "$data\audit.log")) { New-Item -ItemType File "$data\audit.log" | Out-Null }

$json = $exe.Replace('\', '\\')
Write-Host ""
Write-Host "DeskPilot installed." -ForegroundColor Green
Write-Host "Command for any AI app that supports MCP:  $exe"
Write-Host ""
Write-Host "Config snippet (Claude Desktop, Cursor, Windsurf, LM Studio, ...):"
Write-Host "{ `"mcpServers`": { `"deskpilot`": { `"command`": `"$json`" } } }"
Write-Host ""
Write-Host "Claude Code:  claude mcp add --scope user deskpilot -- `"$exe`""
Write-Host "Apps that need a URL:  `"$exe`" --http   (serves http://127.0.0.1:8765/mcp)"
