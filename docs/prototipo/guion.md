# Guion de la demostración al dueño (15 minutos)

Prototipo en la rama `proto/dueno`: solo pantalla, en el navegador, con datos inventados. Lo único que se guarda son los apuntes, y solo en ese navegador.

## Antes de empezar

Con el repositorio ya instalado, no hace falta internet ni Docker:

```bash
pnpm --filter @sisrep/web dev
```

Abre la dirección que imprime (normalmente `http://localhost:5173`). Ten a mano `docs/prototipo/capturas/` por si algo falla, y las [preguntas](preguntas-dueno.md).

**Regla de toda la reunión:** es una maqueta. Enseña cómo trabajaría el sistema, no cuánto falta. Ningún precio, costo, código o compatibilidad de la pantalla es real.

## Minuto a minuto

| Min. | Qué hacer | Qué decir | Respaldo |
|---|---|---|---|
| 0–1 | Señala el aviso amarillo | "Esto es una maqueta con datos inventados. Quiero ver si esto es lo que usted imaginó; lo que no le sirva, lo cambiamos." | `01-inicio.png` |
| 1–4 | Busca `0 986-AF 0143`; después `0986af0143`; después `90915 yzzd2` | "Un solo cuadro. Da igual cómo venga escrito el código, con espacios o guiones, y sea interno, original o del proveedor." | `02-busqueda-por-codigo.png` |
| | Busca `corolla 2010 filtro aceite`; después `bujia sportage`, sin tilde | "También por vehículo y año. Las tildes no importan." | `03-busqueda-por-vehiculo.png` |
| 4–6 | Señala stock y ubicación en un resultado | "Cada repuesto dice cuánto hay y dónde está exactamente." **Pregúntale** cómo nombra hoy sus estantes | |
| 6–8 | Busca `pastillas hilux 2012`. Akebono está sin stock: clic en **Equivalentes con stock** | "El cliente pide uno que no tiene. Con un clic ve cuál sí hay y dónde está." | `04-equivalentes-con-stock.png` |
| 8–10 | Pestaña **Ingreso de mercadería**. Cambia Flete de 320 a 600 y mira cómo se mueve el costo real | "Sumamos flete y aduana a la compra para saber cuánto le cuesta de verdad cada repuesto. Aquí se reparte según el valor: ¿usted lo reparte así?" Señala la etiqueta: la fórmula del margen la confirma el contador | `08-ingreso-costo-real.png` |
| 10–13 | **Mostrador**: vuelve a `pastillas hilux 2012` y agrega TRW a la venta. Baja el precio a `223` | "Si el precio queda bajo el mínimo, el sistema avisa y muestra el cálculo." | `06-alerta-de-margen.png` |
| | **Pedir autorización** → **Aprobar**. Cambia el precio en 1 | "La autorización vale solo para ese precio, cantidad y líneas. Si algo cambia, hay que pedirla de nuevo." | `07-autorizacion-simulada.png` |
| | Vuelve a autorizar y **Confirmar venta simulada**. Mira que el stock baja de 24 a 23 | "Aquí se registraría la venta y bajaría el stock." | |
| 13–14 | Cambia el perfil a **Empleado** | "El empleado vende y ve dónde está cada repuesto, pero no ve costos ni márgenes. En el ingreso, registra cantidad y ubicación sin ver lo que costó." | `05-empleado-sin-costos.png` |
| 14–15 | Pestaña **Apuntes** | "¿Qué le falta? ¿Qué le sobra?" Sigue con las preguntas y anota ahí la respuesta y lo que se decide; si ve un dato equivocado, va en **Correcciones de datos** | `09-apuntes.png` |

## Qué no prometer

- **Fechas:** esto no acorta el plan; el login, los permisos reales, el inventario y los respaldos todavía no están en esta pantalla.
- **Margen:** la fórmula es un supuesto hasta que la confirme el contador.
- **Compatibilidades y códigos:** tienen forma real, pero son inventados. Si reconoce un error, es una buena señal de que entendió: anótalo y sigue.

## Limitaciones que conviene conocer

- Al recargar la página se pierden ventas, autorizaciones y stock. Los apuntes no: quedan en ese navegador, y se pueden imprimir con el botón **Imprimir**.
- El perfil se cambia con un botón. En el sistema real depende de quién inició sesión.
- La autorización se aprueba con un clic y sin PIN ni usuario: solo muestra el momento en que se pediría.
- Una sola ubicación: no hay stock por sucursal ni transferencias.
