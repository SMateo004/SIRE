# Alta de producto guiada

**Margen** = (precio − precio × (IVA + IT) − costo unitario real) ÷ precio, la misma fórmula que la venta (`lineMargin` en `apps/api/src/modules/sales/internal/domain/margin.ts`, lectura A de D-04); el precio por margen objetivo es esa fórmula despejada (`priceForMargin`: costo ÷ (1 − IVA − IT − margen), 4 decimales hacia arriba).

## Qué reutiliza (no hay una segunda fórmula)

| Cálculo | Dónde vive | Quién lo usa |
|---|---|---|
| Margen de un precio | `lineMargin` (ventas) | venta, vista previa de margen, alta guiada |
| Precio por margen objetivo | `priceForMargin`, junto a `lineMargin`, con las mismas cargas (`chargeRate`) | alta guiada |
| Margen mínimo que aplica | `resolveMinMargin`: producto > categoría > global | venta, vista previa, alta guiada |
| IVA e IT vigentes | `taxesAt` (configuración versionada) o D-04 por defecto | venta, vista previa, alta guiada |
| Costo unitario real | `allocateExtraCosts` + `realUnitCosts` (`packages/shared/costing.ts`) | compras, vista previa de la compra, alta guiada |

## API

- `POST /api/v1/productos/alta-guiada/calculo` (precio.editar + compra.registrar_costo + margen.ver): no guarda nada. Recibe compra, cantidad, flete, aduana y otros, y **uno** de: `price` (devuelve el margen) o `targetMargin` (devuelve el precio). Responde el desglose del costo, el precio, el margen y el mínimo que aplica.
- `POST /api/v1/productos/alta-guiada` (producto.crear + precio.editar + compra.registrar_costo + stock.ajustar en la sucursal): producto, precio aprobado, `INITIAL_STOCK` en el kardex al costo unitario real y auditoría, en **una** transacción. Rechaza (422) lo mismo que bloquea la pantalla: falta un obligatorio (nombre, sucursal, ubicación, cantidad, costo de compra, precio), la zona no está en la lista (`LOCATION_NOT_LISTED`), el precio queda bajo el margen mínimo (`BELOW_MIN_MARGIN`) o el margen objetivo es imposible (`MARGIN_UNREACHABLE`).
- `POST /api/v1/productos` sigue igual (importador, tests y clientes anteriores).

## Antes y después

Capturas de la demo propia `sisrep_demo_alta` (puerto 8094), como ADMIN, a 1366 × 768.

| Antes | Después |
|---|---|
| ![Alta anterior, vacía](alta-producto/antes-vacio.png) | ![Alta guiada, vacía: «Crear producto» deshabilitado y la lista de lo que falta](alta-producto/despues-vacio.png) |
| ![Alta anterior, llena: ubicación en texto libre, sin costo de ingreso ni margen](alta-producto/antes-lleno.png) | ![Alta guiada, llena: costo unitario Bs 40,7500 con su desglose; margen objetivo 25 % → Bs 69,0678](alta-producto/despues-lleno.png) |
| | ![Por precio Bs 50: margen 2,5 %, menor que el mínimo global (20 %); el botón queda bloqueado](alta-producto/despues-bajo-minimo.png) |
| | ![Creado a Bs 65,26 con 10 u. en A-01-1; fecha y creador visibles en la edición](alta-producto/despues-creado.png) |

## Verificación

| Qué | Resultado |
|---|---|
| Unitarios API | 476 pasan. `price-for-margin.test.ts` (156,25; 65,2543; 80,4224; 17,2281; margen inalcanzable) y `setup-cost.test.ts` (40,7500; 10,6666; 12,3593; igual a una compra de un ítem) fallaban antes de implementar |
| Integración API | `guided-setup.int.test.ts`: 12 pasan; fallaban antes. Incluye rechazo de cada obligatorio, zona fuera de la lista, margen bajo el mínimo (con y sin `margen.ver`), 403 sin `compra.registrar_costo` y reversión completa forzando un fallo en la auditoría |
| Unitarios web | 438 pasan; `GuidedCreate.test.tsx` (botón deshabilitado con la lista de faltantes, bloqueo bajo el mínimo, sucursal activa) y `guided-rules.test.ts` |
| Mutaciones | AP-M1…AP-M9 (precio por margen, prorrateo, bloqueo en la API) y W-AP1…W-AP5 (pantalla): 14/14 muertas |
| E2E | 19/19 con el alta guiada (`node scripts/e2e-local.mjs`) |
| demo:ensayo | 14/14 pasos, en una base propia (`sisrep_demo_ensayo_alta`, 8096) borrada al final |

## Lo que no verifiqué

- **E2E y demo:ensayo corrieron antes del último commit** (`3f81a5c`, solo el texto del aviso: «menor que el margen mínimo»). Después de ese cambio volví a correr los tests de producto en la web (28) y la integración del alta guiada (12), y tomé las capturas con ese código; ni E2E ni demo:ensayo leen ese texto.
- La primera corrida de los tests de producto en la web, después de ese cambio, dio 8 pasan y 2 errores sin detalle; la segunda, 28 de 28. No investigué la causa (probable arranque en frío).
- La pantalla con un usuario que tiene `producto.crear` pero no `margen.ver` ni `compra.registrar_costo` solo está probada con tests unitarios (aviso de permisos faltantes), no en la demo.
- El mensaje del 422 de la API muestra el precio como «65.26 Bs» (punto, Bs detrás); la pantalla dice «Bs 65,26». No lo cambié.
- Lectores de pantalla reales: solo axe en E2E (admin-config) y roles/etiquetas en los tests.
- Rendimiento del cálculo mientras se escribe con red lenta: no medido.
- Los cinco [SUPUESTO] de PLAN.md §1 (zona nueva explícita, bloqueo frente al aviso de F13, redondeo hacia arriba, sin productos sin stock desde esta pantalla, desglose del costo fuera de la auditoría) siguen esperando al dueño.
