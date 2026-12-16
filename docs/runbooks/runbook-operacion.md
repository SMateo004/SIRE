# Runbook de operación

Tareas del día a día de quien mantiene el sistema en la PC de la tienda: arrancar, respaldar y restaurar, reinstalar las tareas programadas, cerrar la caja, anular una venta y resetear el 2FA. Los comandos son los del repositorio; no llevan claves. Detalle de cada tema en [`docs/arranque.md`](../arranque.md), [`docs/demo-dueno.md`](../demo-dueno.md), [`docs/respaldos.md`](../respaldos.md), [`respaldo-programado.md`](respaldo-programado.md), [`admin-bloqueado.md`](admin-bloqueado.md) y [`codigo-activacion-2fa.md`](codigo-activacion-2fa.md). Revisado el 2026-12-07; los comandos se copiaron de esos documentos y de `package.json`, no se volvieron a ejecutar para escribir este runbook.

## 1. Arranque

### Sin Docker (PostgreSQL instalado en la PC)

Requisitos: Node 24, pnpm (`corepack enable`), PostgreSQL local, y un archivo con la URL de administración de la base fuera del repo: `C:\secretos\sisrep-db-url.txt` (o el que indique `SISREP_DB_URL_FILE`). `scripts/demo.mjs` solo acepta un servidor local.

```powershell
pnpm install
pnpm build
pnpm demo:up
```

- Crea la base `sisrep_demo`, la migra, carga el seed de demostración, fija las llaves del 2FA y de las sesiones (quedan en `%LOCALAPPDATA%\sisrep-demo`) y arranca la API, que también sirve la web en `http://localhost:8080` (`DEMO_PORT` cambia el puerto). Tarda unos 10 segundos.
- Muestra una **contraseña temporal una sola vez**: anótala. Los usuarios son `admin` y `vendedor`. El admin cambia la contraseña y activa su 2FA al entrar.
- Si la API se reinicia, las llaves fijas permiten que el admin siga entrando con su 2FA.

```powershell
pnpm demo:down
```

**Cuidado: `demo:down` detiene la API y borra la base y las llaves.** No lo uses en una base con datos que necesites. Haz antes un respaldo (§2).

Ensayo automático del recorrido de la demo (levanta una demo nueva y la baja al terminar; después hay que volver a correr `pnpm demo:up`):

```powershell
pnpm demo:ensayo
```

Para una segunda demo al lado de otra: `DEMO_DATABASE` (debe empezar con `sisrep_demo`), `DEMO_PORT` y `SISREP_DEMO_DIR` distintos.

### Con Docker

Pasos completos en el `README.md` («Arranque rápido con Docker»). Resumen:

```powershell
docker compose build
docker compose up -d
docker compose ps
```

Antes del primer arranque hay que fijar las llaves en `.env` (`gen-mfa-keys` y `gen-jwt-key`, README paso 2). En PowerShell, `>>` escribe UTF-16 y Compose no lo lee: usa `| Out-File -Append -Encoding ascii .env`. `docker compose down` conserva los datos; `docker compose down -v` **borra la base**.

### Cómo saber que está sano

```powershell
pnpm estado
```

Muestra la edad del último respaldo, el tamaño de la base, las migraciones aplicadas, los errores recientes de la API y el espacio en disco. Solo lee, y sale con código 1 si algo está mal. El administrador ve lo mismo resumido en Inicio, «Estado del sistema» (requiere `BACKUP_DIR` y `LOG_DIR` en el entorno de la API). Más en [`docs/monitoreo.md`](../monitoreo.md).

## 2. Respaldo y restauración

Estos comandos solo se conectan a un PostgreSQL de esta PC y se niegan con `NODE_ENV=production`. **Las copias tienen datos de clientes y ventas:** no se comparten ni van al repositorio.

Respaldar ahora (guarda las últimas 14 copias en `SISREP_BACKUP_DIR`, por defecto `%LOCALAPPDATA%\sisrep-respaldos`; las tareas programadas usan `D:\sisrep-respaldos`):

```powershell
pnpm backup
```

Restaurar la copia más nueva, o una concreta, en una **base nueva** `sisrep_restore_…` (nunca toca la base en uso):

```powershell
pnpm backup:restore
```

```powershell
pnpm backup:restore 'D:\sisrep-respaldos\sisrep_demo-20261201-210000.dump'
```

Después: revisa la base restaurada (ventas del último día, `select count(*) from stock_balance`). Para usarla, apunta `DATABASE_URL` de la API a esa base y reinícala; la base vieja no se borra hasta que la nueva funcione unos días. Para borrar una base restaurada:

