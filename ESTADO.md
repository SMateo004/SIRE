# Estado del proyecto: sistema para tienda de repuestos

Actualizado: 2026-10-25. Versión con diagramas y casillas editables: https://claude.ai/code/artifact/d1e281db-75d4-4253-9380-8643b9f93ace

> **Precedencia entre documentos:** `CLAUDE.md` > `PLAN.md` > `FLUJOS.md` > `ESTADO.md`. Si dos documentos se contradicen, vale el que está más a la izquierda y la contradicción se anota en "Preguntas abiertas" de `PLAN.md`.

## Resumen ejecutivo

Hoy el proyecto tiene la planificación y parte de la Fase 0 (fundaciones técnicas: repo, CI, base de datos, base de la API). Ninguna función de la libreta del dueño existe todavía [seguro]. El detalle está en "Fase 0: estado real", más abajo.

Lo que más bloquea el arranque:

1. **Las notas manuscritas no están confirmadas.** CRM, costo real y venta rápida con margen se leyeron con incertidumbre [probable].
2. **No hay datos.** Sin catálogo con códigos OEM, equivalencias, compatibilidades y ubicaciones, el buscador no tiene qué buscar [seguro].
3. **Hay 17 preguntas abiertas para el dueño** (13 de `PLAN.md` y 4 nuevas). Las fases 1 a 4 dependen de ellas.

El plazo de 1 mes cubre solo el MVP. El CRM completo, los reportes y el modo offline quedan para después [probable]. Con seguridad sofisticada y UI de lujo, el mes es muy improbable sin recorte [probable].

## Qué tenemos hoy

| Activo | Qué contiene | Estado |
| --- | --- | --- |
| `CLAUDE.md` | Contexto de negocio, reglas inviolables, roles, arquitectura, modelo de datos, buscador y convenciones | Listo; falta confirmarlo con el dueño |
| `PLAN.md` | Plan de 6 fases (30 días), criterios de aceptación, riesgos y preguntas abiertas | Listo; preguntas sin responder |
| `FLUJOS.md` | 12 flujos end-to-end con estados, huecos detectados, seguridad y UX/UI de lujo; web primero, móvil fuera del MVP | Contiene [SUPUESTO] por confirmar |
| `docs/` | Auditoría de flujos, inventario de implementación, alcance realista, plan de arranque y ADR | Escritos el 2026-10-25; secciones de PWA y móvil superadas (ver la nota al inicio de cada uno) |
| `ESTADO.md` | Este documento | Listo |
| Transcripción de la libreta | 5 requisitos funcionales y 4 de estructura (dentro de `CLAUDE.md`) | Lectura incierta en 3 puntos |

Decisiones ya tomadas en los documentos:

- Monolito modular, sin microservicios en el MVP.
- Stock calculado desde un kardex inmutable, nunca editado a mano.
- Atributos configurables por el admin con JSONB y un catálogo validado.
- Permisos granulares (RBAC) editables desde la interfaz.
- Sin facturación fiscal; solo un campo `numero_factura_fisica` por venta.
- Búsqueda inicial en PostgreSQL; motor dedicado solo si las métricas lo piden.
- Anulaciones y devoluciones de venta entran al MVP (recomendación pendiente de confirmar con el dueño).
- MVP web para navegador de PC; móvil (PWA, app o Capacitor) fuera del MVP.
- Una sola máquina de estados de transferencia: SOLICITADA → ENVIADA → RECIBIDA | RECIBIDA_PARCIAL; CANCELADA solo antes de ENVIADA.
- El kardex lleva ubicación en cada movimiento; el saldo por ubicación es la suma de movimientos.
- Compras con permisos separados: `compra.recepcionar` (sin ver costos) y `compra.registrar_costo`, independientes de `producto.ver_costo`.
- El conteo inicial y el importador exigen costo unitario.
- Margen = (precio sin IVA − costo real) / precio sin IVA [SUPUESTO: falta confirmarlo con el dueño].

El stack (TypeScript, NestJS, PostgreSQL, React) es una propuesta mía, no una decisión del dueño [especulando].

## Cobertura de las notas del dueño

