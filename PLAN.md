# PLAN.md — Plan de construcción con Claude Code

> Lee `CLAUDE.md` primero (y `FLUJOS.md` para los flujos). Este plan está pensado para ejecutarse **fase por fase**, con una sesión (o más) de Claude Code por fase. No avances de fase sin cumplir los criterios de aceptación.
>
> **Precedencia entre documentos:** `CLAUDE.md` > `PLAN.md` > `FLUJOS.md` > `ESTADO.md` > `PLAN_DE_TRABAJO.md`. Si dos documentos se contradicen, vale el que está más a la izquierda y la contradicción se anota en "Preguntas abiertas" de `PLAN.md`.

## 0. Verdades incómodas (leer antes de empezar)

1. **"Escalabilidad absoluta" no existe.** Lo que sí se puede: un monolito modular con buen modelo de datos, índices, migraciones y límites claros entre módulos. [seguro]
2. **1 mes para todo lo de la libreta es agresivo.** Alcanzable solo con el alcance del MVP de abajo y con decisiones del dueño tomadas rápido. Con seguridad sofisticada + UI de lujo es muy improbable sin recortar. [probable]
3. **El mayor riesgo no es técnico: son los datos.** Sin catálogo limpio (códigos OEM, equivalencias, compatibilidad, ubicaciones), el "mejor buscador" no sirve. Cargar y curar datos puede costar más que programar. [probable]
4. **Equivalencias y compatibilidad de vehículos no se inventan.** Hay que decidir de dónde salen (carga manual, Excel del proveedor, catálogos de pago). [seguro]
5. **Si los empleados no usan el sistema en el mostrador, el inventario se corrompe** y todo lo demás pierde valor. La UX de venta rápida pesa tanto como la arquitectura. [probable]
6. **Lujo visual vs. velocidad de mostrador:** las animaciones nunca pueden alargar el flujo de venta (ver `FLUJOS.md` §5). [seguro]

## 1. Preguntas abiertas (resolver con el dueño en la semana 0)

Respuestas del dueño del 2026-10-25: decisiones D-01…D-09 de `PLAN_DE_TRABAJO.md` §1. Una pregunta respondida queda marcada `[x]` con su decisión.

**Bloquean un hito** (`PLAN_DE_TRABAJO.md` §2):

- [ ] Contador: ¿el 16 % de IVA + IT se calcula sobre el precio de venta (lectura A) o se suma al costo (lectura B)? ¿Todas las ventas llevan factura? ¿El IVA de compras con factura es crédito fiscal? [bloquea HITO 6; reemplaza la pregunta sobre "precio sin IVA"]
- [ ] Venta sin factura: ¿se aplican igual IVA e IT en el cálculo de margen? [bloquea HITO 6]
- [ ] ¿Qué costos de importación hay (flete, aduana, arancel, otros) y cómo se reparten (por valor, peso o unidad)? [bloquea HITO 4 y 5]
- [ ] ¿El precio es único para todas las sucursales? ¿Existe precio mayorista y minorista? [bloquea HITO 6]
- [ ] ¿Se vende a crédito, hay cotizaciones o cierre de caja diario? [bloquea HITO 6]
- [ ] Un permiso de organización dado por un rol de sucursal, ¿vale? Hoy no: Vendedor tiene `producto.ver` (alcance organización) por un rol de sucursal y el guard lo deniega, aunque ADR-006 §5 se lo asigna. Decidir antes de la primera ruta de productos: contarlo en la sucursal activa o cambiar el alcance de la clave. Lo fija `organization-permission-branch-role.int.test.ts` (0B.6). [bloquea HITO 4]
- [x] ¿El empleado opera transferencias por defecto? No: Vendedor y Almacenista ven el stock de otras sucursales, pero no traen `transferencia.solicitar`, `enviar` ni `recibir`; las opera ADMIN hasta que asigne esos permisos a un rol (`CLAUDE.md` §4 y ADR-006 §5, aprobado el 2026-11-09). `FLUJOS.md` se alinea en el PR #33. Falta: E-28, que confirma o cambia estos roles provisionales.

