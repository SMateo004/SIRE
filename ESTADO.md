# Estado del proyecto: sistema para tienda de repuestos

Actualizado: 2026-10-26 (HITO 0 cerrado). Versión con diagramas y casillas editables (desactualizada, del 2026-10-20): https://claude.ai/code/artifact/d1e281db-75d4-4253-9380-8643b9f93ace

> **Precedencia entre documentos:** `CLAUDE.md` > `PLAN.md` > `FLUJOS.md` > `ESTADO.md` > `PLAN_DE_TRABAJO.md`. Si dos documentos se contradicen, vale el que está más a la izquierda y la contradicción se anota en "Preguntas abiertas" de `PLAN.md`.

## Resumen ejecutivo

La Fase 0A está completa y fusionada en `main` (PR #4 y PR #6, CI en verde). Ninguna función de la libreta del dueño existe todavía [seguro]. El trabajo sigue los hitos de `PLAN_DE_TRABAJO.md`: los HITOS 0 y 1 están cerrados y el HITO 2 (Fase 0B) está en curso en la rama `fase-0/0b`.

Lo que más bloquea:

1. **La fórmula de margen depende del contador.** El 16 % de IVA + IT (D-04) puede ir sobre el precio de venta (lectura A) o sumado al costo (lectura B). Con costo de 100 Bs y margen del 20 %, A da 156,25 Bs y B 145,00 Bs. Se trabaja con A como [SUPUESTO]; bloquea el HITO 6.
2. **Los datos de productos aún no existen** (D-01). El importador es el camino principal de carga, y la plantilla de Excel tiene que llegar al dueño en el HITO 4.
3. **Cinco preguntas bloquean hitos** (`PLAN.md` §1): base de las cargas, venta sin factura, costos de importación, precio único o por sucursal, y crédito/cotizaciones/caja.

El calendario va por escenarios hasta conocer el equipo (D-09): ≈ 95–160 días-persona; con una persona a tiempo completo, el piloto llegaría en ≈ 4,5–7,5 meses [especulando].

## Qué tenemos hoy

| Activo | Qué contiene | Estado |
| --- | --- | --- |
| `CLAUDE.md` | Contexto de negocio, reglas inviolables, roles, arquitectura, modelo de datos, buscador y convenciones | Incluye D-01…D-09 (HITO 1) |
| `PLAN.md` | Fases, correspondencia con los hitos, criterios de aceptación, riesgos y preguntas abiertas | Preguntas actualizadas con D-01…D-09 |
| `FLUJOS.md` | 13 flujos end-to-end (F13: fijar precio tras la importación), estados, seguridad y UX/UI; web primero, móvil fuera del MVP | Contiene [SUPUESTO] por confirmar |
| `PLAN_DE_TRABAJO.md` | Decisiones del dueño D-01…D-09, hitos 0–7 con puerta de salida, riesgos y escenarios de calendario | Del 2026-10-25 |
| `docs/` | Auditoría de flujos, inventario, alcance realista, arranque, equivalencias de nombres y ADR | Las secciones de PWA y móvil están superadas (nota al inicio de cada documento) |
| Código (`fase-0/0a`) | Monorepo, CI, Docker Compose, migraciones base (17 tablas), base de la API | Ver "Fase 0: estado real" |
| Transcripción de la libreta | 5 requisitos funcionales y 4 de estructura (en `CLAUDE.md`) | Puntos 4 y 5 confirmados (D-08); la compatibilidad, sin confirmar |

## Decisiones

Del dueño, el 2026-10-25 (`PLAN_DE_TRABAJO.md` §1):

- **D-01** Los datos de productos aún no existen; llegan por importación.
- **D-02** Con internet está bien: offline fuera del MVP.
- **D-03** Hay almacén central y sucursales.
- **D-04** IVA + IT, 16 % en total. Falta confirmar la base de cálculo.
- **D-05** El dueño fija precio y margen después de conocer el costo de importación. Margen mínimo global, por tipo de producto o por producto (producto > categoría > global).
- **D-06** Varios vendedores pueden compartir una PC: estaciones con PIN por vendedor.
- **D-07** Una sola zona de estante por producto y sucursal, salvo reubicación.
- **D-08** Se confirma la lectura de costo real y de venta con alerta de margen.
- **D-09** "Haz el trabajo bien, no importa quién": el calendario va por escenarios.

Técnicas, ya tomadas en los documentos:

- Monolito modular, sin microservicios en el MVP.
- Stock calculado desde un kardex inmutable, nunca editado a mano; ubicación en cada movimiento.
- Atributos configurables por el admin con JSONB y un catálogo validado.
- Permisos granulares (RBAC) editables desde la interfaz, incluidos `compra.recepcionar`, `compra.registrar_costo`, `precio.editar`, `stock.reubicar` y `estacion.gestionar`.
- Sin facturación fiscal; solo un campo `numero_factura_fisica` por venta.
- Búsqueda inicial en PostgreSQL; motor dedicado solo si las métricas lo piden.
- MVP web para navegador de PC; móvil (PWA, app o Capacitor) fuera del MVP.
- Una sola máquina de estados de transferencia: SOLICITADA → ENVIADA → RECIBIDA | RECIBIDA_PARCIAL; CANCELADA solo antes de ENVIADA.
- El conteo inicial y el importador exigen costo unitario.
- Cargas tributarias versionadas; margen = (precio × (1 − cargas) − costo real) / precio [SUPUESTO: lectura A].
- Productos en `PRECIO_PENDIENTE` hasta que el dueño apruebe su precio (F13).
- Tablas en inglés en el código; nombres conceptuales en español en `CLAUDE.md` §6, con tabla de equivalencias (ADR-014).

El stack (TypeScript, NestJS, PostgreSQL, React) es una propuesta técnica, no una decisión del dueño.

## Cobertura de las notas del dueño

| Requisito de la libreta | Hito | Diseño | Código | Lectura de la nota |
| --- | --- | --- | --- | --- |
| 2 perfiles: Admin y Empleado | 2 | Hecho | Tablas base | Segura |
| Multisucursales con inventario central que deriva a sucursales | 5 | Hecho | Tabla `branch` | Segura (D-03) |
| CRM | v1.1 | Parcial (solo tablas) | Pendiente | Incierta: falta definir qué significa |
| Facturación física | 6 | Hecho | Pendiente | Segura |
| Plazo de 1 mes | Todos | Escenarios (D-09) | En curso | Segura; no cabe (`docs/alcance-realista.md`) |
| Buscador multicódigo (interno, OEM, proveedor, compatibilidad) | 4 | Hecho | Pendiente | Probable (compatibilidad sin confirmar) |
| Ubicación física exacta obligatoria | 5 | Hecho (una zona por sucursal) | Pendiente | Segura (D-07) |
| Equivalencias e intercambiabilidad | 4 | Hecho | Pendiente | Probable |
| Costo real con costos de ingreso | 5 | Hecho | Pendiente | Confirmada (D-08) |
| Venta rápida con alerta de margen | 6 | Hecho; fórmula [SUPUESTO] | Pendiente | Confirmada (D-08) |

## Qué falta

| Área | Qué falta | Lo desbloquea |
| --- | --- | --- |
| Decisiones | Base de cálculo del 16 % y venta sin factura | Contador |
| Decisiones | Costos de importación y su prorrateo; precio único o por sucursal; mayorista/minorista; crédito, cotizaciones y caja | Dueño |
| Datos | Plantilla de Excel para el importador y primer lote de productos con costo | Claude Code (plantilla) y dueño (datos) |
| Datos | Formato real de ubicación (tres ejemplos) y conteo físico inicial con costo unitario | Equipo de tienda y dueño |
| Infraestructura | Revisión de los PRs #1 y #5 de Dependabot | Tú |
| Seguridad | Quitar las 2 excepciones de `osv-scanner.toml` antes de que venzan: fastify (10/11/2026, al pasar a NestJS 12.2.0 desde el 02/11) y esbuild (31/01/2027) | Claude Code |
| Diseño | Pantallas del mostrador y formato del comprobante interno | Dueño y vendedores |
| Diseño | Matriz concreta de permisos por rol | Dueño |
| Diseño | ADR 003 y 008–013 (005, 006 y 014–021 ya están aceptados) | Claude Code |
| Código | Los HITOS 2 a 7 (HITO 2 en curso: 0B.3 en revisión) | Claude Code |

## Preguntas abiertas

Bloquean un hito (detalle en `PLAN.md` §1):

- [ ] Contador: ¿el 16 % va sobre el precio de venta o sumado al costo? ¿Todas las ventas llevan factura? ¿El IVA de compras es crédito fiscal? (HITO 6)
- [ ] Venta sin factura: ¿se aplican igual IVA e IT en el margen? (HITO 6)
- [ ] ¿Qué costos de importación hay y cómo se reparten? (HITOS 4 y 5)
- [ ] ¿Precio único para todas las sucursales? ¿Mayorista y minorista? (HITO 6)
- [ ] ¿Crédito, cotizaciones o cierre de caja diario? (HITO 6)

Siguen abiertas, sin bloquear un hito: cuántas sucursales hay y habrá; volumen de SKU; códigos OEM y compatibilidades existentes; método de costeo; quién vende bajo margen; formato de ubicación; comprobante; qué es "CRM"; lector de código de barras; anulaciones y devoluciones hoy; quién recepciona y quién registra costos; umbral de alerta de costo en F13; equipo y presupuesto.

## Fase 0: estado real (2026-10-31)

Repositorio `SMateo004/SIRE` (privado). 0A fusionada en `main` (PR #4 y PR #6). 0B en la rama `fase-0/0b`.

| Paso | Estado | Verificación |
|---|---|---|
| 0A.0 Repo, documentos y ADR 001, 002, 004 y 007 | Commit `a1ad47b` | Revisión manual |
| 0A.1 Monorepo, Docker Compose, lint de límites | Commit `d0d7cd0` | Build, lint, typecheck y `docker compose up` en local |
| 0A.2 CI (GitHub Actions), Dependabot, primeros tests | Commit `2e578ec` | Pasos del workflow en local; en GitHub, verde en el PR #4 (2026-10-26) |
| 0A.3 Migraciones base (17 tablas), `db:migrate`, `db:reset` | Commit `7eb23a7` | 19 tests de integración + Compose desde cero |
| 0A.4 Base de la API (config, logs, errores, `/health/ready`, OpenAPI) | Commits `96b41cc`, `985062d`, `a306d29`, `f3fe9df` | 26 unitarios y 21 de integración; cada commit en un worktree limpio; sin `DATABASE_URL` no arranca; Compose desde cero con `/health/ready` 200 por el proxy; `pnpm dev` recarga |
| 0A.5 Seed de desarrollo, `create-admin` y hash argon2id (ADR-019) | Fusionado en `main` (PR #6, `faaa178`) | 32 unitarios y 33 de integración en local; los 8 escenarios de `db:seed` y `create-admin` probados contra la base de Compose; CI verde |
| 0B.0 ADR 005, 006, 020 y 021 | Fusionado en `main` (PR #8, `890090a`) | Revisión manual; aceptados |
| 0B.1 Migración 0003 (roles por alcance, `user_role_assignment`, `workstation`, 49 permisos), `create-admin` y seed | Fusionado en `main` (PR #8) | 42 unitarios y 45 de integración en local; CI verde |
| 0B.2 `AuditService`, lista permitida y catálogo de acciones | Fusionado en `main` (PR #8) | 53 unitarios y 49 de integración en local; CI verde |
| 0B.3 Login, JWT ES256, refresh rotativo, sesiones, retraso progresivo, rate limit, `unlock-user` | Fusionado en `main` (PR #12, `4ce5796`) | CI verde |
| 0B.3b Retraso "no antes de" por cuenta (también ADMIN), IP conocidas, sin bloqueo duro (`locked_until` eliminado) y contadores por organización (ADR-023) | PR #15 en borrador | CI de GitHub verde, con integración |
| 0B.4 y 0B.5 | Fusionados en `main` | CI de GitHub verde, con integración |
| 0B.6 Guard que deniega por defecto, 404 entre sucursales, barrido de costos y márgenes, `create-user` y roles provisionales | PR #27 en borrador | Ver "0B.6: qué quedó" |
| 0B.7–0B.11 | No iniciado | — |

### 0B.6: qué quedó

- **Quedó:** cada ruta declara `@Public`, `@Self` o `@RequirePermission`, y la API no arranca con una ruta sin declarar. Otra sucursal u organización responde el mismo 404 que un id inexistente. Los campos de costo y margen no viajan sin permiso. `create-user` da de alta usuarios desde el servidor hasta el HITO 3.
- **Se movió al HITO 3:** la API de usuarios y roles, `GET /audit-events` y el meta-test de paso reciente de ADR-025.
- **Roles provisionales hasta E-28:** Vendedor (`producto.ver`, `stock.ver`, `stock.ver_otras_sucursales`, `venta.crear`, `cliente.gestionar`) y Almacenista (`producto.ver`, `stock.ver`, `stock.ver_otras_sucursales`, `stock.reubicar`, `compra.recepcionar`). Por defecto, solo ADMIN opera transferencias.

### Plan vigente de la Fase 0B (aprobado el 30/10/2026; ajustes del 02/11/2026)

Reemplaza la numeración de `docs/arranque.md` §3. Un PR cada 2 o 3 pasos; 0B.3 va en su propio PR.

| Paso | Contenido |
|---|---|
| 0B.0 | ADR 005, 006, 020 y 021 |
| 0B.1 | Roles por alcance, `user_role_assignment`, `workstation`, catálogo de 49 permisos |
| 0B.2 | `AuditService` en la misma transacción, lista permitida y catálogo de acciones |
| 0B.3 | Login, JWT, refresh rotativo, sesiones, retraso progresivo, rate limit de ráfagas, `unlock-user` |
| 0B.4 | Alcance `password_change`, cambio de contraseña y reset por el admin |
| 0B.5 | 2FA TOTP (enrolar, verificar, códigos de recuperación, `reset-mfa`) |
| 0B.6 | Guard que deniega por defecto, permisos por sucursal y organización, 404 entre sucursales, barrido de campos de costo y margen, tests IDOR, comando `create-user` y roles provisionales. La API de usuarios y roles y `GET /audit-events` pasan al HITO 3 |
| 0B.7 | Filtrado de campos sensibles en los serializadores |
| 0B.8 | Estaciones y PIN |
| 0B.9 | Cabeceras (CSP, HSTS), CORS; **build Docker multietapa con solo dependencias de producción y usuario no root**; **semáforo de verificación de contraseñas, R-03** |
| 0B.10 | Backups cifrados y restauración probada; **purga de `login_attempt` y `mfa_attempt` a los 90 días, con test** (condición del nivel 2); **rol de base de datos de solo lectura** para las consultas de los runbooks (solo `SELECT` sobre `audit_event`) |
| 0B.11 | Modelo de amenazas STRIDE v0 |

**Alcance congelado del HITO 2 (2026-11-08):** desde ahora, a 0B.6, 0B.9 y 0B.10 solo entra lo que cierre una vulnerabilidad concreta. Lo demás va a esta lista.

| Después del piloto | Sale de | Por qué no cierra una vulnerabilidad concreta |
|---|---|---|
| Rate limit global | 0B.9 | El login ya tiene límite de ráfagas y el semáforo de R-03 protege lo caro; el resto de las rutas exige sesión |
| `FSTWRN004` | 0B.9 | Aviso de Fastify en el arranque, sin efecto de seguridad |
| Pool de verificación de PIN | 0B.9 | El PIN está pospuesto; vuelve con él |

Fuera de 0B: la subida de NestJS a 12.2.0 con el retiro de la excepción de fastify, en un PR propio desde el 02/11/2026; idempotencia (ADR-008), en los HITOS 5/6.

Conocido y no resuelto: los commits 0A.1–0A.3 no pasan lint en una copia limpia (falta `dist/`), y las imágenes Docker instalan dependencias de desarrollo (se corrige en 0B.9).

## Notas de despliegue (desde 0B.3)

> **Condición de exposición en dos niveles** (enmienda del 2026-11-08; reemplaza la condición única de cuatro puntos). Ningún nivel se abre sin el anterior.
>
> **Base, para cualquier entorno fuera de un desarrollo local:**
> 1. el PR #15 (0B.3b, retraso "no antes de") está fusionado en `main`;
> 2. 0B.4 (cambio y reset de contraseña) está fusionado en `main`;
> 3. 0B.5 (2FA de ADMIN, códigos de recuperación, paso reciente y la corrección de R-04) está fusionado en `main`;
> 4. R-02 de `docs/seguridad/modelo-amenazas.md` está revisado con el 2FA ya en `main`.
>
> **Nivel 1 — staging privado:** alcanzable solo por VPN o por una lista de IP permitidas en el firewall o el proxy, nunca abierto a todo internet. Exige, además de la base:
> 1. 0B.6 fusionado en `main` (guard que deniega por defecto, permisos por sucursal, barrido de campos de costo y margen, tests IDOR);
> 2. las llaves `MFA_ENCRYPTION_KEY` y `MFA_RECOVERY_HMAC_KEY` de ese entorno tienen un respaldo aparte de la base, verificado (ADR-025, anexo);
> 3. **TLS (HTTPS) en el proxy**, con redirección desde HTTP. Sin TLS el sistema no funciona fuera de `localhost`: la cookie de refresh (`__Secure-sisrep_rt`) lleva `Secure`, el navegador la descarta sobre HTTP y la sesión muere con el access token, a los 10 minutos. Además, una lista de IP no cifra las contraseñas ni los códigos;
> 4. **solo datos de prueba**: ningún producto, costo, cliente ni usuario real.
>
> **Nivel 2 — exposición pública o con datos reales:** cualquier entorno alcanzable desde todo internet, o con datos reales del negocio aunque sea privado. Exige, además del nivel 1 (salvo su punto 4):
> 1. **HSTS** en el proxy;
> 2. cabeceras de seguridad (CSP, `X-Content-Type-Options`, `Referrer-Policy`, `frame-ancestors`);
> 3. CORS limitado a `AUTH_ALLOWED_ORIGINS`;
> 4. imagen Docker **multietapa, sin dependencias de desarrollo** y con usuario no root;
> 5. **límite de verificaciones concurrentes de contraseña** (R-03);
> 6. **respaldos de la base con restauración probada**, además del de las llaves;
> 7. **purga de `login_attempt` y `mfa_attempt` a los 90 días, antes de cargar datos reales**, con un test que compruebe que borra lo que tiene más de 90 días y conserva lo demás;
> 8. **los tests IDOR de 0B.6 corren en el CI** antes de abrir el piloto;
> 9. **escaneo dinámico automatizado** (ZAP baseline u otro equivalente) contra ese entorno, con los hallazgos altos corregidos;
> 10. **acta del dueño, firmada el primer día del piloto**: acepta que la prueba de penetración externa llega antes de abrir las demás sucursales y escribe ese día la fecha tope de calendario;
> 11. **prueba de penetración externa**, con los hallazgos altos corregidos, **antes de abrir las demás sucursales** y a más tardar **60 días corridos después del primer día del piloto** [SUPUESTO]. El piloto en una sola ubicación puede empezar con los puntos 1 a 10 cumplidos.
>
> Hasta cumplir el nivel 1, el sistema corre solo en desarrollo local o en redes cerradas, sin puertos abiertos a internet. Motivo (R-02): sin el 2FA de ADMIN, una contraseña de administrador adivinada o robada da acceso al enrolamiento de su 2FA. Motivo del nivel 2: con datos reales o abierto a todos, un fallo de permisos o de transporte expone costos y márgenes del negocio.

Requisitos de la API para cualquier entorno que no sea un desarrollo local. La configuración se valida al arrancar: si falta algo, la API no arranca y dice qué variable falta, sin mostrar valores.

| Variable | Desarrollo local (Compose) | Staging / producción |
|---|---|---|
| `NODE_ENV` | `development` (lo fija `docker-compose.yml`) | **`production`, obligatoria.** Sin `NODE_ENV`, o con un valor distinto de `development`/`test`, no hay llave efímera. |
| `JWT_PRIVATE_KEY` + `JWT_KEY_ID` | Opcionales: sin ellas, llave efímera (los tokens no sobreviven a un reinicio) | **Obligatorias.** Se generan con `pnpm --filter @sisrep/api gen:jwt-key`; nunca en el repositorio. |
| `JWT_PREVIOUS_PUBLIC_KEY` + `JWT_PREVIOUS_KEY_ID` | — | Solo durante una rotación de llaves (al menos 10 minutos, la vida del access token). |
| `MFA_ENCRYPTION_KEY` + `MFA_ENCRYPTION_KEY_ID`, `MFA_RECOVERY_HMAC_KEY` + `MFA_RECOVERY_HMAC_KEY_ID` | Opcionales: sin ellas, llaves efímeras (el 2FA enrolado no sobrevive a un reinicio) | **Obligatorias**, dos llaves distintas de 32 bytes. Se generan con `pnpm --filter @sisrep/api gen:mfa-keys`; nunca en el repositorio. Perder la de cifrado obliga a todos a enrolar de nuevo (`reset-mfa`). |
| `MFA_PREVIOUS_…_KEY` + `…_KEY_ID` | — | Solo durante una rotación, mientras queden secretos o códigos calculados con la llave anterior. |
| `AUTH_ALLOWED_ORIGINS` | `http://localhost:8080` | **Obligatoria en producción:** el origen exacto de la web (`https://…`, sin barra final). |
| `TRUST_PROXY` | `172.30.0.10`, la IP fija de Caddy en la red de Compose | **La IP exacta del proxy de ese entorno.** Nunca `true` ni rangos. `false` solo si la API se expone directo. Excepción (PD-17): `hops:N` solo donde todo el tráfico de la API pasa por un proxy sin IP publicada, como el balanceador de Render (`hops:1`, `docs/despliegue.md`). Con un valor equivocado, todas las peticiones comparten la IP del proxy: el retraso por IP y el rate limit afectarían a todos a la vez. |

Además, en cada entorno:
- **Retención de `login_attempt`: 90 días**, nunca menos que `knownIpDays` (30): la "IP conocida" de ADR-023 depende de ella. La purga automática es condición del nivel 2 (antes de cargar datos reales); hasta entonces no se borra nada.
- **Retención de `mfa_attempt` (R-04): la misma, 90 días**, con la misma purga.
- **Requisito para el monitoreo del HITO 7 (R-04):** debe notificar a una persona cada línea del log de errores con el evento `auth.mfa_failures_accumulated`. La API la escribe con nivel `error` por cada fallo del 2FA desde el 10.º acumulado sin acierto en el mismo contador (TOTP o códigos de recuperación), sin datos sensibles. **Mientras no exista ese monitoreo, el riesgo residual de R-04 es medio**, aunque la corrección esté fusionada.
- La API no debe ser alcanzable sin pasar por el proxy. Aunque lo fuera, una petición directa conserva su IP real, porque solo cuenta el `X-Forwarded-For` del proxy de confianza.
- Primera vez con la red nueva de Compose (subred `172.30.0.0/24`): `docker compose down` (sin `-v`) antes de `up`.
- Después de migrar una base existente a 0003: volver a correr `pnpm db:seed -- --yes-dev-seed` en desarrollo, o `create-admin` en una instalación nueva (`user_branch_role` no se migró).

## Recordatorios con fecha

| Fecha | Qué hacer | Dónde |
|---|---|---|
| **06/11/2026** | `set-cookie-parser` 2.7.3 cumple 14 días: se puede quitar su override (`set-cookie-parser@2: 2.7.2`) | `pnpm-workspace.yaml` (PR de NestJS 12.2.0) |
| 08/11/2026 | `ip-address` 10.7.5 cumple 14 días: se puede quitar su override | `pnpm-workspace.yaml` (0B.3) |
| ~~10/11/2026~~ | ~~Vence la excepción de fastify (GHSA-389g-gv7q-r4x8)~~: retirada en el PR #10 (NestJS 12.2.0, fusionado el 03/11) | `osv-scanner.toml` |
| 07/11/2026 | Quitar las exclusiones de `minimumReleaseAgeExclude` (rolldown 1.2.15 y otras cuatro: del 04/11 al 07/11) | `pnpm-workspace.yaml` (PR #13) |
| **13/11/2026** | `@fastify/deepmerge` 3.2.4 y `set-cookie-parser` 3.2.2 cumplen 14 días: se pueden quitar sus overrides | `pnpm-workspace.yaml` (PR de NestJS 12.2.0) |
| **30/11/2026** | Vencen las excepciones de glob (GHSA-3g3m-2fjr-6pw4) y minimatch (GHSA-g3hv-75wg-m249): actualizar si `archiver`, `eslint` y `typescript-eslint` ya aceptan las versiones corregidas, o justificar de nuevo | `osv-scanner.toml` |
| 31/01/2027 | Vence la excepción de esbuild (GHSA-67mh-4wv8-2f99) | `osv-scanner.toml` |

## Hitos (`PLAN_DE_TRABAJO.md` §4)

| Hito | Contenido | Puerta de salida | Estado |
| --- | --- | --- | --- |
| 0 | Cerrar la Fase 0A | CI verde en GitHub; vulnerabilidades aprobadas o revertidas | Cerrado (2026-10-26): CI verde en el PR #4; las 2 vulnerabilidades aceptadas, aprobadas con sus vencimientos |
| 1 | Documentos alineados con D-01…D-09 | Diff aprobado; commit solo con documentos | Cerrado (2026-10-26) |
| 2 | Fase 0B: seguridad de base, estaciones y PIN | Sin costos para quien no tiene permiso; PIN bloquea tras 5 fallos; backup restaurado | En curso (0B.0–0B.2 en `main`; 0B.3 en revisión) |
| 3 | Sistema de diseño y cascarón de la web | Ninguna animación en el flujo de venta medido | No iniciado |
| 4 | Catálogo, importador y buscador | p95 < 300 ms con 50.000 productos | No iniciado |
| 5 | Inventario, compras y costo real | Saldo = movimientos; prorrateo al centavo | No iniciado |
| 6 | Precios (F13), margen y venta rápida | Venta de 3 ítems < 30 s; fórmula validada por el contador | No iniciado |
| 7 | Puesta en marcha y piloto | Backup restaurado; una semana sin discrepancias | No iniciado |

## Riesgos y mitigaciones

| Riesgo | Probabilidad | Mitigación |
| --- | --- | --- |
| Fórmula de margen mal definida (lectura A o B) | Alta | El contador valida casos numéricos antes del HITO 6; cargas configurables y versionadas |
| Los datos todavía no existen | Alta | Importador sólido y plantilla de Excel en el HITO 4 |
| Inventario inicial inexacto | Alta | Conteo físico con costo unitario por sucursal antes del piloto |
| El alcance crece sin control | Alta | Puertas por hito; todo lo nuevo va al backlog salvo decisión del dueño |
| Seguridad sofisticada + UI de lujo + plazo | Alta | Recortar acabado visual antes que reglas inviolables |
| El PIN compartido debilita la seguridad | Media | Estaciones registradas, límite de intentos, auditoría y bloqueo remoto |
| Una sola zona por producto no refleja la realidad | Media | Reubicación auditada; "zona de desborde" en backlog |
| Los vendedores no registran movimientos | Media | Venta por teclado en menos de 30 s, auditoría y piloto acompañado |

## Próximos pasos inmediatos

- [x] Revisar y aprobar el diff del HITO 1 (documentos y ADR 014–018 aceptados)
- [x] Crear el remoto en GitHub, subir `fase-0/0a` y ver el CI en verde (PR #4)
- [x] Aprobar las 2 vulnerabilidades aceptadas, con sus vencimientos (2026-10-26)
- [ ] Merge del PR #4 y revisión de los PRs #1 y #2 de Dependabot
- [ ] Llevar al contador la pregunta de la base del 16 %, con el ejemplo numérico
- [ ] Responder las otras 4 preguntas bloqueantes con el dueño
- [x] Crear el repositorio y copiar los documentos a la raíz (paso 0A.0)
- [x] Verificar 0A.4 y dividirlo en commits (2026-10-26)
