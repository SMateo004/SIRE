# Monitoreo básico

Cómo saber si el sistema está sano sin servicios externos: logs con rotación, chequeos de salud, errores con conteo y un comando que lo resume. Pensado para una tienda con una PC o un servicio en Render, no para un equipo de guardia.

## Qué hay

| Qué | Dónde | Para qué |
|---|---|---|
| Logs estructurados (JSON, una línea por evento) | consola de la API, y con `LOG_DIR` también `api-AAAA-MM-DD.log` | Ver qué pasó y cuándo, ligado al `requestId` de cada petición |
| Rotación | `LOG_DIR` | Un archivo por día; se parte a los 10 MB (`.1.log`, `.2.log`…); se borran los de más de 14 días |
| `GET /health/live` | la API, sin token | El proceso responde. Es el «/health» de siempre |
| `GET /health/ready` | la API, sin token | La API responde **y** la base contesta (200 `ok` o 503 `unavailable`). Es el que usa Render como *healthcheck* |
| Errores con conteo | la API | Cada error 500 queda en el log como «Error interno» con `errorCount` (cuántos van desde que arrancó) y el `requestId` |
| `pnpm estado` | una PC con el repositorio | Resume todo en una pantalla y sale con código 1 si algo está mal |

## Logs

- **Sin `LOG_DIR`** (Render, Compose): solo consola; Render guarda y muestra esos logs en su panel.
- **Con `LOG_DIR`** (la PC de la tienda): lo mismo va a la consola y a la carpeta indicada, por ejemplo `LOG_DIR=C:\sisrep-logs`. Si el disco falla, la API avisa una vez por `stderr` y sigue: un log nunca la tumba.
- **Lo que nunca se escribe** (SEC-10, prueba `logs-no-secrets.int.test.ts`):
  - contraseñas, contraseña temporal, PIN, tokens, cookies, secretos del 2FA y códigos de recuperación;
  - costos y márgenes (`unitCost`, `realUnitCost`, `averageCost`, `totalCost`, `margin`…): el vendedor no los ve, así que tampoco deben quedar en un archivo;
  - de un error de PostgreSQL, el `detail`, `where` y `parameters`, que traen los valores de la fila que falló. Quedan el mensaje, el código y la traza.
- Redactar por nombre de campo cubre el primer nivel y hasta dos niveles de anidación. Un dato nuevo y sensible hay que agregarlo a `SENSITIVE_KEYS` o `COST_KEYS` en `apps/api/src/infra/logging/logger.ts`.

## `pnpm estado`

```powershell
pnpm estado
```

Muestra:

- **Último respaldo:** nombre, edad y tamaño. Más de 36 horas, o ninguno, es un problema.
- **Tamaño de la base.**
- **Migraciones:** aplicadas contra las que trae esta versión. Si faltan, corre `pnpm db:migrate`.
- **Errores recientes:** cuántos errores de servidor hubo en las últimas 24 horas y los mensajes más repetidos, leídos de `SISREP_LOG_DIR` (la misma carpeta que `LOG_DIR`; por defecto `%LOCALAPPDATA%\sisrep-logs`). Solo cuenta el texto fijo del mensaje, nunca datos de la petición.
- **Espacio libre:** de la unidad de los respaldos y de la del repositorio. Menos de 5 GB es un problema.

Usa la misma configuración que `pnpm backup` (`SISREP_DB_URL_FILE`, `SISREP_BACKUP_DB`, `SISREP_BACKUP_DIR`) y solo lee. Nunca imprime la URL de la base.

## Rutina sugerida

- **Cada día, 10 segundos:** `pnpm estado`. Si dice «Todo bien», nada más.
- **Cada semana:** la última línea de `D:\sisrep-respaldos\verificacion.log` debe decir `OK` (la tarea programada de los domingos; ver `docs/runbooks/respaldo-programado.md`).
- **Con un error 500 reportado:** buscar su `requestId` en el log del día (`Select-String -Path C:\sisrep-logs\api-*.log -Pattern '<requestId>'`).

## Límites

- No hay alertas activas: nadie recibe un aviso si algo falla. `pnpm estado` y el `verificacion.log` se miran a mano.
- Los contadores de errores son por proceso (se reinician al arrancar la API); el histórico sale de contar líneas en los archivos.
- En Render el equivalente de `pnpm estado` es el panel (logs, *healthcheck* y métricas del servicio); `pnpm estado` solo lee una base local.
