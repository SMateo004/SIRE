# Modelo de amenazas (borrador)

> **Estado:** borrador abierto en 0B.3 (2026-11-02). La versión 0 completa, con STRIDE por frontera, activos, actores y el enlace amenaza → control → test, llega en **0B.11** (`docs/arranque.md` §3, `ESTADO.md`). Hasta entonces aquí se anotan los riesgos que aparecen al construir, para que no se pierdan.

Formato de cada riesgo: amenaza, impacto, controles actuales (con su test), riesgo residual y qué falta.

## R-01. Bloqueo de cuentas de vendedores por terceros (denegación de servicio dirigida)

- **Categoría STRIDE:** D (denegación de servicio).
- **Amenaza:** alguien que conoce o adivina usuarios de vendedores (son cortos y previsibles: `vendedor1`, nombres propios) falla a propósito el login de cada uno para dejarlos sin poder vender. Lo puede hacer desde fuera de la tienda o desde la misma red de la sucursal, y repetirlo.
- **Impacto:** alto en la operación: un mostrador sin vendedores en hora pico es ventas perdidas.
- **Cambio de diseño (0B.3b, [ADR-023](../adr/023-retraso-por-cuenta-sin-bloqueo.md)):** ya no hay bloqueo duro. Antes, 10 fallos bloqueaban una cuenta que no es ADMIN durante 15 minutos. Ahora cada cuenta, ADMIN incluida, solo **espera**: desde el 5.º fallo desde IP desconocidas, 1, 2, 4… s, con tope de 60 s. La espera se aplica como "no antes de" y el servidor no duerme. **Desde una IP conocida** (con un login exitoso de esa cuenta en los últimos 30 días) el retraso por cuenta no se aplica: solo rige el par cuenta + IP.
- **Controles actuales:**
  - IP conocida del dueño: el ataque desde otras IP no lo hace esperar. Test: "IP conocida: el atacante abre cada ventana durante 5 ciclos y el dueño entra sin 429".
  - Retraso por cuenta "no antes de", con tope de 60 s, aplicado también a ADMIN. Un intento antes de tiempo recibe 429 con `Retry-After`, sin verificar la contraseña. Tests: `auth.int.test.ts` → "por cuenta, desde cualquier IP: desde el 5.º fallo, con tope de 60 s".
  - Reserva atómica del turno, con advisory lock por organización + usuario: los intentos en paralelo desde muchas IP no se multiplican. Test: "ADMIN: 20 intentos en paralelo desde 20 IP; solo pasan los del umbral, el resto 429 sin verificar".
  - Los intentos rechazados no suman fallos: un atacante no puede alargar la espera a voluntad. Test: "un intento rechazado antes de tiempo no alarga la espera ni cuenta como fallo".
  - Contadores por organización, y lock armado en SQL con el mismo `lower()` que los contadores. Tests: "los contadores son por organización", y el de un usuario inexistente con 20 intentos en paralelo.
  - Par cuenta + IP y umbral alto por IP. Rate limit de ráfagas por IP (20 cada 10 s). La IP sale solo del proxy de confianza. Tests: "por par cuenta + IP…", "más de 20 solicitudes en 10 s…", "un X-Forwarded-For falseado…".
  - `auth.suspicious_attempts` cada 10 fallos de cualquier cuenta; `unlock-user` reinicia el contador. Tests: "cada 10 fallos de una cuenta…", "unlock-user reinicia el contador".
- **Riesgo residual:** **bajo a medio** (antes, alto). Desde su IP conocida, el vendedor no espera por el ataque. Contra fuerza bruta desde IP desconocidas, el límite queda en un intento por minuto por cuenta.
- **Huecos aceptados (decididos el 03/11/2026):**
  1. **IP nueva del dueño.** Si el vendedor entra desde una IP sin login exitoso en 30 días (otra PC, otra red, o la IP pública de la sucursal cambió), durante un ataque espera como cualquiera: hasta 60 s por intento.
  2. **Primer login de una cuenta nueva.** No tiene IP conocida: mientras alguien ataca esa cuenta, su primer ingreso espera.
  3. **Atacante en la misma IP que el dueño** (la misma red de la sucursal): desde una IP conocida solo rige el par cuenta + IP (desde el 3.er fallo, con tope de 30 s). Ese atacante prueba contraseñas algo más rápido que desde fuera, y además sus fallos no hacen esperar al dueño desde esa IP.
  - Todos dependen de la **retención de `login_attempt` (90 días)**: purgar antes de 30 días borraría las IP conocidas.
  - En 0B.8 "conocido" pasa a ser el token de estación (ADR-018), no la IP: eso reduce el hueco 3 en las sucursales.
- **Qué falta (propuestas pendientes; cada una es una decisión del dueño o del equipo):**
  1. Desbloqueo y reinicio del contador desde la API por el admin (`usuario.gestionar`), en 0B.6, y una alerta visible cuando varias cuentas acumulan fallos en pocos minutos.
  2. Que el login de empleados solo se acepte desde las redes de las sucursales o desde estaciones registradas (ADR-018), y el resto exija algo más. Depende de E-24 y de cómo se conecten las sucursales.
  3. ~~Bloquear por par en lugar de por cuenta~~: **resuelta por ADR-023** con otro enfoque (sin bloqueo, retraso por cuenta con tope).
  4. Usuarios menos previsibles (no `vendedor1`) y, a mediano plazo, el PIN en estación como camino normal del vendedor (0B.8), que no depende del login con contraseña.
- **Responsable de decidir:** dueño (operación) y equipo (diseño). Abierto para 0B.11.

## R-02. Toma de una cuenta ADMIN antes de que enrole su 2FA

- **Categoría STRIDE:** S (suplantación), E (elevación de privilegios).
- **Amenaza:** un ADMIN sin 2FA que inicia sesión recibe el alcance `mfa_enroll` (ADR-005 §1, ADR-020 §6). Quien adivine o robe su contraseña antes del enrolamiento puede enrolar **su propio** TOTP y quedarse con la cuenta.
- **Controles actuales:** el retraso de ADR-023 frena adivinar la contraseña. `create-admin` deja la cuenta en `PENDING_PASSWORD_CHANGE` con una contraseña temporal de unos 120 bits, que se muestra una sola vez.
- **Riesgo residual:** medio, mientras haya admins sin 2FA.
- **Qué falta:** decidirlo en el plan de 0B.5. Una opción es que el enrolamiento solo sea posible en la misma sesión que cambió la contraseña temporal, o que exija la contraseña temporal original.
