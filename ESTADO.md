# Estado del proyecto: sistema para tienda de repuestos

Actualizado: 2026-12-08, rama `mvp/completo` (nunca subida a GitHub). Fuentes: `docs/informes/*.md` (sobre todo `oleada-1` a `oleada-5b`, `avance-desarrollo.md`), `docs/cierre-plan.md` y el historial de git (556 commits entre 2026-10-25 y 2026-12-07). Lo que no consta en esas fuentes figura como «no verificado».

> **Precedencia entre documentos:** `CLAUDE.md` > `PLAN.md` > `FLUJOS.md` > `ESTADO.md` > `PLAN_DE_TRABAJO.md`. Si dos documentos se contradicen, vale el que está más a la izquierda y la contradicción se anota en "Preguntas abiertas" de `PLAN.md`.

## Resumen ejecutivo

**Hay un MVP funcional en esta rama.** Se corre completo en la PC de desarrollo (PostgreSQL local, sin Docker) y tiene una demostración con datos de ejemplo (`pnpm demo:up`, `docs/demo-dueno.md`). No hay piloto con datos reales, y el sistema **nunca se desplegó**: ni Docker ni Render se corrieron (`docs/despliegue.md`).

Funciona, con pruebas de integración y E2E sobre PostgreSQL 16:

- **Catálogo y buscador multicódigo:** productos, códigos internos, OEM y de proveedor, vehículos y compatibilidad, equivalencias, atributos definidos por el admin, alta guiada, importador de Excel/CSV (50.000 filas en segundo plano, con reversión).
- **Inventario multisucursal:** kardex inmutable, saldo derivado por trigger, una ubicación por producto y sucursal, reubicación, ajustes, **transferencias** con estados, «en tránsito» y resolución de diferencias.
- **Compras y costo real:** flete y aduana prorrateados, costo promedio ponderado, historial de costos.
- **Precios y venta:** F13 (precio aprobado tras el costo), IVA e IT versionados, margen mínimo por producto, categoría y global, venta por teclado, cotizaciones, anulación y devolución, cierre de caja y reporte del día.
- **Seguridad y administración:** login con JWT y refresh rotativo, 2FA TOTP para ADMIN, roles y permisos editables desde la interfaz, usuarios, auditoría visible sin costos ni secretos, cabeceras de seguridad, idempotencia contra el doble envío.
- **Operación local:** respaldos programados y verificados, `pnpm estado`, logs con rotación.
- **Cinco oleadas de calidad** (carreras cruzadas entre operaciones, mutación, recorrido de todas las rutas con permisos, accesibilidad con axe, rendimiento con 50.000 productos).

Lo que **no** está o no se cumple (`docs/cierre-plan.md` tiene la lista por criterio):

1. **Estaciones compartidas y PIN por vendedor (D-06, ADR-018):** el esquema existe (migración 0003), pero la verificación del PIN y las rutas de estaciones **no se construyeron**. Hoy cada vendedor usa su propia sesión.
2. **CRM** (clientes, vehículos del cliente, historial): fuera de la rama; solo existe el permiso `cliente.gestionar`.
3. **Rendimiento:** dos búsquedas con 50.000 productos superan 300 ms de p95: excepción aceptada en ADR-038.
4. **La fórmula de margen** (lectura A) sigue sin validación del contador.
5. **Sin piloto, sin CI en GitHub para esta rama, sin Docker ni Render verificados**, sin penetración externa, sin alertas si falla un respaldo.

## Qué tenemos hoy