| Requisito de la libreta | Fase | Diseño | Código | Lectura de la nota |
| --- | --- | --- | --- | --- |
| 2 perfiles: Admin y Empleado | 0 | Hecho | Pendiente | Segura |
| Multisucursales con inventario central que deriva a sucursales | 2 | Hecho | Pendiente | Probable |
| CRM | v1.1 | Parcial (solo tablas) | Pendiente | Incierta: falta definir qué significa |
| Facturación física | 4 | Hecho | Pendiente | Segura |
| Plazo de 1 mes | Todas | Hecho (30 días) | No iniciado | Segura |
| Buscador multicódigo (interno, OEM, proveedor, compatibilidad) | 1 | Hecho | Pendiente | Probable |
| Ubicación física exacta obligatoria | 2 | Hecho | Pendiente | Probable |
| Equivalencias e intercambiabilidad | 1 | Hecho | Pendiente | Probable |
| Costo real con costos de ingreso | 3 | Hecho | Pendiente | Incierta |
| Venta rápida con alerta de margen | 4 | Hecho | Pendiente | Incierta |

Pedidos adicionales hechos en el chat: control del admin para añadir o quitar características (Fase 1), vendedores con funciones propias (Fases 0 y 4), escalabilidad (decisión de arquitectura, sin fase propia), seguridad sofisticada y UX/UI de lujo con animaciones (ver `FLUJOS.md` §4–§5). Móvil: fuera del MVP (`FLUJOS.md` §6).

## Qué falta

| Área | Qué falta | Lo desbloquea |
| --- | --- | --- |
| Decisiones | Confirmar la lectura de la libreta, el stack, el método de costeo y el margen mínimo | Dueño |
| Datos | Catálogo, códigos OEM y de proveedor, compatibilidades, equivalencias, ubicaciones, proveedores y clientes | Dueño y equipo de tienda |
| Datos | Conteo físico inicial de stock por sucursal, con costo unitario por ítem | Equipo de tienda y dueño |
| Diseño | Pantallas del mostrador (búsqueda y venta) y formato del comprobante interno | Dueño y vendedores |
| Diseño | Sistema de diseño de lujo (tokens, componentes, animaciones con presupuesto de rendimiento) | Claude Code |
| Diseño | Definición de CRM y lista de reportes que quiere ver el dueño | Dueño |
| Diseño | Matriz concreta de permisos por rol (hoy solo hay ejemplos) | Dueño |
| Diseño | Los ADR prometidos (monolito, atributos JSONB, kardex) más autenticación, offline y sistema de diseño | Claude Code, Fase 0 |
| Seguridad | Modelo de amenazas, 2FA admin, PIN de autorización, idempotencia; pentest externo antes de producción | Claude Code y tercero |
| Hueco del plan | Cierre de caja diario, ventas a crédito y cotizaciones; no sé si la tienda los usa | Dueño [especulando] |
| Hueco del plan | Listas de precio (mayorista y minorista) | Dueño [especulando] |
| Hueco del plan | Quién programa, quién prueba y cuánto presupuesto hay; el plan asume una persona con Claude Code | Tú |
| Código | Las 6 fases completas: repo, base de datos, API, interfaz, pruebas y despliegue | Claude Code |

## Preguntas abiertas para el dueño (17)

- [ ] Confirmar la lectura de las notas de la libreta, en especial costo real y venta con margen (todas las fases)
- [ ] ¿Cuántas sucursales hay hoy y cuántas habrá en 12 meses? ¿Hay un almacén central físico? (Fase 2)
- [ ] ¿Cuántos productos existen y dónde están registrados hoy? (Fase 1)
- [ ] ¿Tienen códigos OEM, de proveedor, compatibilidades y equivalencias registrados? (Fase 1)
- [ ] Método de costeo: promedio ponderado o último costo (Fase 3)
- [ ] ¿Qué costos de ingreso se prorratean y por qué criterio: valor, peso o unidad? (Fase 3)
- [ ] Margen mínimo: global, por categoría o por producto (Fase 4)
- [ ] ¿Quién puede vender bajo el margen mínimo? (Fase 4)
- [ ] Formato real de ubicación y si un producto puede estar en varias (Fase 2)
- [ ] Comprobante interno: ¿se imprime? ¿en qué formato? (Fase 4)
- [ ] ¿Hay internet estable en todas las sucursales? Define si se necesita modo offline (Fase 0)
- [ ] ¿Qué significa "CRM" para el dueño? (v1.1)
- [ ] ¿Qué dispositivos hay en el mostrador y hay lector de código de barras? (Fase 4)
- [ ] Nueva: ¿cómo se manejan anulaciones y devoluciones hoy? (Fase 4)
- [ ] Nueva: ¿se vende a crédito, se hacen cotizaciones o cierre de caja diario? (Fase 4)
- [ ] Nueva: ¿existen precios mayorista y minorista? (Fase 4)
- [ ] Nueva: ¿quién programa, quién prueba y cuál es el presupuesto? (Fase 0)

