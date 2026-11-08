# Guion de la demostración al dueño (60 minutos)

Prototipo en la rama `proto/dueno`: solo pantalla, en el navegador, con datos inventados. Lo único que se guarda son los apuntes, y solo en ese navegador.

Esta reunión es la **sesión A**. Las sesiones [B](sesion-b-costos-y-datos.md) y [C](sesion-c-contador.md) van aparte.

## Antes de empezar

Con el repositorio ya instalado, no hace falta internet ni Docker:

```bash
pnpm --filter @sisrep/web dev
```

Abre la dirección que imprime (`http://localhost:5173`). Solo escucha en este equipo. Ten a mano `docs/prototipo/capturas/` por si algo falla, y las [preguntas de la sesión A](sesion-a-demo-y-piloto.md). Imprime la [hoja para el dueño](hoja-sesion-a.html). Lleva también la [versión de una página](guion-una-pagina.html). Las estimaciones detrás de "poco", "medio" y "mucho" están en `docs/notas-internas-sesion-a.md`, en la rama `docs/ruta-urgente`: no las traigas a la reunión.

**Regla de toda la reunión:** es una maqueta. Enseña cómo trabajaría el sistema, no cuánto falta. Ningún precio, costo, código o compatibilidad de la pantalla es real.

## Minuto a minuto

| Min. | Qué hacer | Qué decir | Respaldo |
|---|---|---|---|
| 0–2 | Señala el aviso amarillo | "Esto es una maqueta con datos inventados. Quiero ver si esto es lo que usted imaginó; lo que no le sirva, lo cambiamos." | `01-inicio.png` |
| 2–8 | Busca `0 986-AF 0143`; después `0986af0143`; después `90915 yzzd2` | "Un solo cuadro. Da igual cómo venga escrito el código, con espacios o guiones, y sea interno, original o del proveedor." | `02-busqueda-por-codigo.png` |
| | Busca `corolla 2010 filtro aceite`; después `bujia sportage`, sin tilde. Deja que él escriba una búsqueda | "También por vehículo y año. Las tildes no importan." | `03-busqueda-por-vehiculo.png` |
| 8–11 | Señala stock y ubicación en un resultado | "Cada repuesto dice cuánto hay y dónde está exactamente." | |
| 11–15 | Busca `pastillas hilux 2012`. Akebono está sin stock: clic en **Equivalentes con stock** | "El cliente pide uno que no tiene. Con un clic ve cuál sí hay y dónde está." | `04-equivalentes-con-stock.png` |
| 15–20 | Pestaña **Ingreso de mercadería**. Cambia Flete de 320 a 600 y mira cómo se mueve el costo real | "Sumamos flete y aduana a la compra para saber cuánto le cuesta de verdad cada repuesto." Señala las etiquetas: el reparto y la fórmula se confirman en las sesiones B y C | `08-ingreso-costo-real.png` |
| 20–27 | **Mostrador**: vuelve a `pastillas hilux 2012` y agrega TRW a la venta. Baja el precio a `223` | "Si el precio queda bajo el mínimo, el sistema avisa y muestra el cálculo." | `06-alerta-de-margen.png` |
| | **Pedir autorización** → **Aprobar**. Cambia el precio en 1 | "La autorización vale solo para ese precio, cantidad y líneas. Si algo cambia, hay que pedirla de nuevo." | `07-autorizacion-simulada.png` |
| | Vuelve a autorizar y **Confirmar venta simulada**. Mira que el stock baja de 24 a 23 | "Aquí se registraría la venta y bajaría el stock." | |
| 27–30 | Cambia el perfil a **Empleado** | "El empleado vende y ve dónde está cada repuesto, pero no ve costos ni márgenes. En el ingreso, registra cantidad y ubicación sin ver lo que costó." | `05-empleado-sin-costos.png` |
| 30–32 | Pestaña **Apuntes**. [Sesión A](sesion-a-demo-y-piloto.md), pregunta 1: ¿la central vende al público o solo es almacén? | Lee las opciones tal como están escritas, sin recomendar ninguna. Anota la respuesta y lo que se decide | `09-apuntes.png` |
| 32–36 | Pregunta 2: quién queda registrado en cada venta | Primero pregunta cuánto se comparten las PC y las sesiones; después lee las dos opciones | |
| 36–42 | Pregunta 3: crédito, cierre de caja y cotizaciones, unos 2 minutos cada tema | Primero cómo lo hace hoy; después las opciones | |
| 42–48 | Preguntas 4 a 7, 1,5 minutos cada una | Un dato equivocado va en **Correcciones de datos**. Lo que no se resuelva en su tiempo se anota y sigue | |
| 48–56 | **Holgura: preguntas del dueño** | "Ahora usted: ¿qué quiere preguntarme? ¿Qué le preocupa?" Lo que no se pueda responder hoy se anota | |
| 56–60 | Lee en voz alta lo anotado, agenda las sesiones B y C y entrega la **hoja impresa**. Al terminar, **Exportar a Markdown** | "Esto es lo que entendí. ¿Es correcto? Esta hoja es para completarla con calma. Para la próxima necesito facturas de una importación y hablar con su contador." | |

**Si se atrasa:** recorta la demo, no la holgura. Las preguntas 1 a 3 de la sesión A no se saltan; las demás pueden seguir después.

## Si pregunta "¿cuándo estará listo?"

> "Hoy no le puedo dar una fecha seria, y prefiero no darle una que después no se cumpla. Depende de lo que decidamos en estas reuniones, de sus datos y de lo que confirme su contador. Lo que sí le puedo mostrar es qué falta y en qué orden. Cuando tengamos esas respuestas, usted me dice la fecha que necesita y revisamos juntos qué haría falta para llegar."

Si insiste, repite la última frase. No des un mes, un trimestre ni un "más o menos".

## Qué no prometer

- **Fechas:** esto no acorta el plan; el login, los permisos reales, el inventario y los respaldos todavía no están en esta pantalla.
- **Margen:** la fórmula es un supuesto hasta que la confirme el contador.
- **Compatibilidades y códigos:** tienen forma real, pero son inventados. Si reconoce un error, es una buena señal de que entendió: anótalo y sigue.

## Limitaciones que conviene conocer

- Al recargar la página se pierden ventas, autorizaciones y stock. Los apuntes no: quedan en ese navegador, y se pueden imprimir o exportar a Markdown.
- El perfil se cambia con un botón. En el sistema real depende de quién inició sesión.
- La autorización se aprueba con un clic y sin PIN ni usuario: solo muestra el momento en que se pediría.
- Una sola ubicación: no hay stock por sucursal ni transferencias.
