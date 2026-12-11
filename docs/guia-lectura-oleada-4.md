# Guía de lectura: Oleada 4 (operación)

Orden sugerido, de lo que más importa a lo que menos.

1. [`docs/informes/oleada-4.md`](informes/oleada-4.md): qué se hizo, diferencias con PostgreSQL 16 y **lo que no se verificó**. Diez minutos.
2. [`docs/runbooks/respaldo-programado.md`](runbooks/respaldo-programado.md), sección «Instalado»: las dos tareas, dónde quedan las copias y qué reinstalar al fusionar la rama.
3. [`docs/monitoreo.md`](monitoreo.md): qué hay, qué nunca se escribe en un log y cómo leer `pnpm estado`.
4. [`docs/despliegue.md`](despliegue.md), secciones «Requisitos del esquema» y «Pendiente de CI / Render»: lo que falta probar y con qué comando.

## Código

| Qué | Dónde |
|---|---|
| Logs con rotación, redacción de costos, errores de la base | `apps/api/src/infra/logging/` (`rotating-file.ts`, `logger.ts`) y `exception.filter.ts` |
| Tests de logs | `logger.test.ts`, `rotating-file.test.ts`, `modules/auth/logs-no-secrets.int.test.ts` |
| Comando de estado | `scripts/estado.mjs`, `scripts/estado-lib.mjs` |
| Espacio libre antes de respaldar | `scripts/backup-core.mjs` (`assertSpace`), `scripts/backup-lib.mjs` |
| Tareas programadas | `scripts/tareas/instalar.ps1`, `scripts/tareas/ejecutar.ps1` |
| Comparación entre versiones de PostgreSQL | `scripts/migraciones-versiones.mjs` |
| Detalle de auditoría legible | `apps/web/src/screens/audit/audit-rules.ts`, `AUDIT.fields` en `apps/web/src/copy/glossary.ts` |

## Comandos

```powershell
pnpm estado
```

```powershell
pnpm backup:verify
```

```powershell
Get-ScheduledTask -TaskPath '\SisRep\' | Get-ScheduledTaskInfo | Select-Object TaskName,LastTaskResult,LastRunTime
```
