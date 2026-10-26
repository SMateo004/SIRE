# Realismo de alcance

> **Revisión 2026-10-25.** Cambios aplicados en `CLAUDE.md`, `PLAN.md`, `FLUJOS.md` y `ESTADO.md`, que mandan sobre este documento:
> - El MVP es web para navegador de PC. PWA, Capacitor, escáner por cámara y layouts móviles quedan fuera del MVP; lo que este documento diga sobre eso pasa a "después del MVP".
> - Resueltos: A-01 (precedencia), A-02/B-06 (una sola máquina de transferencia), A-05 (ubicación en el kardex), A-08 (`compra.recepcionar` / `compra.registrar_costo`) y C-01 (stock inicial con costo unitario).
> - E-01/E-02: margen adoptado como [SUPUESTO]; falta confirmarlo con el dueño.
>
> Efecto en la estimación: salen del MVP los ítems 52 (PWA) y 53 (responsive móvil), unos 2 a 3,5 días-persona menos en el alcance recortado. El lector USB (54) se mantiene. La conclusión de §1 no cambia.
>
> El resto del documento no se reescribió.

Fecha: 2026-10-25. Usa los IDs de `docs/inventario-implementacion.md` y de `docs/auditoria-flujos.md`.

## 1. Respuesta corta

**No cabe.** El MVP con seguridad sofisticada, UI de lujo y PWA **no entra en ~30 días con una persona**, y tampoco con el recorte que propongo abajo [probable, rozando lo seguro].

- **Alcance completo** (todo el inventario, sin offline): **≈ 104 a 180 días-persona**.
- **Recortado** (sin tocar las reglas de `CLAUDE.md` §3): **≈ 89 a 149 días-persona**.
- **Lo que hay en 30 días calendario**: con una persona, unos 22 días hábiles (26 si se trabaja sábado).

**La brecha es de 4 a 7 veces** [probable]. Con dos personas tampoco cierra: hay dependencias en serie (kardex → compras → ventas), datos que dependen del dueño y una semana de piloto que no se comprime. El orden de magnitud es [probable]; las cifras exactas son [especulando] y hay que calibrarlas con la velocidad real de la Fase 0 (§6).

Hay que ser claro con el dueño: la libreta dice "1 mes", y ese mes alcanza para **fundaciones + buscador de consulta**, no para vender con el sistema.

## 2. Supuestos de la estimación

- Las cifras son **días-persona de un desarrollador senior full-stack trabajando con Claude Code**. Incluyen los tests unitarios y de integración del propio ítem, la revisión del diff y la corrección de errores. Sin asistencia de IA, multiplicar por 1,5 a 2 [especulando].
- **No incluyen** esperas por respuestas del dueño, reescrituras por requisitos cambiados ni el trabajo del equipo de tienda (conteo físico, curaduría de datos).
- Los rangos son anchos a propósito: cuando un ítem depende de una pregunta E-xx abierta, el extremo alto cubre la respuesta más cara razonable.
- El cuello de botella no es teclear código. Es **revisar, probar en el hardware real y en la tienda, y conseguir los datos** [probable].

## 3. Estimación por ítem

Unidad: días-persona. "Recortado" = la propuesta de §4. Un "0" significa que pasa a una versión posterior.

### G1. Fundaciones (Fase 0)

| # | Ítem (IDs) | Completo | Recortado |
|---|---|---|---|
| 1 | Monorepo, lint, Docker, CI (OPS-01, CI-01) | 1–1,5 | 1–1,5 |
| 2 | Esquema base y migraciones 0001–0007 | 1–1,5 | 1–1,5 |
| 3 | Auth núcleo: login argon2id, JWT, refresh rotativo con detección de reutilización, sesiones, bloqueo (AUTH-01..06, 08, 09, 11) | 2–3 | 2–3 |
| 4 | 2FA TOTP + recuperación (AUTH-07) | 1–1,5 | 1–1,5 |
| 5 | PIN + elevación de un solo uso (AUTH-10) | 0,5–1 | 0,5–1 |
| 6 | RBAC que deniega por defecto, alcance por sucursal, usuarios y roles (RBAC-01..04, USR-01..03) | 1,5–2,5 | 1,5–2,5 |
| 7 | Filtrado de campos de costo/margen + barrido de fuga (RBAC-05) | 1–1,5 | 1–1,5 |
| 8 | RLS en PostgreSQL (SEC-06) | 1,5–3 | **0** → v1.1 |
| 9 | Auditoría inmutable en la misma transacción (AUD-01, AUD-02) | 1–1,5 | 1–1,5 |
| 10 | Idempotencia + UUIDv7 (IDEM-01, IDEM-02) | 0,5–1 | 0,5–1 |
| 11 | Seeds deterministas 5.000 / 50.000 (SEED-01..04) | 1–2 | 1–2 |
| 12 | Rate limiting, cabeceras, validación, redacción de logs (SEC-07..10, OBS-01) | 0,5–1 | 0,5–1 |
| | **Subtotal G1** | **12,5–21** | **11–18** |

