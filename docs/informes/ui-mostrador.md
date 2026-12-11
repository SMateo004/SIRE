# Rediseño visual del mostrador (rama `ui/mostrador`)

El dueño eligió la variante **A · Sobria** ([ui-opciones/](ui-opciones/README.md)) con dos cambios tomados de la B:

- El total de la venta va en un bloque oscuro y grande, y «Cobrar (F9)» queda a la vista sin desplazarse a 1366x768.
- El contorno de foco mide 3 px y mantiene el contraste AA.

Solo cambian la apariencia y la estructura visual. Lógica de negocio, permisos y API quedan igual.

## Commits

| Commit | Bloque |
|---|---|
| `a1bb050` | Propuesta: capturas del estado anterior y tres variantes |
| `cc14aaf` | `DEMO_DATABASE` para ensayar con una base propia sin pisar `sisrep_demo` |
| `eb99403` | Capa global: tokens, tablas, avisos, menú lateral con iconos y foco de 3 px |
| `f38e490` | Búsqueda: precio grande, insignia de stock, ubicación destacada y equivalentes visibles |
| `874959a` | Venta rápida: total en bloque oscuro, línea activa, pista de teclas y guía vacía |

## Antes y después

Hay una imagen por pantalla en [ui-antes-despues/](ui-antes-despues/). Todas están a 1366x768, salvo `03-venta-tres-items-1920.png`, que está a 1920x1080. Las capturas sueltas están en [ui-antes/](ui-antes/) y [ui-despues/](ui-despues/). Todas salen del ensayo de la demo, con los mismos datos.

## Selectores de test que cambiaron, y por qué

| Test | Antes | Ahora | Por qué |
|---|---|---|---|
| `SearchScreen.test.tsx`, `e2e/counter.spec.ts`, ensayo de la demo | Clic en «Ver equivalentes con stock» | Sin clic: la lista «Equivalentes con stock» aparece sola | Se pidió que los equivalentes se vean cuando no hay stock. La tarjeta los pide a la misma API al mostrarse. Si la llamada falla, aparece «Reintentar». |
| `SaleScreen.test.tsx` | `getByText('Total estimado: Bs 135,50')` | «Total estimado» y «Bs 135,50» por separado, dentro de la región «Cobro» | El rótulo y el monto van en dos piezas para poder mostrar el monto grande. |
| `base.test.ts` | El contorno debía estar escrito en px | Acepta `outline: var(--focus-width) solid var(--color-focus)` | El grosor ahora vive en el token. `tokens.test.ts` exige que mida 3 px o más. |

Los nombres accesibles de menú, botones, campos y tablas no cambiaron. Los iconos son decorativos (`aria-hidden`).

## Verificado

- Web: typecheck, lint, formato y unitarios (413 tests). Esto incluye:
  - el contraste AA de las parejas de color nuevas;
  - el foco de 3 px o más;
  - los 44 px de los controles.
- E2E completo contra una base temporal en la PostgreSQL local (`scripts/e2e-local.mjs`): 19 pasan y 2 se saltan. Los dos saltados son `single-origin.spec.ts`, que se salta por su propia condición. axe no encontró fallos AA en las pantallas que recorre.
- Ensayo `demo:ensayo` sobre una base propia (`DEMO_DATABASE=sisrep_demo_ui`, puerto 8091): pasan los 15 pasos y las capturas salen de esa corrida. No se tocó `sisrep_demo`.

## Sin verificar

- Edge y el monitor real de la PC de la reunión. Las capturas son de Chromium de Playwright y en pantalla 100 %, sin el zoom de Windows al 125 %.
- Con escala de Windows al 125 %, la ventana de 1366 tiene unos 1093 px útiles. Por debajo de 1280 px (80 rem) la venta pasa a una columna y «Cobrar» puede quedar bajo el borde.
- Ventas con muchas líneas. El bloque de cobro queda fijo arriba a la derecha, pero solo se probaron 3 líneas.
- Las pantallas fuera del guion (Productos, Compra, Configuración, Cotización) solo se recorrieron en el E2E. No hay capturas de ellas.
- La impresión en papel de la cotización. El ensayo solo comprueba que el menú y la sesión no salen al imprimir.
- La fuente «Segoe UI Variable» existe solo en Windows 11. En Windows 10 se usa Segoe UI, que es la que aparece en las capturas.
- CI (GitHub Actions) no corrió.
