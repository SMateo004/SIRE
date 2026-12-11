# Runbook: respaldo diario programado en Windows

Cómo programar `pnpm backup` todos los días con el Programador de tareas de Windows, en la PC donde corre la base local (la demo o el piloto en esta PC). **Ya está instalado (ver abajo):** estos pasos se corren a mano, una vez, cuando el dueño lo apruebe. Contexto en [`docs/respaldos.md`](../respaldos.md).

## Instalado (2026-12-05)

Dos tareas en el Programador de Windows, carpeta `\SisRep\`, instaladas con `scripts\tareas\instalar.ps1` como el usuario de la tienda y **sin claves**: la definición solo lleva rutas, y la URL de la base se lee de `C:\secretos\sisrep-db-url.txt`.

| Tarea | Cuándo | Qué hace |
|---|---|---|
| Respaldo diario | 21:00 | `backup.mjs crear` hacia `D:\sisrep-respaldos`, con las 14 copias más nuevas. Antes mide el espacio libre de la unidad (lo que ocupa la base o la última copia, más 200 MB) y falla sin copiar, con un mensaje claro, si D: no existe o no alcanza |
| Verificacion semanal | domingos 22:00 | `backup-verify.mjs`: respalda, restaura en una base temporal y compara; el resultado queda en `verificacion.log` |

- Cada corrida deja una línea `OK` o `FALLA` en `D:\sisrep-respaldos\tareas.log`. Si D: no está, el aviso va a `%LOCALAPPDATA%\sisrep-respaldos\tareas.log`.
- **Quién las corre y cuándo:**
  - Corren como el usuario de Windows que las instaló (hoy `SMATH_VA`), **solo con su sesión abierta** y sin guardar su contraseña. Con la sesión cerrada no corren.
  - Si la PC estaba apagada o dormida a la hora, corren al volver (`StartWhenAvailable`). Si una falla, se reintenta 3 veces cada 10 minutos. Nunca corren dos copias a la vez.
- **Ruta estable.** `instalar.ps1` sin `-Repo` usa la carpeta **principal** del repositorio (la del `.git` de verdad), no el worktree desde el que se lo corre, y avisa si le pasas un worktree. Mientras la rama no esté fusionada, esa carpeta no tiene los scripts y el instalador se detiene con un mensaje claro.
- **Por eso hoy quedaron con `-Repo 'E:\wt-mvp'`** (el worktree donde está el código nuevo). Al fusionar la rama, reinstalarlas sin parámetros desde la carpeta principal: `powershell -File scripts\tareas\instalar.ps1`. Para quitarlas: `instalar.ps1 -Quitar`. Si se borra el worktree antes, las tareas fallan: lo avisa `pnpm estado` (último respaldo viejo) y el «Estado del sistema» de Inicio.
- **Indicador «Estado del sistema» (Inicio, solo ADMIN).** Para que la API lo calcule, definir `BACKUP_DIR=D:\sisrep-respaldos` (y `LOG_DIR`) en su entorno. Muestra la edad del último respaldo, el resultado de la última verificación semanal y los errores de las últimas 24 horas, con un aviso destacado si el respaldo pasa de 36 horas, si la última verificación falló o tiene más de 8 días, o si falta `BACKUP_DIR`. No devuelve rutas ni claves.
- Se corrieron una vez con `Start-ScheduledTask`: resultado 0, una copia nueva y la verificación en OK (55 tablas, 0 distintas).
- Las secciones de abajo describen cómo crear una tarea a mano; el instalador hace lo mismo con las dos.

## 1. Antes

- El repositorio ya tiene `pnpm install` y el archivo con la URL de administración existe (`C:\secretos\sisrep-db-url.txt` o `SISREP_DB_URL_FILE`).
- `pnpm backup` funciona a mano desde una consola. Si no funciona ahí, la tarea tampoco.
- La tarea corre **desde la carpeta principal del repositorio** (por ejemplo `E:\SIS REP`), nunca desde un worktree temporal: si se borra la carpeta, la tarea falla en silencio.
- Opcional, como variables **de usuario** (Configuración → Variables de entorno, o `setx`). La tarea las lee al iniciar sesión, así que conviene cerrar la sesión de Windows después de cambiarlas:
  - `SISREP_BACKUP_DIR`: carpeta de las copias. Mejor en **otro disco** que la base, o en una carpeta que se sincronice fuera de la PC.
  - `SISREP_BACKUP_KEEP`: cuántas copias conservar (14 por defecto).
  - `SISREP_BACKUP_DB`: otra base que `sisrep_demo`.

## 2. Crear la tarea

En PowerShell, **como el usuario de Windows que usa la tienda** (no como administrador):

```powershell
$repo = 'E:\SIS REP'
$accion = New-ScheduledTaskAction -Execute (Get-Command node).Source -Argument "`"$repo\scripts\backup.mjs`" crear" -WorkingDirectory $repo
$cuando = New-ScheduledTaskTrigger -Daily -At '21:00'
$ajustes = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -DontStopIfGoingOnBatteries -AllowStartIfOnBatteries
Register-ScheduledTask -TaskPath '\SisRep\' -TaskName 'Respaldo diario' -Action $accion -Trigger $cuando -Settings $ajustes -Description 'pnpm backup: copia de la base local (docs/respaldos.md)'
```

- Llama a `node` directo, sin `pnpm`: el Programador no siempre tiene en el PATH lo que instala `pnpm`.
- `-StartWhenAvailable`: si la PC estaba apagada a las 21:00, la copia se hace al encenderla.
- Así registrada, corre **solo con la sesión de ese usuario abierta** y no pide guardar su contraseña. Para que corra con la sesión cerrada, en el Programador de tareas: Propiedades → «Ejecutar tanto si el usuario inició sesión como si no». Windows pide la contraseña del usuario de Windows y la guarda él; no se escribe en ningún archivo.

## 3. Probarla una vez

```powershell
Start-ScheduledTask -TaskPath '\SisRep\' -TaskName 'Respaldo diario'
```

```powershell
Get-ScheduledTaskInfo -TaskPath '\SisRep\' -TaskName 'Respaldo diario'
```

- `LastTaskResult` debe ser `0`. Con `1`, el error está en la consola de `pnpm backup` corrido a mano.
- En la carpeta de copias, `respaldos.log` tiene una línea `OK` por copia y el `.dump` nuevo.

## 4. Revisarla

- **Cada semana:** la última línea de `respaldos.log` es de ayer u hoy; si no, la tarea dejó de correr.
- **Cada mes:** `pnpm backup:verify` (restaura en una base temporal y compara; ver `docs/respaldos.md`).

## 5. Quitarla

```powershell
Unregister-ScheduledTask -TaskPath '\SisRep\' -TaskName 'Respaldo diario' -Confirm:$false
```

Las copias ya hechas no se borran.
