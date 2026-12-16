# Propuesta visual del mostrador: 3 variantes

Rama `ui/mostrador`. Este archivo es para elegir una variante. Todavía no cambia nada de la aplicación.

## Cómo están hechos hoy los estilos de `apps/web`

1. Hay un solo archivo de tokens, `src/design/tokens.css` (ADR-010). Define color, tipografía, espacio, radio, movimiento y el objetivo mínimo de 44 px.
2. `src/design/base.css` importa los tokens y fija el reset, la fuente del `body` y el foco visible (contorno de 2 px), que vale para toda la app.
3. Cada componente y cada pantalla tiene su CSS Module (`*.module.css`). En el build sus clases quedan como `_card_<hash>_<línea>`. Son unos 1.300 renglones en total.
4. Los componentes compartidos están en `src/design/`: `Button`, `Field`, `Select`, `Card`, `Dialog`, `Notice`, `Form` y `Countdown`. Las tablas, el menú y las tarjetas de búsqueda tienen su CSS propio en cada pantalla.
5. Hay tests que protegen los tokens:
   - `no-literals.test.ts` no deja colores ni duraciones literales fuera de `tokens.css`.
   - `tokens.test.ts` exige contraste AA y que el objetivo mínimo sea de 44 px.
6. El marco del mostrador es `CounterLayout`. Tiene el menú de texto, sin iconos, con la pantalla actual en azul, el selector de sucursal y el botón «Salir». Marca `data-mode="counter"`, lo que apaga las animaciones.
7. La paleta es sobria: fondo gris claro, superficies blancas, acento azul `#14508c`, y advertencia, peligro y éxito con fondos suaves.
8. La letra es `system-ui`/Segoe UI de 15 px. Hay cuatro tamaños (13, 15, 18 y 24 px) y dos pesos.
9. El contenido tiene un ancho máximo de 72 rem (1.152 px). En una pantalla de 1920 px sobra mucho margen a los costados.
10. No hay librería de UI ni de iconos. En pantalla no hay sombras ni imágenes. Precio y total usan el mismo cuerpo de letra que el resto, solo en negrita.

## Variantes

Cada variante es una hoja de CSS (`variantes/*.css`) que se inyectó sobre la app real durante el ensayo de la demo. Así se capturó la misma pantalla, con los mismos datos, en las cuatro versiones. Las tres cambian solo la paleta, la densidad y la tipografía. El resto del punto 5 (tarjetas con insignia de stock, pista de teclas, menú con iconos, estado vacío) se construye después, sobre la variante que elijas.

| | A · Sobria | B · Contraste alto | C · Densa |
|---|---|---|---|
| Paleta | El azul de hoy, más profundo. Fondo gris azulado y tarjetas con sombra suave | Cabecera azul noche con borde y pestaña activa en ámbar. El foco es un contorno ámbar de 3 px | Verde petróleo en la cabecera y el acento. Tablas con filas alternas |
| Densidad | Media, con algo más de aire en las tarjetas | Holgada: más espacio entre bloques | Compacta. Usa el ancho completo hasta 1.536 px. Los controles siguen en 44 px |
| Tipografía | Segoe UI de 16 px. Precio de 28 px en color de acento y total de 32 px | Segoe UI de 17 px. Precio de 32 px y total de 40 px sobre bloque oscuro | Segoe UI de 14 px. Números en Bahnschrift, que viene con Windows, con cifras de ancho fijo |
| A favor | Es el cambio más chico y se ve más ordenado | Se lee a un metro y con luz fuerte, y el total no se pierde | Entra más por pantalla y está pensada para quien vende todo el día |
| En contra | Cambia poco | A 1366x768, «Cobrar (F9)» queda bajo el borde y hay que desplazarse | La letra es chica para leer de lejos. Bahnschrift solo existe en Windows |

## Capturas lado a lado (Actual · A · B · C)

- Búsqueda por OEM, con un producto sin stock y sus equivalentes: [02-busqueda-oem-equivalentes.png](02-busqueda-oem-equivalentes.png)
- Búsqueda por vehículo: [02-busqueda-vehiculo.png](02-busqueda-vehiculo.png)
- Venta rápida con 3 ítems, a 1366x768: [03-venta-tres-items.png](03-venta-tres-items.png)
- Venta rápida con 3 ítems, a 1920x1080: [03-venta-tres-items-1920.png](03-venta-tres-items-1920.png)
- Venta rápida recién cobrada: [03-venta-cobrada.png](03-venta-cobrada.png)

Las capturas de cada pantalla tal como está hoy, a 1366x768, están en [`../ui-antes/`](../ui-antes/). La venta también está a 1920x1080.

## Cómo se regeneran

```powershell
$env:DEMO_CAPTURAS = "$env:TEMP\capturas"; $env:DEMO_VARIANTES = "docs\informes\ui-opciones\variantes"; pnpm demo:ensayo
```

`DEMO_CAPTURAS` guarda las capturas del ensayo (`apps/web/e2e/demo/capturas.ts`). Sin esa variable, el ensayo no captura nada. Las cuadrículas 2x2 se armaron a partir de esas capturas con un script de una sola vez, que no está en el repo.
