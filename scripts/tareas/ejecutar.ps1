# Lo que corren las tareas programadas de Windows (docs/runbooks/respaldo-programado.md).
#
#   ejecutar.ps1 -Que respaldo      pnpm backup: copia diaria, con 14 copias y revisión de espacio.
#   ejecutar.ps1 -Que verificacion  pnpm backup:verify: restaura una copia fresca en una base temporal y compara.
#
# Sin claves: la URL de la base se lee del archivo de siempre (SISREP_DB_URL_FILE, o
# C:\secretos\sisrep-db-url.txt). Cada corrida deja una línea en tareas.log y, la verificación, también el
# resultado en verificacion.log. Sale con el código de node: 0 bien, distinto de 0 falló (el Programador
# de tareas lo muestra en «Último resultado»).
param(
  [Parameter(Mandatory = $true)][ValidateSet('respaldo', 'verificacion')][string]$Que,
  [Parameter(Mandatory = $true)][string]$Repo,
  [string]$Dir = 'D:\sisrep-respaldos',
  [int]$Conservar = 14
)

$ErrorActionPreference = 'Stop'
# node escribe en UTF-8: sin esto los acentos del log salen rotos.
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$env:SISREP_BACKUP_DIR = $Dir
$env:SISREP_BACKUP_KEEP = "$Conservar"

# Si D: no está, el aviso va a una carpeta local: no se pierde por no poder escribir donde falla.
$logDir = if (Test-Path -LiteralPath (Split-Path -Qualifier $Dir)) { $Dir } else { Join-Path $env:LOCALAPPDATA 'sisrep-respaldos' }
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$tareasLog = Join-Path $logDir 'tareas.log'

function Write-Log([string]$file, [string]$line) {
  Add-Content -LiteralPath $file -Value ('{0} {1}' -f (Get-Date -Format 'yyyy-MM-ddTHH:mm:ssK'), $line) -Encoding utf8
}

$script = if ($Que -eq 'respaldo') { 'backup.mjs' } else { 'backup-verify.mjs' }
$argumentos = @((Join-Path $Repo "scripts\$script"))
if ($Que -eq 'respaldo') { $argumentos += 'crear' }

Push-Location $Repo
try {
  $salida = & (Get-Command node).Source @argumentos 2>&1 | Out-String
  $codigo = $LASTEXITCODE
} catch {
  $salida = $_.Exception.Message
  $codigo = 1
} finally {
  Pop-Location
}

$resumen = ($salida -split "`r?`n" | Where-Object { $_.Trim() } | Select-Object -Last 3) -join ' | '
$estado = if ($codigo -eq 0) { 'OK' } else { 'FALLA' }
Write-Log $tareasLog "$estado $Que (código $codigo): $resumen"
if ($Que -eq 'verificacion') {
  Write-Log (Join-Path $logDir 'verificacion.log') "$estado (código $codigo): $resumen"
}
if ($codigo -ne 0) { Write-Error "El $Que falló: $resumen" -ErrorAction Continue }
exit $codigo
