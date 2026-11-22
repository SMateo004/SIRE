# Informe: C-7, configuración del ADMIN y caja del día

Rama `feat/configuracion-caja` en `C:\w4`, creada desde `1edd330` (`feat/mostrador-web`). Fecha: 2026-11-22. Sin push.

## Guía de lectura por riesgo

El orden va de mayor a menor riesgo:
- primero, lo que cambia quién ve costos o quién cambia reglas de dinero;
- después, lo que es nuevo pero solo lee;
- al final, lo que no se verificó.

### 1. Riesgo alto: C-7, quién ve el costo real en la compra

- **Qué cambió:** las dos rutas de compras muestran el costo real a quien tenga `producto.ver_costo` **o** `compra.registrar_costo`. Antes lo mostraban solo con `producto.ver_costo`. Es lo que pide `CLAUDE.md` §4, que tiene precedencia sobre el pedido anterior.
- **Qué no cambió:** `compra.registrar_costo` sigue sin dar acceso a costos fuera de la compra. Con ese permiso solo, `GET /stock`, el kardex, el buscador y la caja siguen sin costo; el test lo comprueba.
- **Mecanismo:** `@SensitiveFields` acepta una lista de permisos, y alcanza con tener uno de ellos. Ninguna otra ruta usa la lista: todas siguen con un solo permiso.
- **Dónde leer:**
  - `apps/api/src/infra/http/route-access.ts`
  - `apps/api/src/modules/access/internal/sensitive-fields.interceptor.ts`
  - `apps/api/src/modules/purchases/internal/purchase.controller.ts` (`PURCHASE_COST_VIEWERS`)
  - `inventory-purchases.int.test.ts`
  - En la web: `canSeePurchaseCost` en `apps/web/src/counter/rules.ts`
- **Mutaciones que lo cubren:** M-C7 (API) y W-05 (web). Las dos mueren.

### 2. Riesgo alto: tasas de IVA e IT editables (cambian el margen de cada venta nueva)

- **Rutas:**
  - `PUT /configuracion/impuestos` pide `configuracion.gestionar`.
  - `PUT /configuracion/tipo-cambio` pide `tipo_cambio.gestionar`.
  - Los dos piden motivo, y cada cambio queda en la auditoría (`setting.changed`, con el antes y el después).
  - Guardar un valor igual al vigente no se audita.
- **Validación:**
  - Cada tasa entre 0 y 0,9999, con hasta 4 decimales.
  - IVA más IT tiene que quedar bajo 100 %.
  - Una entrada mal formada da 422, nunca 500: el refine usa `parseMoney`, que no lanza.
- **Efecto:** la venta lee las tasas de `sales.taxes`, como ya lo hacía, y congela en cada línea las que usó. Cambiarlas no altera las ventas pasadas.
- **Para decidir (MW-11):** `CLAUDE.md` §6 pide una tabla `regla_tributaria` versionada, con vigencias. Aquí el historial es el de la auditoría. No hay vigencias futuras: el cambio rige desde que se guarda.
- **Dónde leer:**
  - `apps/api/src/modules/settings/internal/settings.service.ts` y `settings.controller.ts`
  - `settings.int.test.ts`
- **Mutaciones que lo cubren:**
  - CF-01: impuestos sin `configuracion.gestionar`.
  - CF-02: la suma puede llegar a 100 %.
  - CF-03: el cambio no se audita.
  - CF-04: tipo de cambio sin `tipo_cambio.gestionar`.

### 3. Riesgo medio: el reporte del día muestra datos de cualquier sucursal

- **Ruta:** `GET /reportes/ventas-del-dia` pide `reporte.ver`.
- **Sucursal:** ese permiso es de organización, así que se puede pedir cualquier sucursal activa de la organización. Se usa la sucursal pedida o, si no se pide ninguna, la activa. Sin ninguna de las dos responde 422; una sucursal inexistente o inactiva, 404.
- **Costo:** el costo de lo vendido viaja solo con `producto.ver_costo`. En la web tampoco se muestra sin ese permiso, aunque llegue en la respuesta.
- **Cuentas (MW-13):**
  - El día es el de Bolivia (`America/La_Paz`), por la fecha de la venta.
  - Las anuladas se listan, pero no suman.
  - Las devoluciones del día se restan del efectivo esperado, porque la devolución no guarda la forma de pago.
- **Para decidir:** si el empleado debe ver solo su sucursal, `reporte.ver` tiene que pasar a ser de sucursal.
- **Dónde leer:**
  - `apps/api/src/modules/sales/internal/daily-report.service.ts` y `reports.controller.ts`
  - `daily-report.int.test.ts`
  - `apps/web/src/screens/cash/CashScreen.tsx`
- **Mutaciones que lo cubren:**
  - RP-01: las anuladas suman.
  - RP-02: las devoluciones no se restan.
  - RP-03: el costo viaja sin permiso.
  - RP-04: el reporte se ve con `venta.crear`.
  - W-22: la web muestra el costo sin permiso.

### 4. Riesgo medio: pantalla de configuración