**Resto:**

- [x] ¿Hay un almacén central físico? Sí, hay central y sucursales (D-03). Falta: ¿cuántas sucursales hoy y en 12 meses?
- [x] ¿Dónde están hoy los productos? Aún no existen datos; llegarán por importaciones (D-01). Falta: volumen estimado de SKU.
- [ ] ¿Tienen códigos OEM y de proveedor registrados? ¿Y compatibilidades/equivalencias?
- [ ] Método de costeo: ¿promedio ponderado o último costo?
- [x] Margen mínimo: ¿global, por categoría o por producto? Los tres, resueltos por especificidad: producto > categoría > global (D-05).
- [x] ¿Quién puede vender bajo el margen mínimo? Quien tenga el permiso que asigna el admin, con motivo y auditoría (decisión 10 del dueño); el interruptor nace desactivado (decisión 22, 2026-11-15). Ver `docs/decisiones-piloto.md`.
- [x] ¿Un producto puede estar en varias ubicaciones? No: una sola zona por sucursal, salvo reubicación (D-07). Falta: formato real de la ubicación (tres ejemplos).
- [ ] Comprobante interno: ¿imprimir nota de venta? ¿Formato?
- [x] ¿Hay conexión a internet estable? Con internet está bien; offline fuera del MVP (D-02).
- [ ] ¿Qué significa exactamente "CRM" para el dueño? (¿historial de clientes y vehículos, o seguimiento/marketing?)
- [x] ¿Dispositivos en mostrador? Varios vendedores pueden compartir una PC (D-06). Falta: ¿hay lector de código de barras?
- [x] Confirmar lectura de las notas manuscritas (puntos 4 y 5). Confirmadas (D-08). Falta: la parte de compatibilidad de vehículos.
- [ ] Nueva: ¿cómo se manejan anulaciones y devoluciones hoy?
- [ ] Nueva: ¿quién programa, quién prueba y cuál es el presupuesto? D-09 ("haz el trabajo bien, no importa quién") deja el calendario en escenarios hasta conocer el equipo.
- [ ] Nueva: ¿quién recepciona las compras (`compra.recepcionar`) y quién registra sus costos (`compra.registrar_costo`)? ¿En qué orden?
- [ ] Nueva: con el dueño fijando el precio después del costo (D-05), ¿qué umbral de desvío del costo promedio debe disparar la alerta de revisar precios? [SUPUESTO de F13]
- [x] ¿Existe el costo unitario de la mercadería actual? No hay datos todavía (D-01); el costo llega con la importación y es obligatorio.
- [ ] Contradicción: `CLAUDE.md` §6 pone `precio_base` y `margen_minimo` en `producto`; ADR-027 §1 (propuesto) saca el precio de esa tabla. La migración 0013 solo crea `price_status`; las dos columnas se pueden agregar en el HITO 6 si vale `CLAUDE.md`.
- [x] Contradicción resuelta: el importador acepta filas solo con OEM o proveedor, pero ADR-027 §1 exige SKU interno en todo producto. El sistema lo genera con el formato `SIS-0000001` (0013, ADR-027 §1); el dueño lo confirmó el 2026-11-15 (decisiones 13 y 19 de `docs/decisiones-piloto.md`).
- [x] Búsqueda: con 20 o más coincidencias exactas, ¿se ocultan los parciales? No: el dueño decidió mostrarlos siempre, debajo de las exactas (hasta 10), y que las facetas cuenten solo las exactas (decisiones 20 y 24, 2026-11-15; ADR-027 §8). El costo de rendimiento está medido en `docs/rendimiento-buscador.md`.
- [ ] Importador: ocho preguntas (sucursal del lote, OEM compartido en la hoja `Compatibilidad`, fila sin código interno con OEM existente, alta de vehículos, decimales del costo leído de Excel, permiso para revertir, ubicación en texto frente a la jerarquía de R-4, unidad). Cada una con su [SUPUESTO] en `docs/plan-importador.md` §2.
- [ ] Vehículos: ADR-027 §3 impide dos filas con igual marca + modelo + generación + motor, aunque cambien los años, y el importador solo trae marca, modelo y años. ¿De dónde sale la generación?
- [ ] Alta guiada de producto (docs/informes/alta-producto.md), cinco supuestos para el dueño:
  - [SUPUESTO] La ubicación se elige de la lista de zonas de la sucursal; una zona nueva solo con «Zona nueva…» (marca explícita `newZone`). No hay pantalla de zonas: sin esa opción, una sucursal sin zonas no podría dar de alta nada.
  - [SUPUESTO] El precio queda bloqueado si su margen está bajo el mínimo que aplica (propio > categoría > global), no solo bajo el propio. Al cambiar el precio después (F13) solo se avisa, no se bloquea: ¿debe bloquear también?
  - [SUPUESTO] El precio que sale de un margen objetivo se redondea a 4 decimales hacia arriba (156,25 sigue siendo 156,25). ¿Prefiere redondear al centavo o a 0,50 / 1 Bs para el mostrador?
  - [SUPUESTO] La pantalla ya no crea productos sin stock (cantidad inicial obligatoria). Sin stock entran solo por el importador o `POST /productos`. ¿Hace falta un alta «solo catálogo» en pantalla?
  - [SUPUESTO] El desglose del costo (compra, flete, aduana, otros) no se guarda: el kardex guarda el costo unitario real y la auditoría no lleva costos (ADR-007). ¿Se registra el alta como una compra para conservar el desglose?
