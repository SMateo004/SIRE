# Correcciones de la auditoría de flujos admin

Rama `flujos/correcciones-admin`, desde `ux/coherencia`. Corrige lo que encontró [flujos-admin.md](flujos-admin.md). Las cuatro reglas que pedían una decisión las tomó el responsable el 2026-12-03, y están anotadas en `PLAN.md` §1:

- **Costo unitario:** mayor que 0 en todo el sistema.
- **Ubicación:** hasta 60 caracteres.
- **Motivo:** 3 letras o más.
- **Precio bajo el mínimo:** se avisa y se pide confirmar.

## Qué se corrigió (un commit por pantalla o corrección)

| Commit | Qué |
|---|---|
| `2291e08` | **Reglas comunes en la API y en la web**, desde `@sisrep/shared` (`LOCATION_MAX_LENGTH`, `REASON_MIN_LENGTH`, `isPositiveCostText`). El **costo > 0** vale en la compra, el ajuste, el stock inicial del alta en un paso, el alta guiada y el importador. La **ubicación de 60 caracteres** vale en el catálogo (antes 40), el importador (antes 100, ahora con el error `LOCATION_TOO_LONG`), la compra y el inventario. El **motivo de 3 letras o más** vale para anular, devolver, revertir un lote, reubicar y ajustar; la autorización bajo el margen conserva 1 |
| `7107212` | **Cambio de precio (F13) con el margen de cada sucursal.** `POST /productos/:id/precio/vista` calcula el margen en cada sucursal que tiene costo. Bajo el mínimo, `POST /productos/:id/precio` responde 422 `PRICE_BELOW_MINIMUM` si no recibe `confirmBelowMinimum`; con la confirmación, lo aprueba y lo deja en la auditoría. La pantalla muestra el margen mientras se escribe, avisa y pide confirmar. También arregla un error 500 que había con margen negativo (`money()` rechazaba los negativos), en la API (alta guiada) y en la web |
| `5445217` | **Ubicación de la lista o «Ubicación nueva…»** en la edición (sucursales sin ubicación) y al reubicar, con el mismo selector del alta guiada (`LocationPicker`). Antes era texto libre que creaba la ubicación sin avisar |
| `06199cc` | **Seguridad:** la auditoría del precio guarda solo `belowMinimum` y las sucursales afectadas, no los márgenes (con un margen y un precio se despeja el costo). La vista previa exige `margen.ver` |
| `9df85d7` | **Compra:** ubicación de la lista por línea («La que ya tiene», una existente o una nueva); los montos aceptan coma decimal; un costo 0 aparece en «Falta completar»; «Registrar compra» pide confirmar, porque una compra registrada no se anula |
| `21438fb` | **Devolución** confirmada en un diálogo, igual que la anulación |
| `4fad4fa` | **«Aplicar lote»** confirmado, con cuántos productos y unidades entran, igual que «Revertir» |
| `0557015` | Pasar un producto a **«Descontinuado»** pide confirmar: un producto descontinuado no se vende ni se cotiza (`assertSellable`) |
| `2b88f25` | **Cierre de caja** confirmado, con lo contado, lo esperado y la diferencia. También pasa con «Registrar corrección» |
| `4606bdb` | El menú ofrece **Compra** solo con `compra.recepcionar` en la sucursal activa, porque la API lo exige |
| `270a73d` | El texto de la API decía que se anula «una venta del día», pero la API anula ventas de cualquier fecha. Se corrigió el texto |

Ninguna corrección agregó migraciones. El margen por sucursal se calcula al momento del cambio y no se guarda en `price_history`, porque con el costo por sucursal no hay un margen único que guardar (V-19).

## Cambios en el E2E y la demo, y su razón

Ninguno cambia lo que se verifica. Solo agregan el clic que piden las confirmaciones nuevas, o siguen el selector de ubicación nuevo.

| Archivo | Cambio | Razón |
|---|---|---|
| `counter.spec.ts` | La ubicación al editar se elige con `selectOption` o con «Ubicación nueva…» y su código | Ya no es texto libre (`5445217`) |
| `counter.spec.ts`, `admin-config.spec.ts`, demo paso 4 | Clic en «Sí, registrar» después de «Registrar compra» | Confirmación de la compra (`9df85d7`) |
| `counter.spec.ts`, demo (devolución) | Clic en «Sí, devolver» | Confirmación de la devolución (`21438fb`) |
| `import.spec.ts`, demo (importación) | Clic en «Sí, aplicar» | Confirmación de «Aplicar lote» (`4fad4fa`) |
| demo (caja) | Clic en «Sí, cerrar caja» | Confirmación del cierre (`2b88f25`). El E2E no cierra caja |

## Pruebas

- **Unitarios web:** 44 archivos, 475 pruebas, todas pasan. Lint y `tsc --noEmit` sin errores.
- **Unitarios API:** 56 archivos, 479 pruebas, todas pasan.
- **Integración API:** 45 archivos pasan y 2 se saltan, como antes (390 pruebas pasan y 2 se saltan). Incluye el precio bajo el mínimo con y sin confirmación, y el 403 de la vista previa sin `margen.ver`.
- **E2E:** 19 pasan y 2 se saltan (`single-origin`, como antes), en una base propia.
- **demo:ensayo:** los 15 pasos dan «ok», en `sisrep_demo_ensayo_flujos`, puerto 8099. Al terminar, el ensayo borró su base.
- **`pnpm build`:** sin errores.

## Preguntas abiertas (también en `PLAN.md` §1)

- **[SUPUESTO] Margen por sucursal.** El aviso del precio sale si el precio queda bajo el mínimo en alguna sucursal con costo. ¿O debe mirar solo la central?
- **Devolución y ubicación.** `CLAUDE.md` §3 dice «sucursal y ubicación indicadas», y D-07 da una sola ubicación por sucursal. Hoy se repone en la ubicación de la línea vendida, sin elegir.
- **Anulación.** Se aceptan ventas de cualquier fecha. ¿Debe limitarse al día, o a la caja todavía abierta?

## Lo que no se hizo o no verifiqué

- **Sin control de margen en dos altas.** `POST /productos` (alta en un paso, sin pantalla) no revisa el margen del precio. `POST /productos/alta-guiada` no exige `margen.ver`, aunque su respuesta no lleva el margen sin ese permiso.
- **Sin aviso de margen por línea en la compra:** un costo nuevo puede dejar el precio vigente bajo el mínimo sin avisar. Tampoco hay aviso cuando el margen propio editado deja el precio vigente bajo el mínimo.
- **La caja sigue calculando la diferencia en la web** (`cashDifference`, en decimal, igual que la API). El valor que se guarda es el que calcula la API al cerrar. Para mostrar el valor de la API antes de cerrar haría falta un endpoint de vista previa.
- **Ubicación de las líneas de la compra:** la lista es la de la sucursal activa, que es la sucursal de la compra.
- **Pantallas no revisadas:** transferencias, ajuste, configuración de márgenes y cargas, y usuarios y roles (E-28). Siguen como las describe la auditoría. Tampoco se agregó el enlace «Reubicar» desde la fila de Stock, ni la coma decimal en el tipo de cambio.
- **Importador:** sigue redondeando costos con más de 4 decimales (pregunta del importador en `PLAN.md`).
- **Vista previa del precio sin rate limiting:** la protegen la sesión y `margen.ver`.
- **No probé** con un lector de pantalla ni con un navegador en español.
- **No hice push.**
