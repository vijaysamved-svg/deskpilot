# Move most of Windows' virtual memory (page file) to D: and let it grow; keep a small one on C: for crash dumps.
# Approved by the user on 4 Dec 2026. Takes effect after a restart. Writes what it did to set-pagefile.log.
$log = Join-Path $PSScriptRoot 'set-pagefile.log'
try {
    $cs = Get-CimInstance Win32_ComputerSystem
    Set-CimInstance -InputObject $cs -Property @{ AutomaticManagedPagefile = $false }
    $want = @{ 'C:\pagefile.sys' = @(2048, 4096); 'D:\pagefile.sys' = @(4096, 16384) }
    foreach ($name in $want.Keys) {
        $s = Get-CimInstance Win32_PageFileSetting | Where-Object { $_.Name -ieq $name }
        if (-not $s) { $s = New-CimInstance -ClassName Win32_PageFileSetting -Property @{ Name = $name } }
        Set-CimInstance -InputObject $s -Property @{ InitialSize = [uint32]$want[$name][0]; MaximumSize = [uint32]$want[$name][1] }
    }
    $out = "OK " + (Get-Date) + "`n" + ((Get-CimInstance Win32_PageFileSetting | ForEach-Object { "{0}: {1}-{2} MB" -f $_.Name, $_.InitialSize, $_.MaximumSize }) -join "`n") + "`nautomatic: " + (Get-CimInstance Win32_ComputerSystem).AutomaticManagedPagefile
} catch { $out = "FAILED " + (Get-Date) + ": " + $_ }
Set-Content -Path $log -Value $out