- [x] Auditoría de flujos admin (docs/informes/flujos-admin.md), cuatro reglas decididas por el responsable el 2026-12-03:
  - Costo unitario **mayor que 0** en todo el sistema: compra, ajuste, alta en un paso, alta guiada e importador.
  - Ubicación de hasta **60 caracteres** en todo el sistema (antes 40 en catálogo y 100 en el importador).
  - Motivo de **3 letras o más** para anular, devolver, revertir un lote, reubicar y ajustar (la autorización bajo el margen conserva 1).
  - Cambiar el precio (F13) a uno bajo el margen mínimo **avisa y pide confirmar**, y queda en la auditoría; no bloquea como el alta guiada. Confirma el [SUPUESTO] del alta guiada sobre F13.
- [ ] Correcciones de la auditoría de flujos admin (docs/informes/correcciones-flujos-admin.md), tres preguntas para el dueño:
  - [SUPUESTO] El margen de un precio nuevo se calcula **por sucursal**: el costo promedio es de cada sucursal y el precio es uno para toda la organización (V-19). El aviso sale si el precio queda bajo el mínimo en **alguna** sucursal con costo. ¿Así lo quiere, o debe mirar una sola sucursal (la central)?
  - Contradicción: `CLAUDE.md` §3 dice que la devolución repone «en la sucursal y ubicación indicadas», pero D-07 da una sola ubicación por sucursal. Hoy repone en la ubicación de la línea vendida y no deja elegir. ¿Se deja así?
  - La anulación acepta ventas de cualquier fecha (la API decía «venta del día», ya corregido). ¿Debe limitarse al día de la venta, o a la caja todavía abierta?
- [ ] Reporte del día: «Costo de lo vendido» es el costo congelado de las unidades netas de las ventas del día. [SUPUESTO] Cuenta todas las devoluciones de esas ventas, también las de días posteriores, así que el reporte de un día pasado puede bajar después. Total, IVA, IT y descuento siguen sin restar devoluciones (el reintegro se ve aparte, en la caja). ¿Cómo lo quiere el dueño o el contador?
- [x] Rendimiento: ¿con qué tamaño corre el control de CI? Con 50.000 productos. Ya se mide también en la API (Oleadas 5 y 5b, `docs/informes/oleada-5b.md`): cumple p95 < 300 ms salvo dos casos aceptados como excepción conocida en ADR-038. Margen y costo de sumar stock en `docs/rendimiento-buscador.md`.

