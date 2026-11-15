# ADR-030: Librerías del cascarón web y generación del QR del 2FA

- **Estado**: Propuesto (2026-11-08). Se acepta al fusionar el PR de la tarea W-02
- **Relacionado**: ADR-002, ADR-020; `docs/plan-detallado-0b6-y-cascaron.md` W-02

## Contexto

ADR-002 ya eligió el router, el cliente de datos y la validación de la web, pero no sus versiones. Falta decidir cómo se muestra la clave del 2FA en el enrolamiento. Escribir a mano una clave de 32 caracteres en el mostrador es propenso a errores.

La URI `otpauth://` contiene el secreto TOTP. El QR tiene que generarse dentro del navegador, sin enviarla a ningún servicio.

## Decisión

Versiones exactas, en `apps/web/package.json`. Todas cumplen la regla de 14 días de `pnpm-workspace.yaml`, medida al 2026-11-08.

| Pieza | Paquete | Versión | Publicada | Origen de la decisión |
|---|---|---|---|---|
| Router | `@tanstack/react-router` | 1.170.46 | 2026-10-22 | ADR-002 |
| Cliente de datos | `@tanstack/react-query` | 5.104.5 | 2026-10-19 | ADR-002 |
| Validación | `zod` | 4.6.6 | 2026-10-11 | ADR-002; la misma versión que la API |
| QR | `qrcode.react` | 4.2.0 | 2024-12-11 | Este ADR |

**QR con `qrcode.react`, usando solo el componente `QRCodeSVG`.** Las alternativas que se evaluaron:

| Paquete | Versión | Publicada | Dependencias | Motivo para descartarlo |
|---|---|---|---|---|
| `qrcode.react` | 4.2.0 | 2024-12-11 | 0 | **Elegido:** componente React que dibuja SVG sin inyectar HTML |
| `qrcode` | 1.5.4 | 2024-08-05 | 3 (`pngjs`, `yargs`, `dijkstrajs`) | Trae dependencias de línea de comandos y de PNG que la web no usa |
| `uqr` | 0.1.3 | 2026-04-03 | 0 | Devuelve texto SVG o una matriz: hay que inyectarlo o escribir el dibujo |
| `qrcode-generator` | 2.0.4 | 2025-08-07 | 0 | Solo genera la matriz o HTML: igual que `uqr` |
| `lean-qr` | 2.7.4 | 2026-09-07 | 0 | Pensada para tamaño mínimo, que aquí no es una restricción |

## Consecuencias

- La clave en texto se sigue mostrando junto al QR, para quien no pueda escanearlo (W-25).
- `qrcode.react` no publica una versión desde diciembre de 2024. El riesgo es bajo porque el uso se limita a un componente; si hiciera falta reemplazarlo, el cambio queda en la pantalla de enrolamiento.
- Los cuatro paquetes entran juntos en W-02 para que `--frozen-lockfile`, `pnpm audit` y osv-scanner los comprueben desde CI, aunque el código que los usa llega en tareas posteriores.
- ADR-002 ubica `zod` en `packages/shared`. Hoy ese paquete no lo tiene: los esquemas de autenticación viven en la API. El cascarón no los mueve.
- **Primitivas Radix** (ADR-002): evaluadas en W-09 y no adoptadas para el diálogo. `@radix-ui/react-dialog` 1.3.1 suma 25 paquetes para un solo componente, y `<dialog>` con `showModal()` ya da página inerte, Esc y devolución del foco en los navegadores objetivo. A cambio, jsdom no implementa `showModal`, así que el foco real se prueba en navegador (a mano hasta W-32), y el nativo no bloquea el desplazamiento de la página de fondo. Se reevalúa si hace falta un control que el navegador no trae, como un combobox.
- **El foco del diálogo nativo sale al navegador** (prueba real del bloque 8, PR #44). Con el diálogo abierto, Tab desde su último control saca el foco del diálogo, y el siguiente Tab lo devuelve. Ningún control de la página lo recibe, porque la página queda inerte. En la prueba, con Edge sin interfaz, el foco quedó en el documento sin ningún elemento enfocado. Con interfaz, se espera que pase a la barra del navegador, pero eso no se probó. No es una trampa estricta: la puerta del diálogo queda en "ningún control de la página recibe el foco y vuelve al cerrar". Retenerlo dentro pediría código propio o volver a evaluar Radix, y eso no se hace.
- **axe en los E2E (W-32, 2026-11-15):** `@axe-core/playwright` 4.14.0 (publicada el 2026-10-15), solo como dependencia de desarrollo de `apps/web`, como prevé ADR-002. Trae `axe-core` 4.14.0 y no llega al build.
