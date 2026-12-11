# Oleada 4: operación (2026-12-05)

Rama `mvp/completo`. Sin push, sin Docker, sin tocar bases ajenas.

## Hecho

| # | Qué | Resultado |
|---|---|---|
| 1 | PostgreSQL 17.12 sin Docker (zip de EDB, sha256 verificado), puerto **5434** | Migraciones desde cero y desde 27: mismo esquema que en 16.11 (`pg_dump` idéntico, `scripts/migraciones-versiones.mjs`). Una copia real de la demo (27 migraciones, hecha en 16) restaurada en 17 migra a 32 sin perder datos. Integración completa: 484 de 485 (la que falló pasa sola en 34 s: carga de la PC). E2E: 22 de 24 en la primera corrida; los dos fallos eran un texto viejo en `audit.spec` y un `back-button` intermitente, ya resueltos o repetidos. `demo:ensayo`: 21 pasos ok |
| 2 | `single-origin` con `E2E_SINGLE_ORIGIN=1` | 2 de 2. El test pedía la cookie con la URL de la raíz y Playwright filtra por ruta (`/api/v1/auth`); la cookie estaba bien |
| 3 | Respaldos programados | Tareas `\SisRep\Respaldo diario` (21:00, 14 copias, `D:\sisrep-respaldos`) y `Verificacion semanal` (domingo 22:00), sin claves. Revisan el espacio libre y fallan con un mensaje claro si D: no existe o no alcanza. Corridas desde el Programador: resultado 0; `backup:verify`: 55 tablas, 0 distintas |
| 4 | Monitoreo | Logs con rotación (`LOG_DIR`), errores 500 con conteo, costos y datos de filas de la base fuera del log, `pnpm estado`. Tests de rotación, de redacción y de integración (`logs-no-secrets.int.test.ts`) |
| 5 | Despliegue | `docs/despliegue.md` revisado contra 0031; `render.yaml` y `Dockerfile` no necesitaron cambios. Lo que exige Docker o Render quedó con su comando exacto |
| 6 | Auditoría | El detalle usa los nombres del glosario y escribe en palabras lo que no conoce; test |

## Diferencias con PostgreSQL 16

Ninguna en el esquema ni en las pruebas:

- **Enum de 0029/0030** (`ALTER TYPE … ADD VALUE`): mismos 11 valores en 16 y 17.
- **Collation ICU de 0027** (`und-x-icu`): existe en ambos, y con la base en collation `C` migra igual.
- **0018**: sin diferencias (lo reemplaza 0027).
- Un detalle de la PC: el 5433 lo ocupa otro proceso, por eso 17 corrió en el 5434.

## Regresión final (PG16, código final)

Typecheck, lint y `check:lint-ignores` limpios. Unitarios: API 501, web 556, db 6, scripts 13. Integración completa en serie: 54 archivos y 486 tests, 2 omitidos. E2E completo: 24 pasan, 2 omitidos. `demo:ensayo`: 21 pasos ok.

## No verificado

- **Render y Docker:** la imagen, `render.yaml` ante el validador del Blueprint, `RUN --mount=type=cache` en su *builder*, la collation ICU en la base de Render y la IP real con `TRUST_PROXY=hops:1`. Comandos en `docs/despliegue.md`.
- **`postgres:17-alpine`** (la imagen de Compose y de CI): se probó PostgreSQL 17 de Windows, no la de Alpine.
- **E2E completo en modo un solo origen:** solo se corrieron los 2 de `single-origin`.
- **Las tareas programadas apuntan al worktree `E:\wt-mvp`.** Al fusionar la rama hay que reinstalarlas desde la carpeta principal (`scripts\tareas\instalar.ps1 -Repo 'E:\SIS REP'`). Se probaron a mano con `Start-ScheduledTask`; no esperé a que corran solas a las 21:00. D: lleno se probó con el test de la función y con una unidad que no existe, no llenando el disco.
- **Sin alertas activas:** nadie recibe un aviso si falla un respaldo; se mira `pnpm estado` y `verificacion.log`.
- **El log de la API con rotación** se probó con tests de la clase y con la API en pruebas; no hubo una corrida larga de varios días.
- **El test de integración de logs no prueba la redacción de costos por sí solo:** la API hoy no registra cuerpos, así que quitar la redacción no lo hace fallar. Lo que la garantiza es `logger.test.ts`, que sí detecta esa mutación. El integral vigila que nadie empiece a registrar cuerpos.
- **`/health`:** existen `/health/live` y `/health/ready`; no agregué una ruta `/health` sola.
- **Auditoría:** los permisos dentro de un rol se muestran con su clave (`producto.ver_costo`), que es su nombre fijo; los valores de atributos creados por el admin salen tal cual.
- **`E:\pg17`:** la instancia está detenida y sin procesos, pero la herramienta bloquea borrar esa carpeta. Hay que borrarla a mano (ver abajo).
- **Intermitencia:** `back-button.spec` falló una vez bajo carga (1,1 min) en PG17; pasó 2 de 2 y después 5 de 5 con base nueva. No medí la causa.
- **Memoria:** libre antes de cada corrida: 3,9 GB (E2E), 2,4 GB (demo) y 2,7 GB (repetición de back-button). Las dos últimas quedaron bajo los 3 GB: corrieron con un solo worker (los E2E y el demo ya lo usan) y sin esperar los 3 reintentos.

## Para borrar PostgreSQL 17

```powershell
Remove-Item -LiteralPath 'E:\pg17' -Recurse -Force
```