## 2. Alcance del MVP vs. después

**MVP (4 semanas):** aplicación web para navegador de PC: login + 2 roles con permisos granulares, sucursales, catálogo con atributos configurables, buscador multicódigo, ubicación física, stock central + por sucursal con kardex, transferencias, compras con costo real, cargas tributarias configurables, fijación y aprobación de precios tras la importación (F13), venta rápida con alerta de margen, estaciones compartidas con PIN por vendedor, anulaciones y devoluciones de venta, auditoría básica, importación masiva por Excel/CSV (con costo unitario cuando incluye stock). Móvil (PWA, app o Capacitor) fuera del MVP.

**v1.1 (mes 2):** CRM básico (clientes + vehículos + historial), equivalencias avanzadas, reportes (ventas, margen, rotación, stock mínimo), etiquetas/QR de ubicación.

**v2 (mes 3+):** modo offline, versión móvil (PWA o app; requiere ADR), notificaciones, integración con catálogos de pago, garantías avanzadas, evaluación de facturación electrónica, métricas de rendimiento y posible motor de búsqueda dedicado.

## 3. Fases

`PLAN_DE_TRABAJO.md` §4 ordena estas fases en hitos con puerta de salida. Correspondencia:

| Hito | Fase de este plan |
|---|---|
| HITO 0 | Cierre de la Fase 0A |
| HITO 1 | Documentos (sin fase) |
| HITO 2 | Fase 0B (seguridad de base) |
| HITO 3 | Sistema de diseño (repartido en las Fases 1 y 4) |
| HITO 4 | Fase 1 |
| HITO 5 | Fases 2 y 3 |
| HITO 6 | Fase 4 + F13 |
| HITO 7 | Fase 5 |

### Fase 0 — Fundaciones (días 1–3)
Entregables:
- Repo monorepo (`/apps/api`, `/apps/web`, `/docs`), Docker Compose con PostgreSQL, linter, formateo, CI mínimo.
- `CLAUDE.md` en la raíz; carpeta `docs/adr/`.
- Migraciones iniciales, seed de datos de prueba (≥ 5.000 productos, 3 sucursales).
- Auth (login, refresh), usuarios, roles, permisos granulares, middleware de autorización.
- Estaciones registradas y PIN por vendedor (D-06): 6 dígitos, argon2id, bloqueo tras 5 intentos.

Criterios de aceptación:
- `docker compose up` levanta todo desde cero.
- CI verde **en GitHub**, no solo en la máquina local.
- Test: empleado sin `producto.ver_costo` no recibe costos en ninguna respuesta.
- Test: el PIN se bloquea tras 5 intentos fallidos y solo vale en estaciones registradas.
- ADR-001 (monolito modular), ADR-002 (stack), ADR-003 (stock por kardex) y ADR-011 (atributos JSONB). Los tres últimos se escribieron después del código: ver `docs/adr/README.md`.

Prompt de arranque:
> Lee CLAUDE.md y PLAN.md. Ejecuta la Fase 0. Antes de escribir código, propón la estructura de carpetas y el esquema de migraciones iniciales, y espera mi confirmación.

### Fase 1 — Catálogo y buscador (días 4–10)
Entregables:
- Productos, categorías, marcas, `producto_codigo` (interno/OEM/proveedor), atributos configurables por el admin.
- Vehículos y compatibilidad; equivalencias simétricas.
- Buscador unificado (pg_trgm + unaccent + códigos normalizados) con filtros.
- Importador Excel/CSV con validación y reporte de errores. Las filas con stock exigen costo unitario y ubicación.
- UI de búsqueda en mostrador.