### G2. Catálogo y buscador (Fase 1)

| # | Ítem | Completo | Recortado |
|---|---|---|---|
| 13 | Productos, códigos normalizados, categorías, marcas, precio auditado (CAT-01..03, CAT-05) | 2–3 | 2–3 |
| 14 | Atributos configurables JSONB + formulario y filtros dinámicos (CAT-04) | 3–5 | 3–5 |
| 15 | Vehículos + compatibilidad (VEH-01, COMP-01) | 1,5–3 | 1–2 (mínimo) |
| 16 | Equivalencias canónicas (EQV-01) | 1–1,5 | 1–1,5 |
| 17 | Motor de búsqueda en PostgreSQL (BUS-01..06) | 3–5 | 3–5 |
| 18 | Tuning y benchmark p95 < 300 ms con 50.000 productos (BUS-07) | 1–2 | 1–2 |
| 19 | Importador con validación en seco y transacción única (CAT-06) | 2–3 | 2–3 |
| 20 | Reversión por lote (CAT-07) | 1–2 | **0** → v1.1 |
| 21 | UI de búsqueda de mostrador + ficha | 2–3 | 2–3 |
| 22 | UI de administración del catálogo | 2,5–4 | 2–3 |
| | **Subtotal G2** | **19–31,5** | **17–27,5** |

### G3. Inventario (Fase 2)

| # | Ítem | Completo | Recortado |
|---|---|---|---|
| 23 | Ubicaciones + EN_TRÁNSITO (SUC-02) | 0,5–1 | 0,5–1 |
| 24 | Kardex, saldos, `StockService`, concurrencia, kardex consultable (INV-01..04, INV-10) | 3–4 | 3–4 |
| 25 | Inventario inicial con costo (INV-05) | 1–1,5 | 1–1,5 |
| 26 | Ajustes con motivo (INV-06) | 1–1,5 | 1–1,5 |
| 27 | Aprobación de ajustes sobre umbral (INV-07) | 0,5–1 | **0** → v1.1 |
| 28 | Sesiones de conteo físico (INV-09) | 2–3 | **0** → v1.1 |
| 29 | Transferencias + incidencias + bandeja (TRF-01..03) | 3–5 | 2–3 (simplificada) |
| 30 | Reubicación (INV-08) | 0,5–1 | 0,5–1 |
| 31 | UI de inventario y transferencias | 3–4,5 | 2,5–3,5 |
| | **Subtotal G3** | **14,5–22,5** | **10,5–15,5** |

### G4. Compras y costo real (Fase 3)

| # | Ítem | Completo | Recortado |
|---|---|---|---|
| 32 | Proveedores (PRV-01) | 0,5–1 | 0,5–1 |
| 33 | Tipo de cambio (FX-01) | 0,5 | 0,5 |
| 34 | Compra, costos adicionales, prorrateo al centavo, costo promedio (CMP-01..04) | 3–4,5 | 3–4,5 |
| 35 | Anulación de compra (CMP-05) | 1–1,5 | 1–1,5 |
| 36 | UI de compras + vista previa del costo real | 2–3 | 2–3 |
| | **Subtotal G4** | **7–10,5** | **7–10,5** |

### G5. Venta, margen, anulación y devolución (Fase 4)

