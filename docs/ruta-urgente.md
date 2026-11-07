# Ruta urgente: piloto en una sola ubicación

> **Estado: PROPUESTA, pendiente de aprobación.** Fecha: 2026-11-07. Hasta que se apruebe, este documento no cambia nada: valen `CLAUDE.md` > `PLAN.md` > `FLUJOS.md` > `ESTADO.md` > `PLAN_DE_TRABAJO.md`. Las enmiendas de §8 se harían en un PR solo de documentos, después de tu aprobación.
> Marcas: [seguro] [probable] [especulando]. [SUPUESTO] = mío, falta confirmar. [DUEÑO] / [CONTADOR] = decisión que les toca.
> "Una sola ubicación" se lee como **una sola sucursal (tienda)**, no como una sola zona de estante. La zona única por producto (D-07) sigue igual.

## 1. Punto de partida

Base: `PLAN_DE_TRABAJO.md` §4 (hitos 0–7) y `docs/alcance-realista.md` (estimación por ítem).

| Qué | Dónde está hoy | Cuenta para este plan |
|---|---|---|
| HITOS 0 y 1 | Cerrados y en `main` | Hecho |
| 0A.0–0A.5 (monorepo, CI, migraciones 0000–0002, base de la API, seed, `create-admin`, argon2id) | `main` (PR #4, #6) | Hecho |
| 0B.0–0B.3 (ADR de seguridad, RBAC por alcance, 49 permisos, `workstation`, auditoría, login, JWT, refresh rotativo, sesiones) | `main` (PR #8, #12) | Hecho |
| 0B.3b (retraso por cuenta, ADR-023) | PR #15 en borrador | Falta fusionar |
| 0B.4 (cambio y reset de contraseña) y 0B.5 (2FA TOTP, códigos de recuperación, paso reciente), más el reloj inyectable de ADR-023, tests sin secretos literales, `check:secrets` con hook pre-push, el anexo de llaves de ADR-025 y la **corrección de R-04** (contadores propios del 2FA: TOTP con tope escalonado y códigos de recuperación con 5 fallos por hora) | Rama `fase-0/0b-4` **subida al remoto el 2026-11-07, sin PR**, con la corrección de R-04 incluida; CI de GitHub lanzado a mano sobre la rama | Falta PR y fusión, **solo cuando lo indiques** |
| 0B.6–0B.11 | Sin iniciar | Ver HITO 2 |
| HITOS 3–7 | Sin iniciar | Ver §3 |

Esquema existente que este plan **no** toca ni borra: `workstation`, `workstation_user`, `user_pin` (0003), `branch.is_central` con una sola central por organización, `idempotency_key`, y los permisos `transferencia.*`, `estacion.gestionar`, `cliente.gestionar`, `reporte.ver`, `venta.devolver`.

## 2. Regla del recorte

**Se mantienen:** kardex inmutable, ubicación obligatoria, costo real, permisos con costos ocultos, auditoría, 2FA de ADMIN, respaldos con restauración probada, HTTPS y cabeceras, búsqueda multicódigo, compras con costo, precio aprobado (F13) y alerta de margen.

**Se posponen:** transferencias, PIN y estaciones, CRM, reportes, cotizaciones, mayorista y minorista, devolución parcial y acabado visual de lujo.

**Ítems que la regla no nombra.** Los clasifico yo y necesitan tu visto bueno:

| Ítem | Propuesta | Por qué |
|---|---|---|
| Atributos configurables por el admin | Se mantiene | Es regla de `CLAUDE.md` §3 ("Admin configura") |
| Importador Excel/CSV (productos y stock con costo) | Se mantiene | D-01: es el único camino de carga |
| Equivalencias simétricas | Se mantiene | Punto 3 de la libreta y §7 del buscador |
| Vehículos y compatibilidad | Se mantiene **mínima**: tablas, carga por importador y búsqueda por vehículo; sin pantalla de edición | Es parte del buscador multicódigo, pero la libreta no está confirmada en este punto |
| Anulación de venta y devolución **total** | Se mantienen | Regla de §3 |
| Anulación de compra | Se mantiene | Única forma de corregir una compra inmutable |
| Ajustes y reubicación | Se mantienen | Sin ellos la ubicación obligatoria y el kardex no se pueden corregir |
| Conteo físico inicial (por importador) | Se mantiene | Prerrequisito del piloto; las sesiones de conteo siguen en v1.1 |
| Tipo de cambio USD | Se mantiene | Regla de §3 (BOB + USD de referencia) |
| Idempotencia (ADR-008) | Se mantiene | Barata y evita ventas duplicadas por doble clic |
| Visor de auditoría básico | Se mantiene | Sin él la auditoría no sirve en el piloto |
| Modelo de amenazas STRIDE v0 | Se mantiene, reducido | El piloto queda expuesto a internet |
| Crédito a clientes y cierre de caja | Se posponen **[PENDIENTE DEL DUEÑO, DP-3]** | Pregunta abierta; si hay efectivo, el cierre de caja es casi seguro [probable] (+3–6 días) |

Tres posposiciones quedan **pendientes de decisión del dueño** aunque estén en la regla o en esta tabla: la tienda piloto (DP-1), el PIN (DP-2) y crédito, cierre de caja y cotizaciones (DP-3). Ver §10.
| Modo oscuro, paleta de comandos completa | Se posponen con el lujo | Quedan los tokens; solo atajos del POS |

## 3. Por hito: qué se mantiene y qué se pospone

### HITO 2 — Seguridad de base

| Se mantiene | Se pospone |
|---|---|
| Cerrar 0B.3b, 0B.4 y 0B.5 (2FA de ADMIN) | **0B.8 Estaciones y PIN** |
| 0B.6 Guard RBAC, permisos por sucursal y organización, usuarios y roles, `GET /audit-events` | El pool de verificación de PIN de 0B.9 (queda solo el de contraseñas) |
| 0B.7 Filtrado de costos y márgenes en los serializadores + barrido de fuga | |
| 0B.9 CSP, HSTS, CORS, rate limit global, `FSTWRN004`, Docker multietapa sin dependencias de desarrollo, usuario no root, semáforo de verificación | |
| 0B.10 Backups cifrados, **restauración probada**, purga de `login_attempt` y `mfa_attempt` a 90 días | |
| 0B.11 STRIDE v0 reducido, **con F-1 y F-2** (alcance y riesgos que quedan fuera: §9.2) | |

Puerta nueva: empleado sin `producto.ver_costo` no recibe costos en ninguna respuesta (test); restauración probada. Sale de la puerta: "PIN bloquea tras 5 fallos".

### HITO 3 — Sistema de diseño y cascarón web (sobrio)

| Se mantiene | Se pospone |
|---|---|
| Tokens semánticos (color, tipografía, espacio, radio, **movimiento**) en un solo lugar | Modo oscuro |
| Componentes base accesibles (AA, foco visible, teclado completo) | Animaciones de entrada, microinteracciones, pulido visual fino |
| Shell, capa de datos, estados vacío/carga/error, formato es-BO | Paleta de comandos completa |
| Pantallas de login, 2FA, cambio de contraseña, usuarios, roles, configuración | |
| Atajos de teclado del POS | |
| Visor de auditoría básico (sin exportar) | |

Puerta: ninguna animación en el flujo de venta medido (se cumple por construcción: duración de movimiento = 0 en mostrador).

### HITO 4 — Catálogo, importador y buscador

| Se mantiene | Se pospone |
|---|---|
| Productos, categorías, marcas, proveedores, códigos INTERNO/OEM/PROVEEDOR/EAN normalizados | Reversión de importación por lote (ya estaba en v1.1) |
| Atributos configurables (JSONB + catálogo validado) | Pantalla de edición de vehículos y compatibilidad |
| Vehículos y compatibilidad mínimos (ver §2) | Botón "Solicitar transferencia" en el resultado |
| Equivalencias simétricas | |
| Importador de productos: validar en seco → reporte por fila → confirmar → aplicar todo o nada | |
| **Plantilla de Excel entregada al dueño al empezar este hito** | |
| Buscador (`pg_trgm` + `unaccent` + códigos normalizados), seed de 50.000, benchmark p95 < 300 ms | |
| UI de búsqueda de mostrador y de administración del catálogo | |

El producto **no** lleva columna de precio (ver mayorista y minorista en §4).

### HITO 5 — Inventario, compras y costo real

| Se mantiene | Se pospone |
|---|---|
| Ubicaciones, `product_branch` con zona única, EN_TRÁNSITO creada por el sistema en cada sucursal | **Transferencias** (máquina de estados, bandeja, incidencias, UI) |
| Kardex inmutable con ubicación y costo en cada movimiento, saldos derivados, test del invariante, concurrencia (último ítem) | Aprobación de ajustes sobre umbral, sesiones de conteo (ya en v1.1) |
| Stock inicial por importador con costo y ubicación obligatorios | |
| Ajustes con motivo y permiso; `REUBICACION` con `stock.reubicar` | |
| Idempotencia de mutaciones de stock | |
| Compras: recepción (`compra.recepcionar`, sin costos) y registro de costos (`compra.registrar_costo`), costos adicionales, prorrateo al centavo, costo promedio ponderado, historial, anulación | |
| Tipo de cambio USD → BOB | |

### HITO 6 — Precios, margen y venta rápida

| Se mantiene | Se pospone |
|---|---|
| `tax_rule` versionada (IVA + IT, 16 %), fórmula en un solo servicio de precios | **PIN del vendedor** al confirmar la venta |
| Política de margen producto > categoría > global | **Devolución parcial** |
| F13: lista de precios sugeridos, ajuste y aprobación por lote, `PRECIO_PENDIENTE` / `VENDIBLE`, historial (`precio.editar`) | **Cotizaciones** |
| POS por teclado, alerta de margen en vivo, venta bajo margen solo con permiso (`venta.bajo_margen`), snapshot de costo, cargas y margen | **Mayorista y minorista** (un solo precio) |
| Medios de pago, número interno, comprobante interno, `numero_factura_fisica` | **CRM** (venta sin cliente) |
| Anulación (`venta.anular`) y devolución total (`venta.devolver`) con movimiento inverso y ubicación de reposición | Crédito y cierre de caja (si el dueño lo acepta) |

Autorización bajo margen sin PIN: la venta queda en BORRADOR marcada "requiere autorización"; un usuario con `venta.bajo_margen` la autoriza desde **su propia sesión** y el vendedor la confirma. Queda auditado quién, cuándo y por qué. Así el admin no escribe su contraseña en la PC del mostrador. Coste: +0,5–1 día [especulando]. Reserva de stock y vencimiento: §9.1.

PIN, mayorista, crédito, cierre de caja y cotizaciones: posposición **pendiente del dueño** (DP-2 y DP-3, §10).

### HITO 7 — Puesta en marcha

| Se mantiene | Se pospone |
|---|---|
| Staging y producción con **HTTPS**, despliegue y rollback | **Reportes** (ya en v1.1; mientras tanto, la lista de ventas del día dentro del POS) |
| Observabilidad básica, que **notifica `auth.mfa_failures_accumulated`** del log de errores (R-04, `ESTADO.md`); E2E de flujos críticos, prueba de carga y concurrencia, ZAP | Despliegue en las demás sucursales |
| Apoyo a la carga de datos del dueño y conteo físico inicial con costo | |
| Capacitación y manual de 2 páginas (una sucursal). El manual incluye la **regla de verificación por otro canal**: antes de resetear la contraseña o el 2FA de alguien, el admin confirma el pedido por un canal distinto del que lo recibió (en persona, o llamando al número que ya tiene registrado, nunca al que da quien pide) y anota cómo lo verificó en el motivo del reset (F-9, §9.2) | |
| Piloto de una semana | |

## 4. Ítems pospuestos: qué se rompe y qué dejar preparado hoy

| Ítem | Qué se rompe si se activa después sin preparar | Qué dejar preparado hoy (y en qué hito) |
|---|---|---|
| **Transferencias** | Una segunda sucursal no puede recibir mercadería de la central sin transferencias (§3 lo exige). Si el kardex o el `StockService` asumen una sola sucursal, hay que reescribir saldos, bloqueos y consultas. Los saldos EN_TRÁNSITO no tendrían dónde vivir. | H5: `branch_id` en toda consulta y bloqueo de stock, nunca una sucursal implícita; EN_TRÁNSITO creada en cada sucursal desde el alta; tipos de movimiento de transferencia ya reservados en el enum; movimiento con referencia genérica (tipo + id de documento); bloqueo de filas en orden fijo (producto, sucursal) para que una operación de dos sucursales no se interbloquee; test del invariante corrido con las 3 sucursales del seed. Los permisos `transferencia.*` ya existen. |
| **PIN y estaciones** | Las ventas pasadas quedarían atribuidas a la sesión, sin estación. Si la confirmación de venta no tiene un paso de autorización separado, meter el PIN cambia el contrato del endpoint y la pantalla del POS. | H6: la venta guarda `seller_user_id`, `session_user_id` y `workstation_id` (nulo en el piloto); la confirmación recibe un objeto `authorization` con `method` (`SESSION` hoy; `PIN` después); el registro de autorización bajo margen guarda método y autorizador. H2: el semáforo de 0B.9 parametrizado por tipo de verificación. Las tablas `workstation`, `workstation_user` y `user_pin` se quedan como están. |
| **CRM** | El historial de compras por cliente empieza el día que se active; no se puede reconstruir hacia atrás. | H6: `sale.customer_id` nulo desde la primera migración de ventas. Nada más: no crear tablas de cliente ahora. |
| **Reportes** | Si la venta no congela costo, cargas, margen, precio, sucursal y vendedor, los reportes de margen no se pueden calcular sobre el pasado. | H5/H6: snapshot completo por línea de venta y costo unitario en cada movimiento (ya son reglas). Índices por fecha y sucursal en `sale` y en el kardex. |
| **Cotizaciones** | Una cotización con reserva cambia el stock disponible. Si el buscador y el POS leen el saldo directo, hay que tocar ambos. La numeración de documentos se duplica. | H5: el `StockService` expone `onHand()` y `available()` por separado (hoy iguales). H6: tabla de secuencias por tipo de documento y sucursal, para que la cotización tenga su propia numeración. |
| **Mayorista y minorista** | Si el precio es una columna de `product`, hay que rehacer F13, el historial de precios, la línea de venta y quizá la política de margen. | H4: `product` sin columna de precio. H6: precio en tabla propia (producto, lista de precios, sucursal nula = todas, vigencia) con una sola lista "GENERAL"; `price_history`, el lote de F13 y la línea de venta llevan `price_list_id`. Sirve también si el precio termina siendo por sucursal. +0,5–1 día. |
| **Devolución parcial** | Si la devolución total se modela como un estado de la venta (DEVUELTA), la parcial obliga a cambiar el modelo y reinterpretar ventas viejas. Sin precio neto por línea, un descuento global no se puede repartir al devolver una parte. | H6: devolución como documento propio con ítems y cantidad (`sale_return` + `sale_return_item`), validación `devuelto ≤ vendido − ya devuelto` en el backend; `sale.status` sigue COMPLETADA \| ANULADA; descuento global prorrateado y guardado por línea. En el piloto la UI ofrece solo "devolver todo". |
| **Acabado visual de lujo** | Colores o duraciones fijos en los componentes obligan a recorrerlos todos para agregar modo oscuro o animaciones. | H3: solo tokens semánticos (ningún color ni duración literal en componentes, regla de lint); tokens de movimiento con valor 0 en mostrador; respetar `prefers-reduced-motion` desde ya. |

## 5. Orden de PR y ruta crítica

| # | PR | Hito | Depende de |
|---|---|---|---|
| 1 | Fusionar #15 (0B.3b) — **solo cuando lo indiques** | 2 | — |
| 2 | Abrir PR de 0B.4 + 0B.5 desde `fase-0/0b-4` (ya subida) y fusionar — **solo cuando lo indiques** | 2 | 1 |
| 3 | Documentos: enmiendas de §8 + ADR-026 "Piloto en una sucursal" | — | Tu aprobación |
| 4 | 0B.6 Guard RBAC, usuarios, roles, `GET /audit-events` | 2 | 2 |
| 5 | 0B.7 Filtrado de campos sensibles | 2 | 4 |
| 6 | 0B.9 Cabeceras, CORS, rate limit, Docker multietapa, semáforo | 2 | 2 |
| 7 | 0B.10 Backups y restauración + 0B.11 STRIDE v0 | 2 | 6 |
| 8 | Web: tokens, componentes, shell, login y 2FA | 3 | 2 |
| 9 | Web: usuarios, roles, configuración, visor de auditoría | 3 | 4, 8 |
| 10 | Esquema de catálogo (productos, códigos, categorías, marcas, proveedores, atributos, vehículos, compatibilidad, equivalencias) | 4 | 5 |
| 11 | Importador de productos + **plantilla de Excel al dueño** | 4 | 10 |
| 12 | Buscador + seed de 50.000 + benchmark | 4 | 10 |
| 13 | UI de búsqueda y de administración del catálogo | 4 | 8, 12 |
| 14 | Ubicaciones, `product_branch`, kardex, saldos, EN_TRÁNSITO, `StockService`, idempotencia | 5 | 10 |
| 15 | Stock inicial por importador, ajustes, reubicación, UI de inventario | 5 | 11, 14 |
| 16 | Compras, costos adicionales, prorrateo, promedio, tipo de cambio, anulación, UI | 5 | 14 |
| 17 | `tax_rule`, política de margen, servicio de precios, tabla de precios, F13 | 6 | 16 |
| 18 | Venta: POS, snapshot, autorización bajo margen, pagos, comprobante, secuencias | 6 | 17 |
| 19 | Anulación y devolución total | 6 | 18 |
| 20 | Staging/producción HTTPS, observabilidad, E2E, carga, ZAP | 7 | 7, 19 |
| — | Conteo físico inicial, capacitación y semana de piloto (no son PR) | 7 | 20 + datos del dueño |

Los PR 6, 7, 8 y 9 pueden correr en paralelo con 4–5 si hay dos personas; con una, van intercalados.

**Ruta crítica** [probable]:

```
PR 2 → 4 → 5 → 10 → 14 → 16 → 17 → 18 → 19 → 20 → conteo inicial → piloto
                   └→ 11 (plantilla) ··· datos del dueño ··┘
```

Dos esperas externas están en la ruta: los **datos del dueño** (productos con costo y conteo físico con costo, D-01) y la **respuesta del contador** antes de cerrar el HITO 6. Cada semana que se atrasen los datos atrasa el piloto una semana [seguro].

## 6. Esfuerzo restante por hito

Días-persona de una persona senior con Claude Code, con tests y revisión (mismos supuestos que `docs/alcance-realista.md` §2). Solo trabajo **pendiente desde hoy**.

| Hito | Contenido | Días-persona |
|---|---|---|
| 2 | Cerrar 0B.3b–0B.5 (0,5–1,5), 0B.6 (1,5–2,5), 0B.7 (1–1,5), 0B.9 (1–1,5), 0B.10 (1,5–2,5), 0B.11 con F-1 y F-2 (1–1,5) | **6,5 – 11** |
| 3 | Tokens y componentes (2,5–3,5), shell (2–3), atajos POS (0,5–1), accesibilidad (0,5–1,5), login/2FA (1,5–2,5), admin (1,5–2,5), visor de auditoría (0,5–1) | **9 – 15** |
| 4 | Productos y códigos (2–3), atributos (3–5), vehículos mínimos (1–1,5), equivalencias (1–1,5), buscador (3–5), benchmark (1–2), importador (2–3), UI búsqueda (2–3), UI catálogo (2–3), proveedores (0,5–1), seed (0,5–1) | **18 – 29** |
| 5 | Ubicaciones (0,5–1), kardex y concurrencia (3–4), stock inicial (1–1,5), ajustes (1–1,5), reubicación (0,5–1), UI inventario (1,5–2,5), tipo de cambio (0,5), compras y prorrateo (3–4,5), anulación de compra (1–1,5), UI compras (2–3), idempotencia (0,5–1), preparativos §4 (0,5) | **15 – 22,5** |
| 6 | `tax_rule` (0,5–1), política de margen (1–1,5), F13 (2–3,5), tabla de precios (0,5–1), venta y snapshot (2–3), margen y autorización (1,5–2,5), pagos (0,5–1,5), anulación y devolución total (1,5–2,5), comprobante (1–2), POS < 30 s (3–5) | **13,5 – 23,5** |
| 7 | Secretos y Trivy (0,5–1), ZAP (1–2), E2E (1,5–2,5), carga (1–1,5), observabilidad (1–1,5), despliegue HTTPS (1,5–2,5), datos del dueño (3–10), capacitación (0,5–1,5), piloto (3–5), reuniones (2–4) | **15 – 31,5** |
| **Total** | | **≈ 77 – 133** |

Con una persona (≈ 22 días hábiles por mes): **≈ 3,5 a 6 meses** hasta el fin del piloto [especulando]. Con dos: ≈ 2,5 a 4 meses, porque la ruta crítica es en serie.

Comparación [especulando]: el plan anterior (95–160) menos lo ya hecho (≈ 9–12) deja ≈ 83–148. El recorte ahorra ≈ 6–15 días directos (PIN y estaciones 1,5–2,5; transferencias 3–4; lujo 1,5–2,5; devolución parcial 0,5; capacitación multisucursal) y evita ≈ 5–9 más que cotizaciones y mayorista habrían sumado si el dueño los pedía. **No resuelve el plazo de un mes**: lo único que lo acercaría es recortar reglas de §3, y eso no lo propongo.

Calibrar al cerrar el HITO 2: si 0B.6–0B.11 toman más de 11 días, el total va al extremo alto.

## 7. Decisiones que bloquean cada hito

"Bloquea la puerta" = se puede construir antes, pero el hito no se cierra sin la respuesta.

| Hito | Bloquea | Quién | Qué se construye antes de tenerla |
|---|---|---|---|
| 2 | Nada bloquea. Dónde se guardan los backups fuera del servidor (bloquea la puerta) | Dueño | Backups cifrados con destino configurable y restauración probada en local |
| 3 | Nada bloquea | — | Todo |
| 4 | ¿Hay códigos OEM, de proveedor, compatibilidades y equivalencias? ¿Se confirma la compatibilidad de la libreta? | Dueño | Todo el esquema y el buscador con datos sintéticos; la compatibilidad mínima se puede dejar vacía |
| 4 | Primer lote real de productos (D-01) | Dueño | Importador y plantilla; benchmark con 50.000 sintéticos |
| 5 | **DP-1 [PENDIENTE DEL DUEÑO]: ¿qué tienda es el piloto y es la central?** Si no es la central y recibe mercadería de ella durante el piloto, las transferencias no se pueden posponer (§8) | Dueño | Todo el kardex, que no asume una sucursal |
| 5 | Costos de importación y regla de prorrateo (valor, peso, unidad) | Dueño | Compras, recepción, promedio ponderado y prorrateo por valor y por unidad; la puerta exige un caso real del dueño |
| 5 | Método de costeo (promedio ponderado o último costo) | Dueño | Promedio ponderado, como dice `CLAUDE.md` §3 |
| 5 | Formato real de ubicación (tres ejemplos); quién recepciona y quién registra costos, y en qué orden | Dueño | Motor de ubicaciones y permisos separados; la UI se ajusta después |
| 6 | Base del 16 % (lectura A o B), venta sin factura, crédito fiscal de compras | **Contador** | Todo: `tax_rule`, motor de margen y F13 con la lectura A [SUPUESTO]; la puerta exige casos numéricos validados |
| 6 | Confirmar que el piloto va con **un solo precio** | Dueño | Todo, con la tabla de precios de §4 |
| 6 | **DP-3 [PENDIENTE DEL DUEÑO]:** posponer crédito, cierre de caja y cotizaciones | Dueño | Todo lo demás del HITO 6 |
| 6 | **DP-2 [PENDIENTE DEL DUEÑO]: aceptar que el piloto va sin PIN** (sesión por vendedor), lo que cambia D-06 durante el piloto | Dueño | Todo |
| 6 | Vencimiento de la autorización bajo margen y si debe reservar stock (§9.1) | Dueño | Todo, con 15 min sin reserva [SUPUESTO] |
| 6 | Quién vende bajo margen; medios de pago; formato del comprobante; plazo de devolución y cómo se maneja hoy | Dueño | POS con valores por defecto configurables |
| 6 | Lector de código de barras e impresora | Dueño | POS; el lector USB entra como teclado |
| 6 | Umbral de desvío de costo de F13 | Dueño | F13 con umbral configurable y valor provisional |
| 7 | Conteo físico inicial con costo unitario; fecha del piloto; quién capacita; dominio y hosting | Dueño | Despliegue en staging y E2E |

## 8. Verificación contra `CLAUDE.md` §3 y enmiendas

### 8.1 Reglas de §3

| Regla | ¿El recorte la viola? | Cómo queda |
|---|---|---|
| Sin facturación electrónica; `numero_factura_fisica` | No | Se mantiene en el HITO 6 |
| Central → sucursales solo por transferencias registradas | **No, con una condición** | Con una sola sucursal en el sistema no hay movimientos entre sucursales y nadie edita saldos. Pero si la tienda piloto **no es la central** y recibe mercadería de la central durante el piloto, esa entrada solo puede registrarse como transferencia: registrarla como compra o ajuste violaría la regla. **Condición [PENDIENTE DEL DUEÑO, DP-1]:** el piloto corre en la central, o en una sucursal que durante el piloto solo recibe compras directas. Si ninguna se cumple, las transferencias vuelven al recorte (+3–4 días). |
| Stock = suma de movimientos (kardex) inmutable | No | Se mantiene completo |
| Ubicación obligatoria, una por producto y sucursal, `REUBICACION` | No | Se mantiene completo |
| Stock inicial con costo | No | Se mantiene completo |
| Costo real con prorrateo; promedio ponderado (confirmar) | No | Se mantiene completo |
| Alerta de margen; bajo margen con permiso ("rol o PIN de admin") | No | Queda la vía "rol" (`venta.bajo_margen`); la vía "PIN de admin" se pospone. La regla admite cualquiera de las dos, así que no hay que enmendarla. |
| Margen mínimo producto > categoría > global | No | Se mantiene |
| Cargas tributarias versionadas; snapshot por línea; fórmula en un solo servicio | No | Se mantiene; la fórmula sigue como [SUPUESTO] |
| Precio aprobado; `PRECIO_PENDIENTE` no se vende | No | Se mantiene (F13 completo) |
| Anulaciones y devoluciones por movimiento inverso, motivo, permiso; reposición en sucursal y ubicación indicadas | No | La regla no exige devolución parcial. Se mantiene la total con el modelo por cantidad. |
| Admin configura (atributos y permisos sin código) | No | Se mantiene (ver §2) |
| Auditoría total | No | Se mantiene, con visor básico |
| BOB + USD de referencia | No | Se mantiene el tipo de cambio |

**Conclusión:** el recorte no viola ninguna regla de §3 **siempre que se cumpla la condición de la tienda piloto**. No propongo enmendar ninguna regla de §3. La regla de transferencias necesita solo una nota aclaratoria (abajo).

### 8.2 Enmiendas necesarias (fuera de §3, salvo la nota)

**No aplicadas.** Se aplican en un PR solo de documentos cuando termine tu revisión y con tu aprobación explícita. Las que dependen de DP-1, DP-2 o DP-3 (§10) esperan además la respuesta del dueño.

| Documento | Qué dice hoy | Enmienda propuesta |
|---|---|---|
| `CLAUDE.md` §3, transferencias | "El stock se mueve solo mediante transferencias registradas" | **Nota, no cambio:** "En el piloto de una sucursal no hay transferencias; la tienda piloto es la central o solo recibe compras directas (ADR-026)." |
| `CLAUDE.md` §4, estaciones [DUEÑO, D-06] | Cada venta se confirma con el PIN del vendedor | **Enmienda que necesita al dueño [PENDIENTE, DP-2]:** "Diferido al post-piloto. En el piloto cada vendedor opera con su propia sesión y la venta queda a nombre de esa sesión." Riesgo: si un vendedor vende en la sesión de otro, la auditoría queda mal (lo que ADR-018 quería evitar). Mitigación: bloqueo por inactividad corto y "cambiar de usuario" en un atajo. |
| `CLAUDE.md` §6 | `producto (… precio_base …)` | Precio en tabla propia por lista de precios (§4), con una sola lista en el MVP |
| `CLAUDE.md` §9 | Fuera del MVP | Agregar: cotizaciones, mayorista/minorista, devolución parcial, crédito y cierre de caja (si el dueño lo confirma) |
| `PLAN.md` §2 | MVP con transferencias, estaciones con PIN, devoluciones | MVP = piloto en una sucursal; transferencias, PIN y devolución parcial pasan a "R3 / v1.1" |
| `PLAN.md` Fase 0, 2 y 4 | Criterios de PIN, de transferencias y "venta a nombre del vendedor del PIN" | Moverlos a v1.1; en la Fase 4, "venta a nombre del usuario de la sesión" |
| `PLAN.md` §1 | Preguntas abiertas | Agregar las dos nuevas de §7 (tienda piloto; piloto sin PIN) |
| `PLAN_DE_TRABAJO.md` HITOS 2, 5, 6 | PIN en la puerta del HITO 2; transferencias en el 5; PIN en el 6 | Remitir a este documento |
| `FLUJOS.md` F1.5, F4.3, F6, F7.6, F8, F12 | PIN, botón de transferencia, transferencias, confirmación con PIN, devolución parcial, gestión de estaciones | Marcar "post-piloto" sin borrar el flujo |
| `ESTADO.md` | Plan de 0B con 0B.8 | 0B.8 diferido; hitos y calendario según §6 |
| `docs/adr/` | ADR-016 y ADR-018 aceptados | **No se editan.** ADR-026 nuevo: piloto en una sucursal, qué se difiere, qué se deja preparado y la condición de la tienda piloto |

## 9. Preguntas abiertas respondidas

### 9.1 Venta bajo margen pendiente de autorización: ¿reserva stock? ¿Y si nadie la autoriza?

**Propuesta: no reserva stock** [SUPUESTO, confirma el dueño].

- Una venta en BORRADOR no genera movimientos de kardex, así que no toca el saldo. Reservar exigiría el stock "disponible" separado del "en mano", que es justamente el mecanismo de cotizaciones que se pospone.
- La confirmación vuelve a verificar el stock con bloqueo de fila, como ya dice `FLUJOS.md` F7: si otra venta se llevó la última unidad mientras se esperaba, la confirmación falla con un error claro y la autorización queda sin usar. No hay venta parcial silenciosa.
- Riesgo aceptado: con una sola sucursal y pocos vendedores, que otra venta gane la última unidad durante la espera es poco frecuente [probable]. Si el dueño quiere reserva, se agrega sobre `available()` (§4, cotizaciones): +1–2 días [especulando].

**Cómo se modela, sin cambiar los estados de la venta** (`CLAUDE.md` §6: COMPLETADA | ANULADA; BORRADOR antes):

- La solicitud es un registro propio, `sale_margin_authorization`: PENDIENTE → APROBADA | RECHAZADA | VENCIDA, y APROBADA → USADA al confirmar.
- **La autorización queda atada a cuatro cosas**: el precio de cada línea, la cantidad de cada línea, el conjunto exacto de líneas (ni una más, ni una menos) y el usuario que autoriza. Se guarda una huella de las líneas (producto, cantidad, precio unitario, descuento) junto con el id del autorizador.
- Al confirmar, el servidor recalcula la huella de la venta: si cambió el precio o la cantidad de una línea, o se agregó o quitó una, la autorización deja de valer y hay que pedirla de nuevo. Si el autorizador perdió `venta.bajo_margen` o fue desactivado entre la aprobación y la confirmación, tampoco vale.
- Es de un solo uso, ligada a la venta, y guarda solicitante, autorizador, motivo y fechas. Cada transición va a la auditoría. Quien pide la autorización no puede autorizarse a sí mismo por esta vía.
- Si el vendedor ya tiene `venta.bajo_margen`, confirma directo con motivo obligatorio, sin solicitud.

**Si nadie la autoriza:**

1. La solicitud **vence** a los 15 minutos [SUPUESTO; configurable, el plazo lo fija el dueño] y pasa a VENCIDA. Un rechazo pide motivo.
2. La venta sigue en BORRADOR. El vendedor puede subir el precio hasta el mínimo y confirmar sin autorización, pedir otra autorización, o descartar el borrador.
3. Descartar un borrador no borra nada auditable: el borrador no tiene movimientos, y la solicitud y su vencimiento quedan en la auditoría.
4. Los borradores sin actividad se descartan solos al cierre del día [SUPUESTO]. Ninguno queda "colgado" ni bloquea stock.
5. Hasta que llegue el visor completo, el admin ve las solicitudes pendientes en una bandeja simple dentro del POS. Sin notificaciones push (v2).

### 9.2 Modelo de amenazas reducido: qué cubre y qué riesgos altos quedan fuera

**Qué cubre el modelo reducido (0B.11, 1–1,5 días):**

- R-01 a R-04 de `docs/seguridad/modelo-amenazas.md`, cerrados con los controles de 0B.9 y la corrección de R-04. R-04 queda con riesgo residual **medio** hasta que el monitoreo del HITO 7 notifique `auth.mfa_failures_accumulated`.
- Una tabla STRIDE de tres fronteras del piloto: internet → proxy → API (login, sesiones, 2FA, RBAC, filtrado de costos), API → base, y backups con las llaves del 2FA (anexo de ADR-025).
- **F-1 y F-2 (incluidos, 2026-11-07)**, porque el recorte los empeora. Cada uno con amenaza, control y cómo se comprueba: test donde se pueda, revisión manual donde no.

**Riesgos altos del piloto** (impacto alto). F-1 y F-2 están dentro del reducido; F-3 a F-9 quedan fuera, sin modelar ni tener test propio:

| # | Riesgo | Por qué es alto | Qué lo frena hoy sin estar modelado | Cuándo entra |
|---|---|---|---|---|
| F-1 | **Venta atribuida al vendedor equivocado** en una PC compartida (sesión de otro abierta) | Sin PIN (DP-2) es el caso normal, no un ataque: la auditoría de ventas queda mal sin que nadie lo note | Bloqueo por inactividad y atajo "cambiar de usuario" (§8.2) | **Dentro del reducido** (+0,25 día): es consecuencia directa del recorte |
| F-2 | **Abuso interno con permisos legítimos**: ajustes falsos para sacar mercadería, ventas bajo margen a cómplices, anulaciones y devoluciones simuladas | Es la pérdida más común en un comercio [probable]. La auditoría lo registra, pero nadie lo detecta sin reportes ni doble aprobación (ambos pospuestos) | Auditoría inmutable, permisos separados, motivo obligatorio, visor básico | **Dentro del reducido** (+0,25 día), con una revisión semanal manual del visor durante el piloto |
| F-3 | **Servidor o cuenta del proveedor de hosting comprometidos** (SSH, panel, variables de entorno con las llaves JWT y del 2FA) | Da la base completa, las llaves y la posibilidad de alterar la auditoría | Docker sin root y sin dependencias de desarrollo (0B.9); llaves fuera del repo; backups aparte | STRIDE completo (post-piloto); hardening del VPS en el HITO 7 |
| F-4 | **Alteración de la auditoría por quien tiene acceso directo a la base** | Con acceso a PostgreSQL, la auditoría "inmutable" se puede reescribir sin rastro; el hash encadenado está en v2 | ADR-007: `app_rw` sin UPDATE, DELETE ni TRUNCATE sobre `audit_event`, más un trigger que los rechaza; quien tenga `app_owner` sí puede desactivarlo | v2 (hash encadenado) |
| F-5 | **Cuenta de GitHub o CI comprometida** (código malicioso que llega a producción) | Un commit o una acción alterada se despliega con todos los permisos | gitleaks en CI y pre-push, `minimumReleaseAge` de 14 días, osv-scanner | STRIDE completo; exigir 2FA en GitHub y protección de `main` es barato y conviene hacerlo antes del piloto |
| F-6 | **Dependencias o imágenes maliciosas** (cadena de suministro) | Corre dentro de la API con acceso a la base | osv-scanner, `minimumReleaseAge`, lockfile; Trivy en el HITO 7 | HITO 7 (Trivy) y STRIDE completo |
| F-7 | **Archivos de importación maliciosos** (Excel con fórmulas que se ejecutan al reexportar, bombas zip, filas gigantes) | El importador es el camino principal de carga (D-01) y procesa archivos de terceros (proveedores) | Validación en seco y transacción todo o nada (HITO 4) | Agregar límites de tamaño y de filas y neutralizar fórmulas en el HITO 4; no necesita el STRIDE completo |
| F-8 | **Caída del servicio** por un ataque volumétrico o por el proveedor, sin plan de continuidad (RTO/RPO sin definir) | Sin internet ni servidor no se vende (D-02, sin offline) | Rate limit y semáforos (0B.9) contra abusos de aplicación; backups | El dueño decide el RTO/RPO y si hace falta un plan en papel para vender si el sistema cae; STRIDE completo |
| F-9 | **Ingeniería social del reset** (alguien convence al admin de resetear contraseña o 2FA de otra cuenta) | Termina en toma de cuenta | Reset auditado, paso reciente con TOTP (ADR-025) | STRIDE completo. Mientras tanto, la **regla de verificación por otro canal** va en el manual del HITO 7 (§3) |

F-1 y F-2 los empeora directamente el recorte, por eso entran en el reducido (+0,5 día, ya sumado al HITO 2 en §6). F-3 a F-9 se anotan en `modelo-amenazas.md` como riesgos conocidos sin modelar, para que nadie los dé por cubiertos.

## 10. Decisiones pendientes del dueño

Ninguna está tomada. Hasta que el dueño responda, el plan se construye de forma que cualquiera de las dos respuestas sea barata.

| ID | Decisión | Si el dueño dice que sí | Si dice que no | Bloquea |
|---|---|---|---|---|
| **DP-1** | ¿Qué tienda es el piloto, y es la central (o solo recibe compras directas durante el piloto)? | Las transferencias quedan pospuestas | Las transferencias vuelven al recorte: +3–4 días en el HITO 5 | La condición de §8.1 y la nota de `CLAUDE.md` §3 |
| **DP-2** | ¿Acepta posponer el PIN y las estaciones (cada vendedor con su sesión durante el piloto)? Cambia D-06 mientras dure el piloto | 0B.8 queda diferido; riesgo F-1 aceptado | 0B.8 vuelve al HITO 2 y el PIN al POS: +1,5–2,5 días | La enmienda de `CLAUDE.md` §4 y la puerta del HITO 2 |
| **DP-3** | ¿Acepta posponer crédito, cierre de caja y cotizaciones? | El HITO 6 queda como en §3 | Crédito +5–10, caja +3–6, cotizaciones +3–5 días [especulando] | El cierre del HITO 6 |

## 11. Qué necesito de ti

1. Aprobar o corregir la clasificación de §2 (en especial vehículos mínimos) y las respuestas de §9.
2. Llevar DP-1, DP-2 y DP-3 al dueño.
3. Cuando termine tu revisión y con tu aprobación: PR 3 (enmiendas de §8.2 y ADR-026), solo documentos. El PR 1 (#15) y el PR 2 (0B.4 + 0B.5) esperan a que lo indiques.