Criterios de aceptación:
- p95 < 300 ms con 50.000 productos de prueba.
- Buscar "0 986-AF 0143" y "0986AF0143" devuelve el mismo producto.
- Un producto sin stock muestra equivalentes con stock.
- Admin crea un atributo nuevo desde la UI y aparece en formulario y filtros sin deploy.

### Fase 2 — Inventario multisucursal (días 11–17)
Entregables:
- Ubicaciones físicas por sucursal (obligatorias) y `producto_sucursal`: una sola zona por producto y sucursal (D-07).
- Kardex inmutable con ubicación en cada movimiento; saldos derivados por (producto, sucursal, ubicación): a lo sumo una fila real con cantidad distinta de cero, más EN_TRÁNSITO; ajustes con motivo y permiso.
- Reubicación como movimiento `REUBICACION` con motivo y permiso `stock.reubicar`.
- Carga del conteo inicial con cantidad, ubicación y costo unitario por ítem.
- Inventario central → sucursales vía transferencias: SOLICITADA → ENVIADA → RECIBIDA | RECIBIDA_PARCIAL; CANCELADA solo antes de ENVIADA.
- Vista de stock por sucursal con ubicación exacta.

Criterios de aceptación:
- Tests de concurrencia: dos ventas simultáneas del último ítem → una falla limpiamente.
- Saldo = suma de movimientos (test de invariante).
- Transferencia incompleta (RECIBIDA_PARCIAL) manejada y auditada; cancelar una transferencia ENVIADA es rechazado.
- No se puede cargar stock inicial sin costo unitario.
- Un producto no puede tener dos zonas en la misma sucursal; reubicar deja un movimiento auditado.

### Fase 3 — Compras y costo real (días 18–21)
Entregables:
- Ingreso de mercadería con costos adicionales y prorrateo configurable; recepción (`compra.recepcionar`) y registro de costos (`compra.registrar_costo`) con permisos separados.
- Cálculo de costo promedio ponderado.
- Historial de costos por producto.
- Al confirmar la compra, los productos nuevos o con costo nuevo quedan en `PRECIO_PENDIENTE` hasta que el dueño apruebe su precio (F13).

Criterios de aceptación:
- Test con casos numéricos conocidos (flete + aduana prorrateados) coinciden al centavo.
- Costos visibles solo con permiso: quien solo tiene `compra.recepcionar` no recibe costos en ninguna respuesta.

### Fase 4 — Venta rápida y margen (días 22–26)
Entregables:
- Cargas tributarias configurables y versionadas (IVA + IT, D-04).
- Política de margen mínimo producto > categoría > global (D-05).
- F13: lista de precios sugeridos tras la importación, ajuste y aprobación por lote, estados `PRECIO_PENDIENTE` / `VENDIBLE`, historial de precios (`precio.editar`).
- Pantalla de venta por teclado: buscar → agregar → cobrar; cada venta confirmada con el PIN del vendedor en una estación registrada.
- Alerta de margen con margen = (precio × (1 − cargas) − costo real) / precio [SUPUESTO: lectura A]; venta bajo margen con autorización de admin (rol o PIN) registrada.
- Campo `numero_factura_fisica`; comprobante interno imprimible.
- Descuento de stock automático desde la sucursal del vendedor.
- Anulación y devolución de ventas con movimiento inverso en el kardex, motivo y permiso.

Criterios de aceptación:
- Una venta típica de 3 ítems se completa en < 30 s por teclado.
- Venta bajo margen sin permiso es rechazada; con permiso queda en auditoría.
- Costo real, cargas y margen se congelan en la venta (snapshot); cambiar una tasa no altera ventas pasadas.
- Un producto en `PRECIO_PENDIENTE` no se puede vender.
- La venta queda a nombre del vendedor del PIN, no de quien abrió la sesión de la estación.
- La fórmula de margen coincide con casos numéricos validados por el contador.
- Una devolución repone el stock exacto en la sucursal y ubicación indicadas, y una venta anulada no se puede anular dos veces.