| # | Ítem | Completo | Recortado |
|---|---|---|---|
| 37 | Venta idempotente, snapshot de costo, numeración, factura física (VTA-01, 02, 07) | 2–3 | 2–3 |
| 38 | Margen + autorización + descuentos (VTA-03, VTA-04) | 1,5–2,5 | 1,5–2,5 |
| 39 | Pagos y métodos (VTA-05, CFG-02) | 0,5–1,5 | 0,5–1,5 |
| 40 | Anulación + devolución (VTA-08, VTA-09) | 2–3 | 2–3 |
| 41 | Comprobante e impresión (VTA-06, MOB-05) | 1–2 | 1–2 |
| 42 | UI del POS por teclado + iteración con vendedores hasta < 30 s | 3–5 | 3–5 |
| | **Subtotal G5** | **10–17** | **10–17** |

### G6. UI de acceso y administración

| # | Ítem | Completo | Recortado |
|---|---|---|---|
| 43 | Login, 2FA, sucursal, sesiones | 1,5–2,5 | 1,5–2,5 |
| 44 | Usuarios, matriz de roles, sucursales, configuración, asistente inicial | 2,5–4 | 2–3 |
| 45 | Visor de auditoría (AUD-03) | 1–2 | 0,5–1 (sin exportar) |
| 46 | Doble aprobación de permisos (RBAC-06) | 1–1,5 | **0** → v1.1 |
| | **Subtotal G6** | **6–10** | **4–6,5** |

### G7. Frontend transversal ("lujo")

| # | Ítem | Completo | Recortado |
|---|---|---|---|
| 47 | Sistema de diseño: tokens, claro/oscuro, unos 20 componentes (FE-02, FE-03) | 4–7 | 3–4 (sobrio, con los mismos tokens) |
| 48 | Shell, capa de datos, estados vacío/carga/error, formato es-BO (FE-01, 04, 09) | 2–3 | 2–3 |
| 49 | Paleta de comandos y atajos (FE-05) | 1–2 | 1–1,5 |
| 50 | Animaciones con presupuesto, reduced-motion, modo mostrador (FE-06) | 2–4 | 0,5–1 (solo transiciones CSS) |
| 51 | Accesibilidad AA + presupuesto de rendimiento en CI (FE-07, FE-08) | 1,5–3 | 1–2 |
| | **Subtotal G7** | **10,5–19** | **7,5–11,5** |

### G8. Móvil

| # | Ítem | Completo | Recortado |
|---|---|---|---|
| 52 | PWA instalable (MOB-01) | 1–2 | 1–1,5 |
| 53 | Responsive mobile-first (MOB-02) | 2–3 | 1–2 (búsqueda, stock y recepción) |
| 54 | Abstracción de escáner + lector USB (MOB-03) | 0,5–1 | 0,5–1 |
| 55 | Escáner por cámara (MOB-03) | 1,5–2,5 | **0** → v1.1 |
| 56 | Almacenamiento local (MOB-04) | 0,5–1 | 0,5–1 |
| | **Subtotal G8** | **5,5–9,5** | **3–5,5** |
| — | *Offline real (MOB-06), aparte* | *10–20* | *fuera; decisión E-25* |

### G9. Seguridad operativa

| # | Ítem | Completo | Recortado |
|---|---|---|---|
| 58 | Modelo de amenazas STRIDE (SEC-16, SEC-17) | 1–1,5 | 1–1,5 |
| 59 | Backups cifrados + restauración probada (SEC-12, SEC-13) | 1,5–2,5 | 1,5–2,5 |
| 60 | Secretos, auditoría de dependencias, gitleaks, Trivy (SEC-14, SEC-15) | 0,5–1 | 0,5–1 |
| 61 | Hardening + DAST con ZAP (SEC-18) | 1,5–2,5 | 1–2 |
| | **Subtotal G9** | **4,5–7,5** | **4–7** |
| — | *Pentest externo* | *tercero: 3–5 días calendario + costo* | *antes de abrir a todas las sucursales* |

### G10. Calidad y operación

| # | Ítem | Completo | Recortado |
|---|---|---|---|
| 63 | E2E de flujos críticos + axe (QA-07, QA-08) | 2–4 | 2–3 |
| 64 | Carga y concurrencia (QA-04, QA-06) | 1–1,5 | 1–1,5 |
| 65 | Observabilidad (OBS-02..04) | 1–2 | 1–1,5 |
| 66 | Staging, producción, despliegue y rollback (OPS-02, OPS-03, CD-01) | 1,5–2,5 | 1,5–2,5 |
| 67 | **Apoyo a la carga y limpieza de datos del dueño** (OPS-06) | 3–10 | 3–10 |
| 68 | Capacitación + manual (OPS-07) | 1–2 | 1–2 |
| 69 | Piloto acompañado de 1 semana (OPS-08) | 3–5 | 3–5 |
| 70 | Reuniones de decisión y validación con el dueño | 2–4 | 2–4 |
| | **Subtotal G10** | **14,5–31** | **14,5–29,5** |