| Activo | Qué contiene | Estado |
| --- | --- | --- |
| `CLAUDE.md`, `PLAN.md`, `FLUJOS.md`, `PLAN_DE_TRABAJO.md` | Contexto, fases, flujos y decisiones del dueño D-01…D-09 | Vigentes; los `[SUPUESTO]` siguen sin confirmar (ver `docs/cuestionario-dueno.md`) |
| `apps/api` | API NestJS por módulos: `access`, `audit-view`, `auth`, `catalog`, `catalog-import`, `inventory`, `purchases`, `pricing`, `sales`, `transfers`, `settings`, `system-status`, `health` | Funcional, 33 migraciones (`0000_foundation` a `0032_stock_list_indexes`) |
| `apps/web` | SPA React con 20 carpetas de pantallas: inicio, búsqueda, mostrador, venta, cotización, stock, compra, transferencias, importación, producto, caja, anulación y devolución, configuración, usuarios y roles, atributos, auditoría, login y 2FA | Funcional; axe limpio en 16 pantallas de trabajo |
| `packages/db`, `packages/shared` | Esquema Drizzle y migraciones SQL; costeo, permisos y esquemas zod compartidos | Funcional |
| `docs/adr/` | 38 números; ver `docs/adr/README.md` | 003, 008, 011, 012 y 013 se escribieron después del código; 038 documenta la excepción de rendimiento |
| `docs/manuales/`, `docs/runbooks/`, `docs/glosario.md` | Manuales del administrador y del vendedor, runbook de operación y glosario | Escritos en la Oleada 6; falta validarlos con usuarios reales |
| `docs/despliegue.md`, `render.yaml`, `apps/api/Dockerfile` | Un solo origen en Render (la API sirve la web) | Sin probar contra Render ni con Docker |
| `docs/cierre-plan.md`, `docs/cuestionario-dueno.md` | Criterios de aceptación de `PLAN.md` contrastados con los informes; preguntas pendientes para el dueño | Oleada 6 |

## Cobertura de las notas del dueño

| Requisito de la libreta | Estado en la rama | Lectura de la nota |
| --- | --- | --- |
| 2 perfiles: Admin y Empleado | Hecho: roles y permisos granulares editables desde la interfaz; ADMIN con 2FA | Segura |
| Multisucursales con inventario central | Hecho: sucursales, stock por sucursal, transferencias con tránsito y diferencias | Segura (D-03) |
| CRM | **No construido** | Incierta: falta definir qué significa |
| Facturación física | Parcial: la venta guarda el número de factura física (`physical_invoice_number`); se imprime la cotización, pero no se encontró un comprobante interno de la venta | Segura |
| Plazo de 1 mes | No se cumplió: el trabajo va de 2026-10-25 a 2026-12-07 y falta el piloto | Segura |
| Buscador multicódigo (interno, OEM, proveedor, compatibilidad) | Hecho; la compatibilidad se carga desde la plantilla de Excel [SUPUESTO] autorizado por el responsable, sin confirmar con el dueño | Probable |
| Ubicación física exacta obligatoria | Hecho (una zona por producto y sucursal, D-07) | Segura |
| Equivalencias e intercambiabilidad | Hecho: sin stock, el buscador muestra equivalentes con stock | Probable |
| Costo real con costos de ingreso | Hecho | Confirmada (D-08) |
| Venta rápida con alerta de margen | Hecho; fórmula [SUPUESTO] lectura A | Confirmada (D-08) |

## Decisiones

Del dueño, el 2026-10-25 (`PLAN_DE_TRABAJO.md` §1):

- **D-01** Los datos de productos aún no existen; llegan por importación.
- **D-02** Con internet está bien: offline fuera del MVP.
- **D-03** Hay almacén central y sucursales.
- **D-04** IVA + IT, 16 % en total. Falta confirmar la base de cálculo. (El piloto usa IVA 13 % e IT 3 % editables: `docs/decisiones-piloto.md`.)
- **D-05** El dueño fija precio y margen después de conocer el costo de importación. Margen mínimo global, por tipo de producto o por producto (producto > categoría > global).
- **D-06** Varios vendedores pueden compartir una PC: estaciones con PIN por vendedor (**sin construir**).
- **D-07** Una sola zona de estante por producto y sucursal, salvo reubicación.
- **D-08** Se confirma la lectura de costo real y de venta con alerta de margen.
- **D-09** "Haz el trabajo bien, no importa quién": el calendario va por escenarios.

Técnicas (detalle en `docs/adr/`):