### Fase 5 — Pulido y puesta en marcha (días 27–30)
Entregables:
- Auditoría visible para admin, respaldos automáticos + prueba de restauración.
- Capacitación corta a vendedores, manual de 2 páginas.
- Piloto en **una** sucursal antes de las demás.
- Monitoreo básico (logs, errores, uptime).

Criterios de aceptación:
- Restauración de backup probada.
- Una semana de piloto sin discrepancias de stock no explicadas.

## 4. Backlog posterior (v1.1+)

CRM (clientes, vehículos, historial, recordatorios de servicio), reportes (margen, rotación, ABC, stock mínimo/reposición), devoluciones y garantías, QR/etiquetas, versión móvil y offline, motor de búsqueda dedicado, facturación electrónica si la ley o el negocio lo exigen, multi-tenant real.

## 5. Cómo trabajar con Claude Code (reglas de sesión)

- Una fase = una rama; PRs pequeños; revisar el diff antes de aceptar.
- Pedir siempre primero el **plan** de la fase y los **tests** antes del código.
- Después de cada fase, pedir: "Revisa lo construido contra los criterios de aceptación de PLAN.md y lista lo que falta".
- Cuando se tome una decisión nueva, actualizar `CLAUDE.md` o crear un ADR en el mismo PR.
- Mantener `CLAUDE.md` bajo ~300 líneas; mover detalles a `docs/`.

## 6. Riesgos y mitigaciones

| Riesgo | Probabilidad | Mitigación |
|---|---|---|
| Catálogo sucio o incompleto | Alta | Importador con validación; empezar con los productos de mayor rotación |
| Alcance crece sin control | Alta | Todo lo nuevo va a backlog salvo decisión explícita del dueño |
| Vendedores no registran movimientos | Media | UX rápida; auditoría; piloto con acompañamiento |
| Inventario inicial inexacto | Alta | Conteo físico inicial por sucursal antes del arranque |
| Internet inestable | Baja (D-02: con internet está bien) | Offline en v2 si hace falta |
| Fórmula de margen mal definida (D-04: lectura A o B) | Alta | El contador valida casos numéricos antes del HITO 6; cargas configurables y versionadas |
| Los datos todavía no existen (D-01) | Alta | Importador sólido y plantilla de Excel entregada al dueño en el HITO 4 |
| El PIN compartido debilita la seguridad (D-06) | Media | PIN válido solo en estaciones registradas, límite de intentos, auditoría y bloqueo remoto |
| Una sola zona por producto no refleja la realidad (D-07) | Media | Reubicación auditada; "zona de desborde" en backlog |
| Dependencia de una persona | Media | ADRs, README, `CLAUDE.md` y backups documentados |
| Seguridad + UI de lujo no caben en 30 días | Alta [probable] | Estimar en `docs/alcance-realista.md` y recortar sin tocar las reglas inviolables |

## 7. Cierre (Oleada 6)

El estado de cada criterio de aceptación de las fases 0 a 5, con el comando que lo prueba y lo que no se pudo verificar, está en [`docs/cierre-plan.md`](docs/cierre-plan.md). Las preguntas que siguen abiertas para el dueño y el contador, ordenadas por lo que bloquean, están en [`docs/cuestionario-dueno.md`](docs/cuestionario-dueno.md). El estado general del proyecto está en `ESTADO.md`.

Resumen a 2026-12-08, sin sustituir a esos documentos:

- **No cumplidos o sin construir:** estaciones con PIN por vendedor (Fase 0 y 4), dos casos de búsqueda sobre 300 ms (ADR-038), validación de la fórmula de margen por el contador, piloto de una semana, manual de 2 páginas validado con vendedores, CI verde en GitHub para esta rama.
- **Sin verificar localmente:** Docker, Render y la imagen `postgres:17-alpine` (`docs/despliegue.md`).
- **Fuera de la rama:** CRM.
