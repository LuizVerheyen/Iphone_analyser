# Installs iPhone Deals on Windows: starts the server hidden at every login and puts an icon on the desktop.
#   Install:    powershell -ExecutionPolicy Bypass -File install.ps1
#   Uninstall:  powershell -ExecutionPolicy Bypass -File install.ps1 -Uninstall
param([switch]$Uninstall)
$ErrorActionPreference = 'Stop'
$task = 'iPhone deals server'
$dir = $PSScriptRoot
$shortcut = Join-Path ([Environment]::GetFolderPath('Desktop')) 'iPhone Deals.lnk'

if ($Uninstall) {
  Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
  # Stop only our own loop and the server it started, recognised by the launch command
  # (also when the loop already died); other node servers on this PC are left alone.
  $all = Get-CimInstance Win32_Process
  $loops = $all | Where-Object { $_.Name -eq 'wscript.exe' -and $_.CommandLine -like '*start-server.vbs*' }
  $cmds = $all | Where-Object { $_.Name -eq 'cmd.exe' -and $_.CommandLine -like '*server.js >> server.log*' }
  $nodes = $all | Where-Object { $_.ParentProcessId -in $cmds.ProcessId }
  $bases = $all | Where-Object { $_.Name -eq 'pocketbase.exe' -and $_.ParentProcessId -in $nodes.ProcessId }
  @($loops) + @($cmds) + @($nodes) + @($bases) | Where-Object { $_ } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Remove-Item $shortcut -ErrorAction SilentlyContinue
  Write-Host 'Verwijderd: taak en snelkoppeling. Je data (data.json, .env) blijft staan.'
  return
}

# Checks first, so a half-install never happens.
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { throw 'Node.js niet gevonden. Installeer Node 22 of nieuwer: https://nodejs.org' }
$ver = [version](node -p "process.versions.node")
if ($ver -lt [version]'22.0.0') { throw "Node $ver is te oud, 22 of nieuwer nodig." }
if (-not (Test-Path "$dir\.env")) {
  Copy-Item "$dir\.env.example" "$dir\.env"
  Write-Host 'Ik maakte .env aan uit .env.example. Vul je Telegram-token en adressen in en start daarna opnieuw.'
}

# Database password: generated once, only stored in .env (UTF-8 read/write, so names in HOMES survive).
$envText = [IO.File]::ReadAllText("$dir\.env")
if ($envText -notmatch '(?m)^MSSQL_SA_PASSWORD=\S') {
  $bytes = New-Object byte[] 24
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $pw = 'Aa1-' + ([Convert]::ToBase64String($bytes) -replace '[+/=]', 'x') # prefix meets SQL Server's complexity rule
  $envText = ($envText -replace '(?m)^MSSQL_SA_PASSWORD=.*\r?\n?', '').TrimEnd() + "`r`nMSSQL_SA_PASSWORD=$pw`r`n"
  [IO.File]::WriteAllText("$dir\.env", $envText, (New-Object Text.UTF8Encoding $false))
  Write-Host 'Databasewachtwoord aangemaakt in .env.'
}

# Dependencies and the SQL Server container (Docker Desktop must be running).
Push-Location $dir
try {
  npm ci --omit=dev --no-audit --no-fund
  if ($LASTEXITCODE) { throw 'npm ci mislukte.' }
  docker compose up -d --wait
  if ($LASTEXITCODE) { throw 'De database start niet. Start Docker Desktop en probeer opnieuw.' }
} finally { Pop-Location }

# Server: hidden, at every login, restarted by start-server.vbs when it stops.
$action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "`"$dir\start-server.vbs`"" -WorkingDirectory $dir
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $task -Action $action -Trigger $trigger -Settings $settings -Force `
  -Description 'Houdt de iPhone deals server draaiend en stuurt de dagelijkse Telegram' | Out-Null
Start-ScheduledTask -TaskName $task

# Desktop icon: the dashboard in its own Edge app window.
$edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") |
  Where-Object { Test-Path $_ } | Select-Object -First 1
$port = (Select-String -Path "$dir\.env" -Pattern '^PORT=(\d+)' -ErrorAction SilentlyContinue).Matches.Groups[1].Value
if (-not $port) { $port = 3000 }
$lnk = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcut)
if ($edge) { $lnk.TargetPath = $edge; $lnk.Arguments = "--app=http://localhost:$port --window-size=1400,900" }
else { $lnk.TargetPath = "http://localhost:$port" }
$lnk.IconLocation = "$dir\app.ico,0"
$lnk.Description = 'iPhone deals van 2dehands'
$lnk.Save()

Write-Host "Klaar. Server draait op http://localhost:$port en start mee met Windows. Icoon staat op je bureaublad."