- Monolito modular, sin microservicios (ADR-001). Stack: TypeScript, NestJS con Fastify, PostgreSQL 17, Drizzle, React y Vite (ADR-002).
- Stock calculado desde un kardex inmutable, nunca editado a mano (ADR-003, ADR-016).
- Atributos configurables con JSONB y un catálogo validado (ADR-011, ADR-034).
- Búsqueda en PostgreSQL (ADR-012); excepción de rendimiento en ADR-038.
- Transferencias con tránsito y resolución de diferencias (ADR-017, el de transferencias).
- Idempotencia con `Idempotency-Key` (ADR-008).
- Permisos granulares (RBAC) editables desde la interfaz.
- Sin facturación fiscal; solo un campo `numero_factura_fisica` por venta.
- Margen = (precio × (1 − cargas) − costo real) / precio [SUPUESTO: lectura A].
- Productos en `PRECIO_PENDIENTE` hasta que el dueño apruebe su precio (F13).
- Tablas en inglés en el código; nombres conceptuales en español en `CLAUDE.md` §6 (ADR-014).

Decisiones y supuestos tomados sin el dueño durante el desarrollo autónomo: `docs/decisiones-pendientes.md` y `docs/decisiones-piloto.md`.

## Hitos (`PLAN_DE_TRABAJO.md` §4), a 2026-12-08

La numeración de hitos es la del plan original; el trabajo real siguió oleadas (`docs/informes/oleada-*.md`).

| Hito | Contenido | Estado |
| --- | --- | --- |
| 0 | Cerrar la Fase 0A | Cerrado (2026-10-26) |
| 1 | Documentos alineados con D-01…D-09 | Cerrado (2026-10-26) |
| 2 | Fase 0B: seguridad de base, estaciones y PIN | Hecho en login, JWT, 2FA, roles, auditoría, guard que deniega por defecto y respaldos. **Estaciones y PIN: sin construir.** La purga de `login_attempt` y `mfa_attempt` a los 90 días no consta en el código |
| 3 | Sistema de diseño y cascarón de la web | Hecho (ADR-010, ADR-030) |
| 4 | Catálogo, importador y buscador | Hecho; p95 < 300 ms con 50.000 productos con dos excepciones (ADR-038) |
| 5 | Inventario, compras y costo real | Hecho, incluidas las transferencias |
| 6 | Precios (F13), margen y venta rápida | Hecho; la fórmula no la validó el contador |
| 7 | Puesta en marcha y piloto | **No iniciado**: hay respaldos, monitoreo local y manuales, pero ni piloto ni despliegue |

## Oleadas de trabajo (2026-12-03 a 2026-12-08)

| Oleada | Qué entregó | Informe |
| --- | --- | --- |
| 1 | Brechas conocidas: `POST /productos` rechaza precio bajo el margen mínimo, la diferencia de caja la calcula solo la API, cuatro reglas del negocio en `organization_setting` | `docs/informes/oleada-1.md` |
| 2 | Transferencias entre sucursales (migración 0030, permisos `transferencia.*`, pantalla, ADR-017) | `oleada-2.md` |
| 3 | Diferencias de transferencia, usuarios y roles solo ADMIN, auditoría visible, atributos del admin | `oleada-3.md` |
| 4 | PostgreSQL 17 sin Docker, `single-origin` 2 de 2, respaldos programados, monitoreo, despliegue revisado | `oleada-4.md` |
| 5 | Idempotencia, carreras cruzadas, mutación, recorrido de rutas, cabeceras, 50.000 productos, accesibilidad | `oleada-5.md` |
| 5b | Rendimiento corregido (la medición estaba inflada por el perfilador), `facets=none\|only`, mutación de servicios con base de datos, formato | `oleada-5b.md` |
| 6 | Cierre: documentación, manuales, cierre del plan, cuestionario al dueño, repetición de sobrevivientes de mutación | `avance-desarrollo.md`, `docs/cierre-plan.md` |