```powershell
pnpm backup:restore --borrar sisrep_restore_<fecha>_<sufijo>
```

Probar que las copias sirven (respalda, restaura en una base temporal, compara cada tabla, triggers e índices y la borra; código 1 si algo difiere). Una vez por mes y después de cambiar de versión de PostgreSQL:

```powershell
pnpm backup:verify
```

Render (si se despliega allá): estos comandos no se conectan a Render; ver `docs/respaldos.md` («Qué cambia en Render») y `docs/despliegue.md`.

## 3. Reinstalar las tareas programadas en un repositorio estable

Hay dos tareas en el Programador de tareas de Windows, carpeta `\SisRep\`: **Respaldo diario** (21:00, `backup.mjs crear` a `D:\sisrep-respaldos`, 14 copias) y **Verificacion semanal** (domingos 22:00, `backup-verify.mjs`). Las instala `scripts\tareas\instalar.ps1`, como el usuario de Windows de la tienda, sin claves ni contraseñas: solo guardan rutas. Corren solo con la sesión de ese usuario abierta; si la PC estaba apagada a la hora, corren al volver.

**Por qué no deben apuntar a un worktree temporal.** Cada tarea guarda la ruta absoluta del repositorio (`-Repo`) y ejecuta `scripts\tareas\ejecutar.ps1` desde ahí. Un worktree de git es una carpeta de trabajo auxiliar que se crea y se borra según la rama. Si se borra, la tarea falla en silencio y deja de haber copias. La ruta estable es la **carpeta principal** del repositorio (la que contiene el `.git` de verdad; hoy `E:\SIS REP`).

Estado actual según [`respaldo-programado.md`](respaldo-programado.md): las tareas se instalaron el 2026-12-05 con `-Repo 'E:\wt-mvp'`, que es un worktree (rama `mvp/completo`), porque la carpeta principal todavía no tiene `scripts\tareas`. Cuando la rama se fusione, hay que reinstalarlas.

1. Verifica a qué ruta apuntan hoy las tareas:

   ```powershell
   Get-ScheduledTask -TaskPath '\SisRep\' | ForEach-Object { $_.TaskName; $_.Actions.Arguments }
   ```

2. Confirma que la carpeta principal ya tiene los scripts (si no, la rama no se fusionó y el instalador se detiene con un mensaje):

   ```powershell
   Test-Path 'E:\SIS REP\scripts\tareas\instalar.ps1'
   ```

3. Reinstala desde la carpeta principal, **como el usuario de la tienda, sin administrador**. Sin `-Repo`, el instalador usa la carpeta principal del repositorio y avisa si le pasas un worktree:

   ```powershell
   Set-Location 'E:\SIS REP'
   powershell -File scripts\tareas\instalar.ps1
   ```

   Equivalente explícito, con las opciones y sus valores por defecto:

   ```powershell
   powershell -File scripts\tareas\instalar.ps1 -Repo 'E:\SIS REP' -Dir 'D:\sisrep-respaldos' -Conservar 14
   ```

4. Prueba una corrida y mira el resultado (`LastTaskResult` debe ser `0`):

   ```powershell
   Start-ScheduledTask -TaskPath '\SisRep\' -TaskName 'Respaldo diario'
   Get-ScheduledTaskInfo -TaskPath '\SisRep\' -TaskName 'Respaldo diario'
   ```

   Cada corrida deja una línea `OK` o `FALLA` en `D:\sisrep-respaldos\tareas.log` (o en `%LOCALAPPDATA%\sisrep-respaldos\tareas.log` si D: no está).

5. Para quitarlas (las copias ya hechas no se borran):

   ```powershell
   powershell -File scripts\tareas\instalar.ps1 -Quitar
   ```

Revisión: cada semana, la última línea de `tareas.log` debe ser de ayer u hoy; `pnpm estado` avisa si el último respaldo es viejo.

## 4. Cierre de caja

En la web, menú **Caja del día** (permiso `reporte.ver`; cerrar pide `caja.cerrar`):

1. Elige la **Fecha** y la **Sucursal del reporte**, y pulsa **Ver reporte**.
2. Compara «Efectivo esperado en caja» con el efectivo contado y escribe el **Efectivo contado (Bs)**. Con diferencia, el motivo es obligatorio.
3. Pulsa **Cerrar caja** y confirma con **Sí, cerrar caja**.
4. El cierre no se edita. Si hay un error, **Corregir cierre** registra otro cierre con motivo.

Si la regla «Hasta cuándo se puede anular una venta» está en «solo si la caja de ese día todavía no se cerró», después del cierre ya no se anulan las ventas de ese día: se registran devoluciones. Detalle en el manual del administrador, §5.

## 5. Anular una venta

En la web, menú **Anular o devolver** (requiere `venta.crear` más `venta.anular` o `venta.devolver` en la sucursal de la venta):

1. Escribe el **N.º de venta** y pulsa **Buscar venta**.
2. En **Anular la venta**, escribe el **Motivo de la anulación** (3 letras o más) y pulsa **Anular venta**.
3. Confirma con **Sí, anular**. Se ve «Venta N.º … anulada.»

Efectos: la venta queda anulada con su motivo (nunca se borra), y todo lo vendido vuelve al stock con un movimiento inverso. No se anula dos veces, ni una venta que ya tiene devoluciones (en ese caso se devuelve el resto). La ventana de tiempo la fija la regla de Configuración «Hasta cuándo se puede anular una venta»: por defecto, una venta de cualquier fecha; las otras opciones son solo el día de hoy o solo con la caja de ese día abierta. Si la venta quedó fuera de la ventana, el mensaje pide registrar una devolución.

## 6. Reset del 2FA de un administrador

**Antes de resetear nada, verifica a la persona por otro canal** (`admin-bloqueado.md` §2): un pedido de reset puede ser el ataque mismo. Si al administrador le queda aunque sea un código de recuperación, que entre con él: el reset es para quien perdió el teléfono **y** los códigos. La contraseña temporal se entrega en persona o por un canal cifrado, nunca por chat en claro.

El reset del 2FA exige también un reset de contraseña: un administrador sin 2FA solo puede enrolar desde la sesión que cambió su contraseña temporal (ADR-031).

### Camino A: con un segundo administrador, desde la web

1. Entra como el otro administrador (contraseña y código de 6 dígitos).
2. Menú **Usuarios** → **Administrar** a la persona bloqueada.
3. **Resetear contraseña**: confirma con tu propia contraseña. Se muestra la **contraseña temporal una sola vez**; entrégala por un canal correcto y pulsa «Ya la anoté».
4. **Resetear verificación en dos pasos** → **Sí, quitar**.
5. La persona entra con la temporal, cambia la contraseña y, **en esa misma sesión**, activa de nuevo el 2FA (escanea el QR, escribe el código, pulsa **Activar**) y guarda los 10 códigos de recuperación.
6. Revisa en **Auditoría** los eventos de esa cuenta.

Un empleado con `usuario.gestionar` no puede resetear a un administrador [VERIFICAR en pantalla: la regla está descrita en `admin-bloqueado.md` §3; este runbook no la comprobó en la interfaz].

### Camino B: con acceso al servidor (no hay otro administrador)

Se corre desde la raíz del repositorio, en el servidor, con el `.env` del entorno. Cada comando imprime `Destino: host X, base Y.`: léelo antes de seguir. Primero la contraseña, después el 2FA, y recién entonces el administrador entra (cada reset cierra todas las sesiones de la cuenta):

```powershell
pnpm reset-password -- --username <usuario>
```

```powershell
pnpm reset-mfa -- --username <usuario>
```

La contraseña temporal se imprime una sola vez y vence a las 72 horas. Con varias organizaciones, agrega `--org <slug>` a cada comando. Dentro de Docker, el host `db` cuenta como no local y hace falta `--confirm-host`:

```powershell
docker compose exec api node dist/cli/reset-password.js --username <usuario> --confirm-host
docker compose exec api node dist/cli/reset-mfa.js --username <usuario> --confirm-host
```

Luego el administrador sigue el paso 5 del camino A. Si la sesión se cierra o vence antes de enrolar, se repite solo `reset-password`.

Si la causa fue solo una espera por intentos fallidos y el administrador los causó él mismo, basta `pnpm unlock-user -- --username <usuario>` (no cambia contraseña ni 2FA). Si no reconoce los fallos, corresponde el reset completo.

### Qué no hacer

- Resetear sin verificar por otro canal, aunque el pedido venga «del dueño».
- Editar a mano `app_user`, `user_mfa` ni ninguna otra tabla: se pierde la auditoría. Para todo esto hay un comando o una pantalla.
- Contar con el «código de activación» de `codigo-activacion-2fa.md`: ese documento marca como **NO IMPLEMENTADO** todo salvo su sección 1, que es el procedimiento de arriba.
