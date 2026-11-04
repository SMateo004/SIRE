# Modelo de amenazas (borrador)

> **Estado:** borrador abierto en 0B.3 (2026-11-02). La versión 0 completa, con STRIDE por frontera, activos, actores y el enlace amenaza → control → test, llega en **0B.11** (`docs/arranque.md` §3, `ESTADO.md`). Hasta entonces aquí se anotan los riesgos que aparecen al construir, para que no se pierdan.

Formato de cada riesgo: amenaza, impacto, controles actuales (con su test), riesgo residual y qué falta.

## R-01. Bloqueo de cuentas de vendedores por terceros (denegación de servicio dirigida)

- **Categoría STRIDE:** D (denegación de servicio).
- **Amenaza:** alguien que conoce o adivina usuarios de vendedores (son cortos y previsibles: `vendedor1`, nombres propios) falla a propósito 10 veces el login de cada uno. Cada cuenta que no es ADMIN queda bloqueada 15 minutos (ADR-005 §4) y el vendedor no puede vender. Lo puede hacer desde fuera de la tienda o desde la misma red de la sucursal, y repetirlo cada 15 minutos.
- **Impacto:** alto en la operación. Un mostrador sin vendedores en hora pico es ventas perdidas; el admin tiene que desbloquear una por una.
- **Controles actuales (0B.3):**
  - El bloqueo es temporal (15 min) y nunca alcanza a ADMIN, así que siempre queda alguien que puede operar y desbloquear. Test: `auth.int.test.ts` → "una cuenta ADMIN nunca se bloquea".
  - Rate limit de ráfagas por IP en `/auth/*` (20 cada 10 s): bloquear muchas cuentas lleva tiempo desde una sola IP. Test: "más de 20 solicitudes en 10 s desde una IP: 429".
  - El retraso progresivo por par (cuenta + IP) frena los intentos sobre una misma cuenta. Test: "el contador principal es el par cuenta + IP".
  - La IP se toma solo del proxy de confianza (TRUST_PROXY con la dirección exacta): un `X-Forwarded-For` inventado no reparte los intentos entre IP falsas. Tests: "un X-Forwarded-For falseado…".
  - Cada bloqueo deja `auth.locked` en la auditoría, con la cantidad de fallos; `unlock-user` desbloquea desde el servidor. Test: "una cuenta que no es ADMIN se bloquea a los 10 fallos, y unlock-user la desbloquea".
- **Riesgo residual:** **alto**. El contador de bloqueo es por cuenta y no por par, a propósito (ADR-005): un atacante con varias IP puede bloquear cuentas igual. El mensaje único del login impide distinguir "no existe" de "bloqueada", pero no impide el bloqueo.
- **Qué falta (propuestas; cada una es una decisión del dueño o del equipo):**
  1. Desbloqueo desde la API por el admin (`usuario.gestionar`), en 0B.6, y una alerta visible cuando varias cuentas se bloquean en pocos minutos.
  2. Que el login de empleados solo se acepte desde las redes de las sucursales o desde estaciones registradas (ADR-018), y el resto exija algo más; depende de E-24 y de cómo se conecten las sucursales.
  3. Bloquear por par (cuenta + IP) en lugar de por cuenta, o combinar los dos: reduce la denegación de servicio, pero facilita probar contraseñas desde muchas IP. Requiere un ADR nuevo, porque cambia ADR-005.
  4. Usuarios menos previsibles (no `vendedor1`) y, a mediano plazo, PIN en estación como camino normal del vendedor (0B.8), que no depende del login con contraseña.
- **Responsable de decidir:** dueño (operación) y equipo (diseño). Anotado como pregunta abierta para 0B.11.