### Totales

| | Completo | Recortado |
|---|---|---|
| **Total** | **104–179,5** | **88,5–148,5** |
| Una persona (≈ 22 días hábiles/mes) | ≈ 5–8 meses | ≈ 4–7 meses |
| Dos personas (con ~25 % de coordinación y dependencias en serie) | ≈ 3–5 meses | ≈ 2,5–4 meses |

Los ítems más inciertos son el **67 (datos)**, el **42 (POS < 30 s)** y el **17 (búsqueda)**. Los tres dependen de datos y personas reales, no de código.

## 4. Recorte propuesto

### 4.1 Lo que no se toca (CLAUDE.md §3) y cómo queda cubierto en el recorte

| Regla inviolable | Cómo se mantiene |
|---|---|
| Sin facturación electrónica; `numero_factura_fisica` | VTA-07 queda en el MVP |
| Central → sucursales solo por transferencia | TRF-01..03 quedan (simplificados: sin aprobación configurable hasta E-19) |
| Stock = kardex inmutable | INV-01..04 completos, con el invariante probado |
| Ubicación obligatoria | SUC-02, INV-01 (ubicación en cada movimiento) e INV-05 |
| Costo real con prorrateo; costo promedio | CMP-01..04 completos y probados al centavo |
| Alerta de margen y bajo margen con permiso | VTA-03 + AUTH-10 completos |
| Anulación y devolución por movimiento inverso | VTA-08, VTA-09 completos |
| Admin configura atributos y permisos sin código | CAT-04 y RBAC-02 completos |
| Auditoría total | AUD-01, AUD-02 completos; el visor básico queda (sin exportar) |
| BOB + USD de referencia | FX-01 queda |

La seguridad de **fundación** tampoco se recorta: argon2id, refresh rotativo, 2FA, RBAC que deniega por defecto, filtrado de costos, auditoría, backups con restauración probada y CSP/HSTS. Agregarla después cuesta más que hacerla ahora [probable].

### 4.2 Lo que pasa a v1.1 (mes siguiente al piloto)

- RLS en PostgreSQL (con una sola organización aporta poco; el filtro por `organizacion_id` sí queda).
- Reversión de importación por lote. En el MVP el importador es todo-o-nada.
- Sesiones de conteo físico. El conteo inicial se carga con el importador (INV-05).
- Aprobación de ajustes sobre un umbral, salvo que el dueño la exija (E-21).
- Doble aprobación de cambios de permisos.
- Escáner por cámara. En el MVP solo lector USB, con la abstracción ya lista.
- **Lujo visual**: animaciones de entrada escalonada, microinteracciones elaboradas y pulido visual fino. En el MVP queda un sistema de diseño **sobrio pero completo en tokens**: claro/oscuro, componentes accesibles y transiciones CSS de ≤ 150 ms. Como el lujo se agrega sobre los mismos tokens, no hay que rehacer nada.
- Responsive completo de las pantallas de administración (en el MVP, admin solo en escritorio).
- Exportar auditoría; CRM; reportes; costos adicionales posteriores a la compra (salvo que E-10 lo haga indispensable).

### 4.3 v2

Offline real (si E-25 lo justifica), notificaciones push, empaquetado con Capacitor, hash encadenado de auditoría, passkeys, motor de búsqueda dedicado (solo si las métricas lo piden), pentest externo y luego periódico.

### 4.4 Entregas recomendadas (una persona)

| Entrega | Contenido | Esfuerzo (recortado) | Calendario aprox. | Valor para el dueño |
|---|---|---|---|---|
| **Hito día 30** | G1 sin PIN ni idempotencia + ítems 13, 17, 19, 21 + base del sistema de diseño + staging | ≈ 23–35 días-persona | Día 30 **solo si la velocidad está en el extremo optimista** [probable] | Demo con su catálogo real: encuentra por cualquier código y muestra la ubicación. Uso interno. |
| **R1: Buscador en mostrador** | + atributos, vehículos, equivalencias, PWA, UI de admin del catálogo, producción con backups | ≈ +15–25 | Mes 2 | Los vendedores consultan con el sistema (las ventas siguen en papel). Sin stock: no hay kardex que se pueda corromper. |
| **R2: Piloto en 1 sucursal** | G3 + G4 + G5 + resto de G6–G10 | ≈ +50–90 | Mes 4–6 | Se vende con el sistema en una sucursal, con stock confiable. |
| **R3: Todas las sucursales + v1.1** | Despliegue por sucursal + §4.2 | ≈ +20–35 | Mes 5–7 | Operación completa. |

