# Instala (o reemplaza) las dos tareas programadas de Windows de SisRep, como el usuario actual:
#
#   \SisRep\Respaldo diario         todos los días a las 21:00: pnpm backup hacia D:\sisrep-respaldos, 14 copias.
#   \SisRep\Verificacion semanal    los domingos a las 22:00: pnpm backup:verify, con el resultado en verificacion.log.
#
#   powershell -File scripts\tareas\instalar.ps1 -Repo 'E:\SIS REP'
#   powershell -File scripts\tareas\instalar.ps1 -Quitar
#
# La definición de las tareas no lleva claves ni URL de base: solo rutas. -Repo debe ser la carpeta
# principal del repositorio (no un worktree que se vaya a borrar): si la carpeta desaparece, la tarea falla.
param(
  [string]$Repo = '',
  [string]$Dir = 'D:\sisrep-respaldos',
  [int]$Conservar = 14,
  [string]$HoraRespaldo = '21:00',
  [string]$HoraVerificacion = '22:00',
  [switch]$Quitar
)

$ErrorActionPreference = 'Stop'

# Ruta estable: sin -Repo se usa la carpeta PRINCIPAL del repositorio (la del .git de verdad), nunca el
# worktree desde el que se corre este archivo. Una tarea que apunta a un worktree falla el día que se borra.
if (-not $Repo) {
  $comun = (& git -C $PSScriptRoot rev-parse --path-format=absolute --git-common-dir 2>$null)
  $Repo = if ($LASTEXITCODE -eq 0 -and $comun) { Split-Path -Parent ($comun.Replace('/', [string][char]92)) } else { (Resolve-Path (Join-Path $PSScriptRoot (Join-Path '..' '..'))).Path }
}
if (Test-Path -LiteralPath (Join-Path $Repo '.git') -PathType Leaf) {
  Write-Warning "$Repo es un worktree: si se borra, las tareas fallan. Usa la carpeta principal del repositorio."
}

$ruta = '\SisRep\'
$nombres = @('Respaldo diario', 'Verificacion semanal')

if ($Quitar) {
  foreach ($n in $nombres) {
    Unregister-ScheduledTask -TaskPath $ruta -TaskName $n -Confirm:$false -ErrorAction SilentlyContinue
  }
  Write-Output 'Tareas quitadas. Las copias ya hechas no se borran.'
  exit 0
}

$ejecutar = Join-Path $Repo 'scripts\tareas\ejecutar.ps1'
if (-not (Test-Path -LiteralPath $ejecutar)) { throw "No existe $ejecutar. Revisa -Repo." }

function New-Accion([string]$que) {
  $linea = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$ejecutar`" -Que $que -Repo `"$Repo`" -Dir `"$Dir`" -Conservar $Conservar"
  New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $linea -WorkingDirectory $Repo
}
$ajustes = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 60) -MultipleInstances IgnoreNew -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 10)

Register-ScheduledTask -TaskPath $ruta -TaskName $nombres[0] -Force -Settings $ajustes `
  -Action (New-Accion 'respaldo') -Trigger (New-ScheduledTaskTrigger -Daily -At $HoraRespaldo) `
  -Description 'Copia diaria de la base (scripts/tareas, docs/runbooks/respaldo-programado.md). Sin claves.' | Out-Null
Register-ScheduledTask -TaskPath $ruta -TaskName $nombres[1] -Force -Settings $ajustes `
  -Action (New-Accion 'verificacion') -Trigger (New-ScheduledTaskTrigger -Weekly -DaysOfWeek Sunday -At $HoraVerificacion) `
  -Description 'Prueba semanal de restauración (pnpm backup:verify); el resultado queda en verificacion.log. Sin claves.' | Out-Null

$usuario = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
Write-Output "Tareas instaladas en $ruta (repositorio: $Repo, copias en $Dir, $Conservar copias)."
Write-Output "Corren como $usuario, con su sesión de Windows abierta, y sin guardar su contraseña. Si la PC estaba apagada a la hora, corren al volver."
