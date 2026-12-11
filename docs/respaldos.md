# Respaldos de la base

Cómo respaldar, restaurar y probar la base **local** (la demo o el piloto en esta PC) sin Docker, y qué cambia en Render. Para Render, el detalle está en [`docs/despliegue.md`](despliegue.md) § «Copias de la base».

## Qué hay

| Comando | Qué hace |
|---|---|
| `pnpm backup` | `pg_dump` en formato *custom* de `sisrep_demo` a la carpeta de copias, con fecha y hora en el nombre (`sisrep_demo-20261202-210000.dump`). Conserva las últimas 14 y borra las más viejas. |
| `pnpm backup:restore` | Restaura la copia más nueva (o la que se le pase) en una **base nueva** `sisrep_restore_…`. Nunca toca una base existente. |
| `pnpm backup:restore --borrar sisrep_restore_…` | Borra esa base. Solo acepta nombres con ese prefijo. |
| `pnpm backup:verify` | Prueba completa: respalda, restaura en una base temporal, compara y la borra. |

Se configuran con variables de entorno, todas opcionales:

- `SISREP_BACKUP_DIR`: carpeta de las copias. Por defecto `%LOCALAPPDATA%\sisrep-respaldos`. Mejor en otro disco que la base.
- `SISREP_BACKUP_KEEP`: cuántas copias conservar (14).
- `SISREP_BACKUP_DB`: base a respaldar (`sisrep_demo`).
- `PG_BIN`: carpeta de `pg_dump`. Si no está, se usa la de `C:\Program Files\PostgreSQL\<versión del servidor>\bin`, y si no existe, el PATH.
- `SISREP_DB_URL_FILE`: archivo con la URL de administración, el mismo de la demo (`C:\secretos\sisrep-db-url.txt`).

**Seguridad.** Solo se conecta a un PostgreSQL de esta PC (`localhost`, `127.0.0.1`, `::1`) y se niega con `NODE_ENV=production`. La contraseña llega a `pg_dump` por `PGPASSWORD`, no por la línea de comandos, y no se imprime. **Las copias tienen datos de clientes y ventas**: la carpeta no se comparte y no va al repositorio.

## Respaldar

```powershell
pnpm backup
```

- Escribe primero `….dump.partial` y lo renombra solo cuando `pg_restore --list` puede leerlo. Una copia cortada no queda con nombre de buena ni cuenta para las 14.
- Cada copia deja una línea en `respaldos.log`, en la misma carpeta.
- Programada todos los días y probada cada semana: [`docs/runbooks/respaldo-programado.md`](runbooks/respaldo-programado.md). Antes de copiar mide el espacio libre y falla con un mensaje si la unidad no existe o no alcanza.

## Restaurar

```powershell
pnpm backup:restore
```

```powershell
pnpm backup:restore 'D:\respaldos\sisrep_demo-20261201-210000.dump'
```

1. Restaura en una base nueva (`sisrep_restore_<fecha>_<sufijo>`), con los mismos dueños y permisos (`app_owner`, `app_rw`).
2. Revisarla: ventas del último día, `select count(*) from stock_balance`.
3. Para usarla, apuntar `DATABASE_URL` de la API a esa base y reiniciarla. La base vieja no se borra hasta que la nueva funcione unos días.

**Nunca** se restaura sobre la base en uso.

## Probar que la copia sirve

```powershell
pnpm backup:verify
```

1. Respalda `sisrep_demo` en una carpeta temporal. Los conteos del origen salen de la misma instantánea que copia `pg_dump`, así que la comparación es exacta aunque alguien use la demo.
2. Restaura en una base `sisrep_restore_…`.
3. Compara el conteo de **cada tabla**, incluidas las migraciones aplicadas, y la cantidad de triggers, funciones e índices. Sin los triggers, el kardex restaurado dejaría de ser inmutable.
4. Comprueba que el saldo sea la suma del kardex, en el origen y en la restaurada.
5. Borra la base y la carpeta temporal, salga bien o mal.

Sale con código 1 si algo difiere, y lo anota en `respaldos.log`. Correrla una vez por mes, y después de cada cambio de versión de PostgreSQL.

## Qué cambia en Render

- **Estos comandos no se conectan a Render**: rechazan un host que no sea local. Allá las copias son las de Render (PITR y exportaciones diarias en bases pagas) más una copia propia semanal con `pg_dump` y la URL externa. Ver `despliegue.md`.
- **La prueba de restauración sí sirve** para una copia de Render bajada a esta PC, con dos diferencias **[VERIFICAR, no probado]**:
  - Render usa PostgreSQL 17 y esta PC 16: hace falta un `pg_restore` 17 o más nuevo (`PG_BIN`), y quizá un servidor local 17.
  - Los dueños de la copia son el usuario de Render, que aquí no existe. Se restaura con `pg_restore --no-owner --role=app_owner`, como dice `despliegue.md`, y no con `pnpm backup:restore`.
- **La programación diaria no se usa en Render**: allá la hace Render. Lo que sí hay que programar es la copia semanal propia, fuera de la cuenta de Render.
