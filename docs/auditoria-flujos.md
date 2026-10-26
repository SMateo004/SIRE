# Auditoría de coherencia de flujos (F1–F12)

> **Revisión 2026-10-25.** Cambios aplicados en `CLAUDE.md`, `PLAN.md`, `FLUJOS.md` y `ESTADO.md`, que mandan sobre este documento:
> - El MVP es web para navegador de PC. PWA, Capacitor, escáner por cámara y layouts móviles quedan fuera del MVP; lo que este documento diga sobre eso pasa a "después del MVP".
> - Resueltos: A-01 (precedencia), A-02/B-06 (una sola máquina de transferencia), A-05 (ubicación en el kardex), A-08 (`compra.recepcionar` / `compra.registrar_costo`) y C-01 (stock inicial con costo unitario).
> - E-01/E-02: margen adoptado como [SUPUESTO]; falta confirmarlo con el dueño.
>
> El resto del documento no se reescribió.

Fecha: 2026-10-25. Fuentes leídas, en este orden: `CLAUDE.md`, `PLAN.md`, `ESTADO.md` y `FLUJOS.md` (carpeta `D:\DOCUMENTOS USUARIO\Nueva carpeta (3)\`). `CLAUDE.md` §1 y `PLAN.md` §6 citan `PROMPT_IMPLEMENTACION.md`, pero ese archivo no existe en la carpeta.

**Escala de severidad**

- **Bloqueante**: no se puede escribir el código del módulo afectado sin resolverlo.
- **Alta**: se puede empezar, pero es probable que haya que rehacer el modelo de datos o el flujo.
- **Media**: cambia el comportamiento; se corrige con un cambio acotado.
- **Baja**: redacción o consistencia entre documentos.

**Confianza**: [seguro] = se ve en el texto; [probable] = inferencia razonable; [especulando] = hipótesis.

**Precedencia usada en esta auditoría** (supuesto de trabajo, ver A-01): `CLAUDE.md` > `PLAN.md` > `FLUJOS.md` > `ESTADO.md`.

---

## Lo incómodo primero

1. **El modelo de datos no puede cumplir la regla central del inventario.** `stock_saldo` lleva `ubicacion_id`, pero `movimiento_inventario` no. Así, el saldo por ubicación **no se puede derivar del kardex**, lo que rompe la regla "stock = suma de movimientos" (A-05). Bloqueante [seguro].
2. **Nadie definió qué es "margen".** No se sabe si es sobre costo o sobre precio, ni si va con o sin impuestos. La alerta de margen, que es requisito de la libreta, no se puede probar "al centavo" (E-01, E-02). Bloqueante [seguro].
3. **El inventario inicial no tiene costo.** El conteo inicial es prerrequisito del arranque, pero ningún flujo le asigna costo al stock que ya existe. El costo promedio ponderado arrancaría en 0 y todas las alertas de margen del día 1 serían falsas (C-01). Bloqueante para el piloto [seguro].
4. **La precedencia entre documentos es circular** (A-01). Cada contradicción de abajo depende de cuál documento gana.
5. **El almacenista "registra ingresos" pero no puede ver costos.** F5 exige cargar costos y mostrar una vista previa del costo real (A-08) [seguro].
6. **Las transferencias tienen tres máquinas de estado distintas**, y una incluye un estado "opcional" (A-02, B-06) [seguro].
7. **Proveedores, vehículos, tipo de cambio diario, métodos de pago y PIN se usan, pero ningún flujo los crea** (sección C) [seguro].
8. **PWA:** `PLAN.md` la manda a v2; `FLUJOS.md`, `ESTADO.md` y tu encargo la ponen en el MVP (A-10) [seguro].
9. **Un mostrador compartido por varios vendedores** (una sola PC) choca con "sesión por usuario + cierre por inactividad" y con la meta de < 30 s. Ningún documento lo trata (B-18) [probable].
10. **El plazo no cabe.** Detalle en `docs/alcance-realista.md`.

---

## A. Contradicciones entre documentos

| ID | Hallazgo | Dónde | Sev. | Conf. | Qué hace falta |
|---|---|---|---|---|---|
| A-01 | Precedencia circular. En `CLAUDE.md` §1, la frase "ante contradicción gana este archivo" está dentro de la descripción de `FLUJOS.md` y se lee como "gana FLUJOS". La cabecera de `FLUJOS.md` dice "gana `CLAUDE.md`". | CLAUDE §1, FLUJOS cabecera | Alta | [seguro] | Decisión del equipo (no del dueño): fijar que `CLAUDE.md` gana, porque su línea 3 lo declara fuente de verdad, y corregir la frase de §1. |
| A-02 | Tres versiones de los estados de transferencia. CLAUDE §6: SOLICITADA → ENVIADA → RECIBIDA / CANCELADA. PLAN Fase 2: solicitada/enviada/recibida, más "recibida parcial" en los criterios. FLUJOS F6: añade APROBADA (opcional) y RECIBIDA_PARCIAL. | CLAUDE §6, PLAN F2, FLUJOS F6 | Alta | [seguro] | Una sola máquina de estados en un ADR (ver B-06 a B-08 y E-19). |
| A-03 | Estados de venta distintos. CLAUDE §6 solo tiene COMPLETADA \| ANULADA. FLUJOS F7 añade BORRADOR y "(con devoluciones parciales)", que no es un estado. | CLAUDE §6, FLUJOS F7 | Alta | [seguro] | Definir si la devolución es un estado de la venta o una entidad aparte con saldo devuelto (ver B-01 a B-03). |
| A-04 | Leída al pie de la letra, "el stock se mueve solo mediante transferencias registradas" deja fuera las compras (F5), las ventas (F7), las devoluciones (F8) y los ajustes (F9). La intención probable es "entre sucursales, solo por transferencias". | CLAUDE §3 | Media | [probable] | Redactarla de nuevo: "entre sucursales/central, solo por transferencia; todo cambio de stock, solo por movimiento de kardex". |
| A-05 | El kardex no tiene ubicación y el saldo sí. `movimiento_inventario` (producto, sucursal, cantidad…) no tiene `ubicacion_id`; `stock_saldo` es por (producto, sucursal, ubicación). Sin ubicación en el movimiento, el saldo por ubicación no es "suma de movimientos". Además, F4 muestra "la ubicación exacta" (en singular) y PLAN pregunta si puede haber varias. | CLAUDE §3, §6; FLUJOS F4; PLAN §1 | **Bloqueante** | [seguro] | Técnico, sea cual sea la respuesta: `ubicacion_id` obligatorio en cada movimiento, con una ubicación virtual "EN_TRÁNSITO". La respuesta a E-06 decide si el saldo es por (producto, sucursal) o por (producto, sucursal, ubicación). |
| A-06 | El movimiento de kardex no tiene `motivo` ni `organizacion_id`, aunque CLAUDE §3 exige "usuario, fecha y motivo" y §5 exige `organizacion_id` en las tablas principales. | CLAUDE §3, §5, §6 | Media | [seguro] | Añadir las columnas en la migración inicial. |
| A-07 | El catálogo de permisos está incompleto. F3 usa `producto.crear`, que no está en la lista de §1. F7 habla del "permiso de ver margen" sin nombrarlo. Faltan permisos para editar producto o precio, confirmar o anular compras, aprobar o cancelar transferencias, resolver incidencias, contar y ajustar, gestionar sucursales, ubicaciones, configuración, roles, vehículos y proveedores, importar, ver stock de otras sucursales y ver sesiones. Con "denegar por defecto", cada endpoint necesita un permiso con nombre. | FLUJOS §1, F3, F7 | Alta | [seguro] | Catálogo completo en `packages/shared` (borrador en el inventario, sección 2.1). Los permisos *por defecto* de cada rol los decide el dueño (E-28). |
| A-08 | F1 dice que el almacenista "registra ingresos" pero "no puede ver costos". F5 exige ingresar el costo por ítem y muestra una vista previa del costo real. | FLUJOS §1, F5 | Alta | [seguro] | Pregunta E-11: ¿se separa la recepción física (cantidad y ubicación, sin costos) del registro de costos (admin)? |
| A-09 | La libreta dice "2 perfiles: ADMIN y Empleado". FLUJOS define 3 (admin, vendedor, almacenista) con permisos por defecto distintos. | CLAUDE §2, §4; FLUJOS §1 | Media | [probable] | Los roles son editables, así que solo cambia el *seed*. Confirmar con E-28. |
| A-10 | La PWA está en v2 en PLAN §2 ("modo offline/PWA") y en el backlog §4 ("PWA/offline"). En FLUJOS §6, ESTADO ("Decisiones ya tomadas") y tu encargo es parte del MVP. | PLAN §2, §4; FLUJOS §6; ESTADO | Alta | [seguro] | Separar los dos conceptos: **PWA instalable = MVP**; **offline real = decisión E-25**. Actualizar PLAN. |
| A-11 | Las devoluciones están en el MVP (PLAN §2) y también en el backlog (PLAN §4: "devoluciones y garantías"). ESTADO las marca como "pendiente de confirmar". | PLAN §2, §4; ESTADO | Media | [seguro] | Confirmar con el dueño. La recomendación vigente es dejarlas en el MVP. |
| A-12 | Las notificaciones están en v2 (PLAN), pero F1 pide "aviso al admin en intentos sospechosos" y F6 necesita avisar que hay una transferencia pendiente. | PLAN §2; FLUJOS F1, F6, §3.7 | Media | [seguro] | MVP: bandeja dentro de la app con contador. Push y correo quedan para v2. |
| A-13 | F1 trata el 2FA como obligatorio ("admin siempre"). FLUJOS §4 lo marca [SUPUESTO] recomendado. | FLUJOS F1, §4 | Media | [seguro] | Confirmar con E-23. |
| A-14 | FLUJOS §4 marca como [REGLA/seguro] controles que no están en `CLAUDE.md`: CSP, HSTS, backups cifrados, auditoría de dependencias. Además, CLAUDE §8 admite bcrypt, mientras que tu encargo exige argon2id. | FLUJOS §4; CLAUDE §8 | Baja | [seguro] | Pasar la lista de seguridad obligatoria a `CLAUDE.md` y fijar argon2id. |
| A-15 | El costo promedio ponderado figura "(confirmar con el dueño)" en CLAUDE §3, pero F5 y PLAN Fase 3 lo dan por hecho. | CLAUDE §3; FLUJOS F5; PLAN F3 | Media | [seguro] | E-09. |
| A-16 | Equivalencias: F3 dice "el sistema crea ambos sentidos" (dos filas); CLAUDE §6 dice "evitar duplicados A↔B" (una fila). | FLUJOS F3; CLAUDE §6 | Media | [seguro] | Técnico: una fila canónica (`a_id < b_id`) y una vista bidireccional. La simetría de ALTERNATIVO y la transitividad las decide el dueño (E-29). |
| A-17 | Cuándo se muestran equivalentes. CLAUDE §7 dice "si el producto no tiene stock", sin decir dónde. F4.4 dice "si stock = 0 en todas las sucursales". No queda claro si se ofrece primero un equivalente en mi sucursal o una transferencia del original. | CLAUDE §7; FLUJOS F4 | Media | [seguro] | E-29. |
| A-18 | Dependencias de fase invertidas. Fase 0 pide probar que "el empleado no recibe costos en ninguna respuesta", pero no hay endpoints con costo hasta la Fase 1, y pide sembrar 5.000 productos antes de que exista la tabla. Fase 1 pide "sin stock muestra equivalentes con stock", pero el stock llega en la Fase 2. Fase 2 pide "dos ventas simultáneas", pero las ventas llegan en la Fase 4. | PLAN Fases 0, 1, 2 | Media | [seguro] | Ajustar los criterios: en F0, probar el *mecanismo* de filtrado; el seed de productos va en F1; en F1 se prueba con stock sembrado por movimientos; en F2 se prueba la concurrencia con un movimiento genérico de salida. |
| A-19 | Se cita `PROMPT_IMPLEMENTACION.md`, pero no existe. | CLAUDE §1; PLAN §6; ESTADO | Baja | [seguro] | Crearlo o quitar las referencias. |

## B. Transiciones de estado sin definir o que permiten estados imposibles

| ID | Hallazgo | Sev. | Conf. | Qué hace falta |
|---|---|---|---|---|
| B-01 | Nada impide **anular una venta que ya tiene devoluciones parciales**: el stock se repondría dos veces. | Alta | [seguro] | E-18. Mientras tanto, el backend lo rechaza (es la opción más conservadora). |
| B-02 | Nada impide **devolver más de lo vendido** con varias devoluciones parciales seguidas. | Alta | [seguro] | Invariante técnico: suma devuelta ≤ cantidad vendida, por línea. No es una regla de negocio nueva. |
| B-03 | No está definida la **venta en BORRADOR**: si vive en el servidor o en el cliente, si reserva stock, cuándo vence, cuántos borradores puede tener abierto un vendedor y qué pasa al cambiar de sucursal activa con un borrador abierto. | Media | [seguro] | Propuesta técnica: borrador en el cliente (sin ida y vuelta por ítem), sin reserva y con validación al confirmar. Reservar stock sería una regla de negocio (D-02). |
| B-04 | Anulación "en la misma jornada": no se define "jornada" (¿día calendario en Bolivia, turno, hasta el cierre de caja?). | Alta | [probable] | E-17; depende de D-01. |
| B-05 | **La autorización de bajo margen no dice qué ampara**: ¿una línea, un precio, la venta entera? Si el vendedor cambia el precio después de autorizado, ¿vale igual? ¿Por cuánto tiempo? ¿Qué pasa tras varios PIN fallidos? | Media | [seguro] | Técnico: la autorización queda ligada a (venta, línea, precio) y es de un solo uso. La política de quién autoriza es E-04. |
| B-06 | Transferencias: APROBADA es "opcional", sin decir **quién decide si se exige** (¿por sucursal, por monto, siempre?). Con un estado opcional no se puede definir la máquina de estados. | Alta | [seguro] | E-19. |
| B-07 | Transferencias: no se dice quién cancela en SOLICITADA o APROBADA, si se editan cantidades, si el origen puede **enviar una cantidad distinta de la pedida**, ni en qué estado entra un "envío de oficio" de la central. | Alta | [seguro] | E-19. |
| B-08 | Transferencias: no se dice si RECIBIDA_PARCIAL es un estado final. El faltante se quedaría "en tránsito" para siempre. Un sobrante crea stock de la nada. La "incidencia" no tiene estados ni responsable. | Alta | [seguro] | E-20. Técnico: ubicación virtual EN_TRÁNSITO por sucursal; la incidencia se cierra solo con un ajuste o con una transferencia de regreso. |
| B-09 | Compras: "solo si el stock ingresado sigue íntegro" no se puede verificar sin lotes. Anular una compra cambia el costo promedio de forma retroactiva. Y lo más serio: **los costos de flete o aduana que llegan después de confirmar** no tienen lugar, porque la compra es inmutable y solo se corrige anulándola, cosa imposible si ya se vendió parte. | Alta | [probable] | E-10. Opción técnica a evaluar si el dueño lo confirma: un documento aparte de "costo adicional posterior" que reprorratea sobre el stock remanente. |
| B-10 | Compras: no hay estado para una **recepción parcial** (cuando llega solo parte del pedido). | Media | [probable] | Pregunta incluida en E-10. |
| B-11 | Producto DESCONTINUADO: no se dice si se vende el stock que queda, si se puede comprar, transferir o reactivar. "Nunca se borra si tiene movimientos" da a entender que sí se borra si no los tiene, y eso choca con la auditoría total. | Media | [seguro] | E-34. Técnico: nunca se borra físicamente; se usa un estado. |
| B-12 | Usuarios: se puede **desactivar al último admin**, y el sistema queda sin nadie que lo administre. Tampoco se dice qué pasa con las sesiones abiertas de un usuario desactivado. | Alta | [seguro] | Invariantes técnicos: siempre al menos un admin activo con 2FA, y desactivar revoca todas las sesiones. |
| B-13 | Conteo físico: no tiene estados. No se dice si se puede vender mientras se cuenta, ni **contra qué saldo se calcula la diferencia** (al abrir o al aplicar). Si hay movimientos entre medio, el resultado sale mal. | Alta | [seguro] | El método lo decide el dueño (¿se detiene la venta o no?). La técnica estándar es tomar una foto del saldo al contar cada ítem y ajustar por los movimientos posteriores. |
| B-14 | Ajuste sobre umbral: el estado PENDIENTE_APROBACIÓN no está definido, ni qué pasa con el stock mientras tanto. El umbral tampoco se conoce. | Media | [seguro] | E-21. |
| B-15 | Ningún documento dice si **se permite stock negativo**. F7 da a entender que no, pero en la práctica hay mercadería que está en el estante y no en el sistema. | Alta | [probable] | E-07. Técnico: `CHECK (cantidad >= 0)` hasta que el dueño diga otra cosa. |
| B-16 | Sucursal activa: no se dice qué pasa si cambia a mitad de una venta. | Baja | [seguro] | Técnico: la venta queda ligada a la sucursal con que se creó. |
| B-17 | Tipo de cambio: no se dice qué pasa con una compra en USD si no se cargó el tipo del día, ni si se puede editar dentro de la compra. | Media | [seguro] | E-13b (ver sección E). |
| B-18 | **Mostrador compartido**: si varios vendedores usan una sola PC, "una sesión por usuario + cierre por inactividad" obliga a iniciar sesión de nuevo en cada venta, o deja vender con la sesión de otro (y la auditoría registra al vendedor equivocado). | Alta | [probable] | E-24. Afecta el diseño de autenticación (ADR-006) y la meta de < 30 s. |

## C. Flujos que dependen de datos o permisos que ningún flujo crea

| ID | Lo que falta | Lo necesita | Sev. | Conf. |
|---|---|---|---|---|
| C-01 | **Costo del inventario inicial.** El conteo inicial (F9) crea cantidades, no costos. | F7 (margen), F5 (promedio ponderado) | **Bloqueante para el piloto** | [seguro] |
| C-02 | **Proveedores.** F5 los exige y `producto_codigo.proveedor_id` los referencia, pero F2 no los da de alta. | F3, F5 | Alta | [seguro] |
| C-03 | **Catálogo de vehículos** (marca, modelo, año, motor). F2 no lo crea y no se sabe de dónde salen los datos (PLAN, verdad incómoda 4). | F3, F4 | Alta | [seguro] |
| C-04 | **Tipo de cambio diario.** F2 lo configura una sola vez; F5 necesita el "del día". | F5 | Media | [seguro] |
| C-05 | **Métodos de pago.** No hay configuración. | F7 | Media | [seguro] |
| C-06 | **Unidades de medida** y si existen cantidades fraccionadas (D-14). | F3, F7 | Media | [seguro] |
| C-07 | **PIN de autorización**: no hay alta, cambio ni reseteo. | F7 | Media | [seguro] |
| C-08 | **2FA**: no hay enrolamiento ni recuperación. Si el único admin pierde el celular, nadie vuelve a entrar. | F1 | Alta | [seguro] |
| C-09 | **Primer admin (arranque).** F2 lo exige, pero nadie lo crea. | F2 | Media | [seguro]; se resuelve con un comando de consola. |
| C-10 | **Contraseña inicial y reseteo.** No hay cambio obligatorio en el primer ingreso, y no hay correo para un reseteo por cuenta propia. | F1, F12 | Media | [seguro] |
| C-11 | **Margen mínimo por categoría o producto.** F2 dice "luego", sin flujo; no se define qué nivel gana. | F7 | Media | [seguro] |
| C-12 | **Importadores.** F3 solo importa productos. Faltan códigos, compatibilidades, equivalencias, ubicaciones, stock inicial con costo y proveedores. | F3, F4, F9 | Alta | [seguro] |
| C-13 | **De qué ubicación descuenta la venta** si hay varias. | F7 | Alta | [seguro]; depende de A-05 y E-06. |
| C-14 | **Clientes en el MVP.** F7 los permite como opcionales "desde el CRM", pero el CRM es v1.1. Si hay crédito, el cliente es obligatorio. | F7 | Media | [seguro] |
| C-15 | **"Reclamo" al proveedor** como salida de una incidencia (F6.4): no hay flujo. | F6 | Baja | [seguro] |
| C-16 | **Asignación usuario–rol–sucursal**: F12 no la menciona. | F1 | Baja | [seguro] |
| C-17 | **Numeración interna de venta**: no se dice si es por sucursal o global, ni si debe ser correlativa sin huecos. | F7 | Media | [seguro] |
| C-18 | **Quién carga las equivalencias y con qué permiso**: no existe `equivalencia.gestionar`. Una equivalencia mal cargada vende la pieza equivocada. | F3, F4 | Alta | [probable] |

## D. Huecos funcionales

| ID | Hueco | Impacto si no se define | Sev. | Conf. |
|---|---|---|---|---|
| D-01 | **Cierre de caja / arqueo** | Sin él, el efectivo no se concilia; además define la "jornada" de anulación (B-04) y el registro de reembolsos (E-15). Cambia el modelo de pagos. | Alta | [probable] |
| D-02 | **Cotizaciones y reservas** | Es típico en repuestos (el cliente "vuelve con el mecánico"). Si se reserva, cambia el cálculo de stock disponible. | Media | [probable] |
| D-03 | **Listas de precio** (mayorista/minorista, por sucursal, moneda del precio, quién cambia precios) | El modelo actual tiene un único `precio_base`. Si existen listas, cambian `producto`, F4, F7 y el margen. | Alta | [probable] |
| D-04 | **Proveedores como módulo** | Ver C-02. | Alta | [seguro] |
| D-05 | **Reposición / stock mínimo** | v1.1 es aceptable; no bloquea el MVP. | Baja | [seguro] |
| D-06 | **Notificaciones** | Sin ningún aviso, F6 depende de que alguien revise la pantalla. | Media | [probable] |
| D-07 | **Offline** | Es una decisión de arquitectura, no solo de implementación. Si es "no", igual conviene generar IDs en el cliente y usar idempotencia (barato). Si es "sí": +10 a 20 días-persona y conciliación de conflictos de stock. | **Bloqueante como decisión** | [seguro] |
| D-08 | **Ventas a crédito / cuentas por cobrar** | Si existen, hacen falta un módulo nuevo, cliente obligatorio, saldos y abonos. | Alta | [probable] |
| D-09 | **Impuestos en el precio** | En Bolivia la factura física implica IVA (13 %) e IT (3 %) [probable]. Si el precio los incluye, el margen "real" cambia mucho según se descuenten o no. Bloquea la definición de margen (E-02). | **Bloqueante** | [probable] |
| D-10 | **Redondeo del cobro en efectivo** | Hay diferencias de centavos al cobrar; afecta el arqueo. | Media | [probable] |
| D-11 | **Comprobante e impresión** (impresora térmica, tamaño, contenido) | Sin esto no se define cómo se imprime (diálogo del navegador, ESC/POS o PDF). | Media | [seguro] (pregunta ya abierta en PLAN) |
| D-12 | **Puesto de venta compartido** | Ver B-18. | Alta | [probable] |
| D-13 | **Garantías, números de serie y lotes** (baterías, alternadores) | No hay modelo; para devolver con garantía hace falta identificar la unidad. | Media | [probable] |
| D-14 | **Kits y productos fraccionables** (aceite a granel, cable por metro) | Si existen, las cantidades del kardex dejan de ser enteras: `numeric` y unidades. | Media | [especulando] |
| D-15 | **Pérdida, rotura y garantía de proveedor** (FLUJOS §3.6) | Hoy solo se podría registrar como "ajuste con motivo". | Media | [seguro] |
| D-16 | **Zona horaria y "día" operativo** | Técnico: `America/La_Paz` (UTC−4, sin horario de verano). Se guarda en UTC y se muestra en hora local. | Baja | [seguro] |
| D-17 | **Fotos de producto y archivos** | Si se necesitan, hace falta almacenamiento de objetos y su respaldo. | Baja | [especulando] |
| D-18 | **Datos personales de clientes** (para el CRM) | Hay que revisar qué exige la normativa boliviana antes del CRM. | Baja | [especulando] |

## E. Supuestos y puntos abiertos que bloquean código, con la pregunta exacta para el dueño

Las preguntas están redactadas para leerlas tal cual al dueño. La columna "Bloquea" indica el ítem del inventario y la fase de `PLAN.md`.

### Antes de la Fase 0 o en paralelo con ella

| ID | Bloquea | Sev. | Pregunta exacta |
|---|---|---|---|
| E-23 | 2FA admin (F0) | Alta | "¿Usted y cada administrador tienen un celular propio donde instalar una app de códigos, como Google Authenticator? Si un administrador pierde el celular, ¿quién debe poder devolverle el acceso?" |
| E-24 | Modelo de sesión (F0) | Alta | "En cada mostrador, ¿cada vendedor tiene su propia computadora o celular, o varios vendedores usan la misma? Si la comparten, ¿le parece bien que cada vendedor teclee un PIN corto propio antes de confirmar cada venta, para que quede registrado quién vendió?" |
| E-25 | Arquitectura offline (F0) | **Bloqueante** | "En el último mes, ¿cuántas veces se cortó el internet en cada sucursal y por cuánto tiempo? Si se corta, ¿prefiere que el sistema deje de vender hasta que vuelva, o que siga vendiendo y aceptar que, rara vez, se venda algo que ya no había?" |
| E-28 | Roles por defecto (F0) | Media | "¿Sus empleados se dividen en vendedores y almacenistas con tareas distintas, o todos hacen de todo? ¿Un almacenista puede vender si hace falta?" |
| E-05 | Modelo de sucursal y compras (F0/F2/F3) | **Bloqueante** | "¿Tiene un depósito central separado de las tiendas, o la 'central' es una de las sucursales que también vende al público? ¿Toda la mercadería comprada entra primero a la central, o un proveedor puede entregar directo en una sucursal?" |

### Fase 1: catálogo y buscador

| ID | Bloquea | Sev. | Pregunta exacta |
|---|---|---|---|
| E-35 | Importador y seed (F1) | **Bloqueante** | "¿Dónde está hoy la lista de productos: Excel, cuaderno u otro sistema? ¿Puede pasarnos una copia, aunque esté desordenada? ¿Cuántos productos distintos tiene, aproximadamente?" |
| E-29 | Equivalencias (F1) | Alta | "Si el repuesto A sirve en lugar del B, ¿siempre sirve también el B en lugar del A? Si A equivale a B y B equivale a C, ¿A equivale a C? ¿Quién en la tienda sabe y decide qué repuestos son equivalentes? Cuando el cliente pide algo que no hay en esta sucursal, ¿qué se ofrece primero: un equivalente que sí hay aquí, o traer el original de otra sucursal?" |
| E-30 | Precios (F1/F4) | Alta | "¿Tiene un solo precio por producto, o precios distintos para mayoristas, mecánicos o talleres? ¿El precio es el mismo en todas las sucursales? ¿Los precios se fijan en bolivianos o en dólares? ¿Quién puede cambiar un precio?" |
| E-34 | Estado del producto (F1) | Media | "Si un producto se deja de traer, ¿se puede seguir vendiendo lo que queda en stock?" |
| E-36 | Vehículos (F1) | Alta | "¿Tienen anotado para qué vehículos sirve cada repuesto (marca, modelo, años, motor)? ¿Lo saben de memoria los vendedores, viene en el catálogo del proveedor, o no se registra?" |

### Fase 2: inventario

| ID | Bloquea | Sev. | Pregunta exacta |
|---|---|---|---|
| E-06 | Esquema de kardex (F2) | **Bloqueante** | "¿Un mismo repuesto puede estar guardado en dos lugares de la misma sucursal, por ejemplo unas unidades en vitrina y otras en el depósito de atrás? ¿Cómo anotan hoy una ubicación? Deme tres ejemplos reales." |
| E-07 | Restricción de stock (F2) | Alta | "Si el sistema dice que hay 0 unidades pero el vendedor tiene una en la mano, ¿qué prefiere: que el sistema no deje vender hasta que alguien corrija el stock, o que deje vender y avise para revisar después?" |
| E-08 | Carga inicial (F2) | **Bloqueante para el piloto** | "Para la mercadería que ya tiene hoy, ¿conoce el costo de cada producto, por facturas o Excel? Si no, ¿qué costo usamos para empezar?" |
| E-19 | Transferencias (F2) | Alta | "Cuando una sucursal pide mercadería a otra, ¿alguien tiene que aprobar el pedido antes de enviarlo? ¿Quién? ¿Quién puede cancelar un pedido? ¿La sucursal que envía puede mandar menos de lo pedido?" |
| E-20 | Incidencias (F2) | Alta | "Si llega menos (o más) de lo que se envió, ¿quién lo resuelve y en cuánto tiempo? Mientras tanto, ¿la diferencia cuenta como stock de alguna sucursal?" |
| E-21 | Ajustes (F2) | Media | "Cuando un empleado corrige el stock (por rotura, pérdida o error), ¿a partir de qué monto en bolivianos quiere aprobarlo usted antes de que se aplique?" |
| E-37 | Conteo (F2/v1.1) | Media | "Cuando hacen un conteo, ¿se deja de vender en esa sucursal o se cuenta mientras se atiende?" |

### Fase 3: compras y costo real

| ID | Bloquea | Sev. | Pregunta exacta |
|---|---|---|---|
| E-09 | Costeo (F3) | Alta | "Si compró 10 filtros a Bs 50 y después 10 a Bs 60, para calcular su ganancia, ¿quiere usar el promedio (Bs 55) o el último precio (Bs 60)?" |
| E-10 | Prorrateo (F3) | **Bloqueante** | "Cuando paga flete o aduana por un pedido, ¿cómo lo reparte entre los productos: según lo que vale cada uno, según cuántas unidades son, o según cuánto pesan? ¿La factura del flete o de la aduana llega junto con la mercadería o semanas después? ¿Un pedido llega a veces en varias entregas?" |
| E-11 | Permisos de compras (F3) | Alta | "Cuando llega mercadería, ¿quién la recibe y quién anota cuánto costó? ¿Puede ser la misma persona, o el almacenista solo cuenta y ubica, y usted u otro carga los costos?" |
| E-13b | Tipo de cambio (F3) | Media | "¿Qué tipo de cambio usa para sus compras en dólares: el oficial, el del día en que pagó o el que le cobra su proveedor? ¿Quién lo actualiza y cada cuánto?" |

### Fase 4: venta, margen, anulación y devolución

| ID | Bloquea | Sev. | Pregunta exacta |
|---|---|---|---|
| E-01 | Cálculo de margen (F4) | **Bloqueante** | "Si un repuesto le costó Bs 100 y lo vende a Bs 130, ¿usted dice que gana 30 % (sobre el costo) o 23 % (sobre el precio de venta)? El margen mínimo que quiere configurar, ¿lo piensa en cuál de las dos formas?" |
| E-02 | Cálculo de margen (F4) | **Bloqueante** | "¿Los precios que cobra en mostrador ya incluyen IVA? ¿Todas las ventas llevan factura física o solo algunas? Para la alerta de margen, ¿el sistema compara el precio completo contra el costo, o primero descuenta los impuestos?" |
| E-03 | Margen mínimo (F4) | Alta | "¿El margen mínimo es uno solo para toda la tienda, uno por categoría (filtros, frenos…) o uno por producto? Si hay varios, ¿cuál manda?" |
| E-04 | Autorización (F4) | Alta | "Si un vendedor quiere vender por debajo del margen mínimo, ¿quién puede autorizarlo: solo usted, cualquier administrador o un encargado de sucursal? ¿Tiene que estar presente y teclear su PIN en el mostrador, o puede autorizar desde su celular a distancia?" |
| E-32 | Descuentos (F4) | Media | "¿Un vendedor puede hacer descuentos por su cuenta? ¿Hasta cuánto, sin pedir permiso?" |
| E-12 | Cliente (F4) | Media | "¿Se puede vender sin registrar quién es el cliente?" |
| E-13 | Cobro (F4) | **Bloqueante** | "¿Con qué medios le pagan: efectivo, QR, transferencia, tarjeta, otro? ¿Un cliente puede pagar una venta con dos medios a la vez, por ejemplo parte en efectivo y parte por QR?" |
| E-14 | Crédito (F4) | **Bloqueante** | "¿Vende a crédito (el cliente paga después)? ¿A quiénes y cómo lo controla hoy?" |
| E-31 | Caja y cotizaciones (F4) | Alta | "¿Hace cierre de caja al final del día, contando el efectivo? ¿Hace cotizaciones o aparta repuestos para un cliente que vuelve después?" |
| E-15 | Devolución (F4) | **Bloqueante** | "Cuando un cliente devuelve un repuesto, ¿le devuelve el dinero, le deja un saldo a favor, o solo lo cambia por otro?" |
| E-16 | Devolución (F4) | Alta | "¿Hasta cuántos días después de la compra acepta devoluciones?" |
| E-17 | Anulación (F4) | Alta | "Anular es deshacer una venta por error. ¿Hasta cuándo se puede anular: el mismo día, hasta el cierre de caja, o más tarde?" |
| E-18 | Anulación (F4) | Alta | "Si de una venta ya se devolvió una parte, ¿se puede anular el resto o solo devolverlo?" |
| E-26 | Hardware (F4) | Alta | "¿Qué hay en cada mostrador: PC, tablet, celular? ¿Tienen lector de código de barras y de qué tipo (USB, inalámbrico)? ¿Tienen impresora de tickets? ¿De qué marca?" |
| E-27 | Comprobante (F4) | Media | "El comprobante interno, ¿se imprime siempre, se envía por WhatsApp o ambos? ¿Qué datos debe llevar?" |
| E-33 | Numeración (F4) | Media | "¿El número de la nota de venta debe ser correlativo por sucursal o uno solo para toda la empresa?" |

### Fase 5 y administración

| ID | Bloquea | Sev. | Pregunta exacta |
|---|---|---|---|
| E-22 | Doble aprobación de permisos (F12) | Baja | "¿Cuántos administradores habrá? Si un administrador cambia los permisos de alguien, ¿quiere que otro administrador lo apruebe?" |
| E-38 | Fuera del sistema, para ti | **Bloqueante** | (Para ti, no para el dueño) ¿Quién programa, quién revisa el código, quién prueba en tienda, cuántas horas por semana y con qué presupuesto de hosting? |

**Las que mueven la fecha si se retrasan**: E-25, E-05, E-06, E-35, E-01, E-02, E-10, E-13, E-14, E-15 y E-38. El efecto de cada una está en `docs/alcance-realista.md` §5.