Regresión final de la Oleada 5b (serial, PostgreSQL 16, un worker): tipos, lint, formato, integración de la API (523 pruebas y 2 omitidas), integración de `packages/db`, `test:scripts`, E2E completo (27 y 2 omitidas), `single-origin` (28 y 1 omitida) y `demo:ensayo`, todo en verde. `pnpm test` (unitarias) se repitió aparte tras un timeout de arranque de workers en la web: 6 + 578 + 608 pruebas, en verde. Esa corrida **no** incluye lo hecho después en la Oleada 6.

## Qué falta

| Área | Qué falta | Lo desbloquea |
| --- | --- | --- |
| Decisiones | Base de cálculo del 16 % y venta sin factura | Contador |
| Decisiones | Costos de importación y su prorrateo; precio único o por sucursal; mayorista/minorista; crédito; las preguntas de `docs/cuestionario-dueno.md` | Dueño |
| Datos | Primer lote de productos con costo; formato real de ubicación; conteo físico inicial | Dueño y equipo de tienda |
| Código | Estaciones y PIN (D-06); CRM; aviso de margen por línea al comprar; purga de `login_attempt`, `mfa_attempt` e `idempotency_key` | Claude Code, tras decisión del dueño |
| Verificación | Docker, Render, `postgres:17-alpine`, CI en GitHub para esta rama (`docs/despliegue.md`, «Lo que no se pudo verificar») | Una persona con Docker y cuenta de Render |
| Rendimiento | Dos búsquedas > 300 ms (ADR-038); PostgreSQL 17 sin medir tras la 5b; lista de stock con filtros no revisada tras la 5b en todas sus combinaciones | Piloto con datos reales |
| Calidad | Sobrevivientes de mutación sin clasificar (stock, transferencias, usuarios, web); lector de pantalla real y navegadores distintos de Edge | Claude Code y un tester |
| Operación | Alertas si falla un respaldo; reinstalar las tareas programadas desde la carpeta principal al fusionar (`scripts\tareas\instalar.ps1`); restos en la PC (bases `sisrep_test_*`, `E:\pg17`, `E:\wt-mut`) | Responsable |
| Piloto | Acta del dueño, prueba de penetración externa y escaneo dinámico (nivel 2 de exposición), una semana sin discrepancias de stock | Dueño y responsable |

## Preguntas abiertas

Detalle en `PLAN.md` §1 y en `docs/cuestionario-dueno.md`. Bloquean la fórmula y el piloto:

- [ ] Contador: ¿el 16 % va sobre el precio de venta (lectura A) o sumado al costo (lectura B)? ¿Todas las ventas llevan factura? ¿El IVA de compras es crédito fiscal?
- [ ] Venta sin factura: ¿se aplican igual IVA e IT en el margen?
- [ ] ¿Precio único para todas las sucursales? ¿Mayorista y minorista? ¿Crédito o cotizaciones?
- [ ] ¿Se construyen las estaciones con PIN (D-06) antes del piloto, o cada vendedor usa su sesión?
- [ ] ¿Qué significa «CRM»?

## Historial de la Fase 0 (2026-10-26 a 2026-11-09)

La Fase 0A (monorepo, CI, Compose, migraciones base, base de la API, seed, hash argon2id) y la 0B hasta 0B.6 (login, JWT, refresh rotativo, retraso por cuenta, cambio y reset de contraseña, 2FA, guard que deniega por defecto, barrido de campos de costo y margen, roles provisionales) se fusionaron en `main` con CI verde en GitHub, según la versión anterior de este archivo. El estado de 0B.7 a 0B.11 no se revisó paso a paso al reescribirlo; lo comprobable está en la tabla de hitos. El plan original de 0B y el alcance congelado del 2026-11-08 están en el historial de este archivo (`git log -- ESTADO.md`).

## Condiciones de exposición (enmienda del 2026-11-08, vigentes)

Ningún nivel se abre sin el anterior. **No se verificó cuáles se cumplen hoy**: esta rama nunca se subió ni se desplegó.