¿Por qué R1 no muestra stock? [probable] Mientras las ventas sigan fuera del sistema, cualquier número de stock dejaría de coincidir con la realidad a los pocos días y rompería la confianza de los vendedores. Es mejor no mostrar stock que mostrar uno falso. En R1 la ubicación se registra como dato del producto por sucursal; R2 la convierte en ubicación del stock.

## 5. Decisiones del dueño que, si se retrasan, mueven la fecha

| Decisión | Se necesita antes de | Si se retrasa | Si la respuesta agrega alcance |
|---|---|---|---|
| **E-38** Quién programa, quién prueba y presupuesto (tuya) | Hoy | Define todo el calendario de §3 | — |
| **E-25** ¿Offline? | Fin de la Fase 0 | Riesgo de rehacer la sincronización; mitigado en parte con IDEM-02 | **+10 a 20 días-persona** y riesgo alto de conflictos de stock |
| **E-35** Datos actuales (Excel o lo que haya) | Inicio de la Fase 1 | El buscador solo se puede validar con datos sintéticos; **cada semana de retraso es una semana más hasta el Hito 30** | Datos muy sucios: el ítem 67 va al extremo alto (10 días) |
| **E-05** ¿Almacén central físico? | Esquema de la Fase 2 | Bloquea compras y transferencias | ±1–2 días |
| **E-06** ¿Varias ubicaciones por producto en una sucursal? | Esquema de la Fase 2 | Bloquea el kardex: la Fase 2 no arranca | +1–2 días si la respuesta es "sí" |
| **E-30** Listas de precio | Esquema de la Fase 1 | Se rehace `producto` y el margen | +2–4 días |
| **E-24** ¿Mostrador compartido? | Auth de la Fase 0 | Se rehace el modelo de sesión | +1–2 días (AUTH-12) |
| **E-10** Prorrateo; ¿costos que llegan después? | Fase 3 | Bloquea CMP-02 | +2–4 días si los costos posteriores entran al MVP |
| **E-01 / E-02** Definición de margen e impuestos | Fase 4 | Bloquea VTA-03 | 0 (solo cambia la fórmula) |
| **E-13 / E-14** Medios de pago; ¿crédito? | Fase 4 | Bloquea el cobro | Crédito: **+5 a 10 días** (clientes, saldos, abonos) |
| **E-31** ¿Cierre de caja? ¿Cotizaciones? | Fase 4 | — | Caja: +3–6; cotizaciones/reservas: +3–5 |
| **E-15 / E-16 / E-17 / E-18** Política de devolución y anulación | Fase 4 | Bloquea VTA-08 y VTA-09 | Saldo a favor (nota de crédito): +2–3 |
| **E-26** Hardware (lector, impresora) | Fase 4 | El comprobante y el POS no se pueden probar de verdad | Impresión ESC/POS directa: +1–3 |
| **E-08** ¿Hay costo del inventario actual? | Piloto | Sin costo, la alerta de margen no sirve el día 1 | Si no hay costos: decidir un costo provisional y avisar que las alertas no son confiables hasta la primera compra |

Regla práctica: **cada semana que la semana 0 se demora, la entrega del piloto se demora una semana** [seguro]. Las Fases 1, 3 y 4 dependen de esas respuestas, y la Fase 0 es la única que avanza sin ellas.

## 6. Cómo saber pronto si esta estimación está mal

- La Fase 0 recortada está estimada en **11 a 18 días-persona**. Si se termina en menos de 10 días hábiles cumpliendo **todos** sus criterios, hay que bajar el resto de la estimación en esa proporción. Si toma más de 18, la fecha del piloto se va al extremo alto.
- La velocidad se mide contra criterios de aceptación cumplidos, no contra líneas escritas.
- La estimación se recalibra al final de la Fase 0 y de la Fase 1, y se actualiza este documento.