- **Qué ve cada permiso:** cada sección se muestra solo con su permiso.

  | Sección | Permisos que pide |
  |---|---|
  | Márgenes (global y por categoría) | `precio.editar` y `margen.ver` |
  | Interruptor de venta bajo margen | `configuracion.gestionar` y `margen.ver` |
  | Impuestos | `configuracion.gestionar` |
  | Tipo de cambio | `tipo_cambio.gestionar` |

  Quien hace cumplir los permisos sigue siendo la API.
- **Márgenes:** usan las rutas de márgenes que ya existían. No se agregó ninguna ruta de márgenes.
- **Formato:** los porcentajes se escriben en la pantalla y viajan como tasa con 4 decimales.
- **Dónde leer:**
  - `apps/web/src/screens/config/ConfigScreen.tsx`
  - `configSections` en `rules.ts`
  - `apps/web/src/api/admin.ts`
- **Mutaciones que lo cubren:**
  - W-20: márgenes sin `margen.ver`.
  - W-21: impuestos sin `configuracion.gestionar`.

### 5. Riesgo bajo: tipo de cambio de referencia

- **Qué hace:** se guarda (bolivianos por 1 USD, 4 decimales) y se audita.
- **Qué no hace (MW-12):** ningún cálculo lo usa todavía, porque las compras son en BOB (decisión 25).

### 6. Lo que no se verificó

- **Sin CI ni push:** todo corrió en local.
- **Impuestos:** no hay tabla versionada con vigencias (MW-11).
- **Cierre de caja:**
  - No hay arqueo ni registro del cierre: no se puede cargar lo contado ni la diferencia.
  - Que la devolución se reintegra en efectivo es un supuesto (MW-13).
- **Tipo de cambio:** no se usa en ningún cálculo (MW-12).
- **E2E:** la categoría se crea por SQL, porque no hay pantalla de alta de categorías.
- **Corrida de mutaciones:** se hizo en dos partes, porque una interrupción cortó la primera. Esa interrupción dejó C-M09 aplicada: se detectó con `git diff` y se restauró antes de seguir. A-M03b corrió en las dos partes, y murió las dos veces.

## Commits

| Commit | Contenido |
|---|---|
| `5284d53` | C-7: `compra.registrar_costo` ve el costo real de su compra, con test de API y de web, y la mutación M-C7 |
| `ac97ad5` | API: impuestos y tipo de cambio configurables y auditados; reporte de ventas del día con cierre de caja |
| `a57e3e2` | Web: pantallas Configuración y Caja del día; mutaciones CF, RP y W-20 a W-22 |
| `53824b2` | E2E: el ADMIN configura todo y su venta aparece en la caja, con axe en las dos pantallas |
| (este) | Supuestos MW-11 a MW-13 e informe |

## Regresión (en serie, sobre `53824b2`)

- **Estáticos:** typecheck, lint y formato limpios.
- **Web unitarios:** 36 archivos, 356 tests.
- **API unitarios:** 39 archivos, 384 tests.
- **Integración de `packages/db`:** 8 archivos, 76 tests.
- **Integración de la API:** 31 archivos, 284 tests y 1 omitido (el de rendimiento, como siempre).
- **E2E:** 18 de 18, en 7,0 min. Incluye `admin-config.spec.ts`.

## Mutaciones

Se corrieron las 135 del script: las 96 anteriores, las 27 del mostrador (S y W) y las 12 nuevas (M-C7, CF-01 a CF-04, RP-01 a RP-04, W-20 a W-22). Se corrieron desde `apps/api`, con `node scripts/mutations.mjs`.

| Grupo | Muertas | Notas |
|---|---|---|
| A: costeo, kardex y compras (A-M01…A-M21, A-M03b) | 21 de 22 | A-M12 sobrevive por diseño |
| AN: anulación de compras (AN-01…AN-10) | 10 de 10 | |
| P: paginación y stock (P-01…P-05, P-M1) | 6 de 6 | |
| I, F, R, D | 16 de 16 | |
| C: catálogo (C-M01…C-M21) | 20 de 21 | C-M20 sobrevive por diseño |
| B: ventas (B-M1…B-M21) | 20 de 21 | B-M12 retirada |
| M-C7 | 1 de 1 | |
| S: buscador (S-01…S-08) | 8 de 8 | |
| W: web (W-01…W-22) | 22 de 22 | |
| CF: configuración (CF-01…CF-04) | 4 de 4 | |
| RP: reporte del día (RP-01…RP-04) | 4 de 4 | |
| **Total** | **132 de 135** | 2 sobreviven por diseño, 1 retirada; **ningún superviviente inesperado** |

**Supervivientes, las dos esperadas:**
- **A-M12** (sin comprobar el saldo antes de la salida): el `CHECK` de saldo no negativo de la base rechaza igual la salida, con el mismo 409.
- **C-M20** (margen de categoría sin el chequeo de `precio.editar` en el servicio): es defensa en profundidad. La ruta ya exige el permiso, así que quitarlo del servicio no cambia nada que se vea por HTTP.

**Retirada:**
- **B-M12** (anular fuera de la jornada): esa regla no existe desde el 2026-11-17.

**Estado después de la corrida:** el árbol de trabajo quedó limpio y no quedaron contenedores de prueba.