- **Base, para cualquier entorno fuera de un desarrollo local:** 0B.3b, 0B.4 y 0B.5 fusionados (2FA de ADMIN, cambio y reset de contraseña, retraso por cuenta); R-02 de `docs/seguridad/modelo-amenazas.md` revisado.
- **Nivel 1, staging privado** (VPN o lista de IP, solo datos de prueba): 0B.6 fusionado; llaves `MFA_ENCRYPTION_KEY` y `MFA_RECOVERY_HMAC_KEY` respaldadas aparte de la base y verificadas (ADR-025); **TLS** en el proxy (sin HTTPS la cookie `__Secure-sisrep_rt` se descarta y la sesión muere a los 10 minutos).
- **Nivel 2, exposición pública o datos reales:** además, HSTS y cabeceras de seguridad, CORS limitado a `AUTH_ALLOWED_ORIGINS`, imagen multietapa sin dependencias de desarrollo y usuario no root, límite de verificaciones concurrentes de contraseña (R-03), respaldos con restauración probada, **purga de `login_attempt` y `mfa_attempt` a los 90 días antes de cargar datos reales**, tests IDOR en el CI, escaneo dinámico (ZAP u otro) con hallazgos altos corregidos, acta del dueño el primer día del piloto y **prueba de penetración externa** antes de abrir las demás sucursales y a más tardar 60 días después del primer día [SUPUESTO].

Variables de entorno de la API en producción (la configuración se valida al arrancar): `NODE_ENV=production`, `JWT_PRIVATE_KEY` y `JWT_KEY_ID`, las cuatro `MFA_*`, `AUTH_ALLOWED_ORIGINS` (origen HTTPS exacto), `TRUST_PROXY` (la IP exacta del proxy, o `hops:N` detrás de un balanceador sin IP publicada como el de Render, `docs/despliegue.md`). Retención de `login_attempt` y `mfa_attempt`: 90 días. Monitoreo: cada línea del log con el evento `auth.mfa_failures_accumulated` debería notificar a una persona (R-04); sin eso, el riesgo residual es medio.

## Recordatorios con fecha

| Fecha | Qué hacer | Dónde |
| --- | --- | --- |
| 30/11/2026 (vencida) | Venció la excepción de glob y minimatch: revisar si se actualizó o se justificó de nuevo (no consta) | `osv-scanner.toml` |
| 31/01/2027 | Vence la excepción de esbuild (GHSA-67mh-4wv8-2f99) | `osv-scanner.toml` |

## Riesgos y mitigaciones

| Riesgo | Probabilidad | Mitigación |
| --- | --- | --- |
| Fórmula de margen mal definida (lectura A o B) | Alta | El contador valida casos numéricos; cargas configurables y versionadas |
| Los datos todavía no existen | Alta | Importador sólido (50.000 filas), plantilla de Excel |
| Inventario inicial inexacto | Alta | Conteo físico con costo unitario por sucursal antes del piloto |
| El alcance crece sin control | Alta | Todo lo nuevo va al backlog salvo decisión del dueño |
| Se despliega por primera vez sin haber probado Docker ni Render | Alta | `docs/despliegue.md`: comandos exactos y orden; probar con una base de prueba |
| Una sola persona conoce el sistema | Media | ADR, manuales, runbook, `CLAUDE.md` |
| Sin PIN, la venta queda a nombre de quien tiene la sesión | Media | Cada vendedor con su propio usuario hasta construir D-06 |
| Una sola zona por producto no refleja la realidad | Media | Reubicación auditada; «zona de desborde» en backlog |
| Los vendedores no registran movimientos | Media | Venta por teclado, auditoría y piloto acompañado |

## Próximos pasos

- [ ] Que el dueño responda `docs/cuestionario-dueno.md`.
- [ ] Llevar al contador la pregunta de la base del 16 %, con el ejemplo numérico (156,25 frente a 145,00 Bs).
- [ ] Decidir si las estaciones con PIN entran antes del piloto.
- [ ] Subir la rama y ver el CI de GitHub (nunca corrió sobre esta rama).
- [ ] Construir la imagen de Docker y probar `render.yaml` con una base de prueba.
- [ ] Cargar el primer lote real de productos con costo y hacer el conteo inicial.
- [ ] Piloto en una sucursal, con manual de 2 páginas y capacitación.