## Fase 0: estado real (2026-10-25)

Rama `fase-0/0a`, sin remoto en GitHub: el CI nunca corrió en GitHub.

| Paso | Estado | Verificación |
|---|---|---|
| 0A.0 Repo, documentos y ADR 001, 002, 004 y 007 | Commit `a1ad47b` | Revisión manual |
| 0A.1 Monorepo, Docker Compose, lint de límites | Commit `d0d7cd0` | Build, lint, typecheck y `docker compose up` en local |
| 0A.2 CI (GitHub Actions), Dependabot, primeros tests | Commit `2e578ec` | Pasos del workflow ejecutados en local; **nunca en GitHub** |
| 0A.3 Migraciones base (17 tablas), `db:migrate`, `db:reset` | Commit `7eb23a7` | 19 tests de integración + Compose desde cero |
| 0A.4 Base de la API (config, logs, errores, `/health/ready`, OpenAPI) | **Sin commit** | Tests unitarios e integración en verde; falta verificar el arranque sin configuración y Compose con la API nueva |
| 0A.5 y 0B | No iniciados | — |

## Fases del MVP

| Fase | Días | Entrega principal | Puerta de salida |
| --- | --- | --- | --- |
| Semana 0 | Antes de programar | Respuestas del dueño y primer lote de datos | 17 preguntas respondidas y datos mínimos cargados |
| 0 | 1 a 3 (en curso; estimación realista en `docs/alcance-realista.md`) | Repo, base de datos y login con roles y permisos finos | Todo arranca desde cero con un solo comando; el empleado no ve costos |
| 1 | 4 a 10 | Catálogo, atributos y buscador multicódigo con equivalencias | Búsqueda p95 menor a 300 ms con 50.000 productos; atributo nuevo sin deploy |
| 2 | 11 a 17 | Ubicaciones, kardex y transferencias entre sucursales | Dos ventas del último ítem: una falla limpio; saldo igual a los movimientos |
| 3 | 18 a 21 | Ingreso de mercadería con costos extra y costo real | Flete y aduana prorrateados coinciden al centavo en las pruebas |
| 4 | 22 a 26 | Venta rápida por teclado, alerta de margen, anulaciones y devoluciones | Venta de 3 ítems en menos de 30 s; bajo margen exige permiso; devolución repone stock |
| 5 | 27 a 30 | Respaldos, capacitación y piloto en una sola sucursal | Backup restaurado y una semana de piloto sin discrepancias de stock |

La semana 0 es la única etapa que no necesita código. Sin ella, las fases 1, 3 y 4 arrancan sobre supuestos míos [probable].

## Riesgos y mitigaciones

| Riesgo | Probabilidad | Mitigación |
| --- | --- | --- |
| Catálogo sucio o incompleto | Alta | Importador con validación; empezar por los productos de mayor rotación |
| Inventario inicial inexacto | Alta | Conteo físico por sucursal antes del arranque |
| El alcance crece sin control | Alta | Todo lo nuevo va al backlog salvo decisión explícita del dueño |
| Sin devoluciones, el stock se descuadra | Alta [probable] | Anulación y devolución incluidas en el MVP (Fase 4) |
| Seguridad sofisticada + UI de lujo no caben en 30 días | Alta [probable] | Estimar esfuerzo y recortar (`docs/alcance-realista.md`) |
| Los vendedores no registran movimientos | Media | Venta por teclado en menos de 30 s, auditoría y piloto acompañado |
| Internet inestable en alguna sucursal | Media | Decidir en la semana 0; modo offline solo si hace falta |
| El plan depende de una sola persona | Media | ADR, `CLAUDE.md` y respaldos documentados |

## Próximos pasos inmediatos

- [ ] Revisar la libreta con el dueño y confirmar los tres puntos inciertos (CRM, costo real y venta con margen)
- [ ] Responder las 17 preguntas abiertas
- [ ] Conseguir el Excel o registro actual de productos y organizar el conteo físico por sucursal
- [ ] Decidir si anulaciones y devoluciones entran al MVP (recomiendo que sí)
- [ ] Revisar los [SUPUESTO] de `FLUJOS.md` con el dueño
- [ ] Actualizar `CLAUDE.md` y `PLAN.md` con las respuestas
- [x] Crear el repositorio y copiar los documentos a la raíz (hecho en el paso 0A.0)
