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

- **Estado: revisado (2026-11-07), corrección pendiente hasta probar.** La revisión con el 2FA de 0B.5 encontró R-04, que afecta a este riesgo: el login por contraseña de un ADMIN sin 2FA (alcance `mfa_enroll`) reiniciaba los contadores y hacía conocida la IP. La corrección de R-04 está en la rama `fase-0/0b-4`, con tests de integración en verde en local. Cuenta como probada cuando pase el CI de GitHub y se revise el PR; hasta entonces este riesgo sigue abierto. La corrección **no** resuelve el núcleo de R-02: quien tenga la contraseña de un ADMIN sin enrolar todavía puede enrolar su propio TOTP (ver "Qué falta").
- **Categoría STRIDE:** S (suplantación), E (elevación de privilegios).
- **Amenaza:** un ADMIN sin 2FA que inicia sesión recibe el alcance `mfa_enroll` (ADR-005 §1, ADR-020 §6). Quien adivine o robe su contraseña antes del enrolamiento puede enrolar **su propio** TOTP y quedarse con la cuenta.
- **Controles actuales:** el retraso de ADR-023 frena adivinar la contraseña. `create-admin` deja la cuenta en `PENDING_PASSWORD_CHANGE` con una contraseña temporal de unos 120 bits, que se muestra una sola vez.
- **Riesgo residual:** medio, mientras haya admins sin 2FA.
- **Qué falta:** decidirlo en el plan de 0B.5. Una opción es que el enrolamiento solo sea posible en la misma sesión que cambió la contraseña temporal, o que exija la contraseña temporal original.
- **Actualización (2026-11-09, ADR-031, PR en borrador, sin fusionar):** el dueño aprobó la opción C. Un ADMIN sin 2FA solo enrola desde la sesión que cambió su contraseña temporal, así que conocer la contraseña actual ya no alcanza. Riesgo residual al fusionarse: quien obtenga la contraseña temporal antes que su dueño. La alternativa con código de activación está en `docs/runbooks/codigo-activacion-2fa.md`, sin implementar.

## R-03. Saturación del login (denegación de servicio por cómputo)

- **Categoría STRIDE:** D (denegación de servicio).
- **Amenaza:** cada verificación de credenciales (argon2id) usa unos 19 MiB de memoria y un hilo del threadpool de libuv durante decenas de milisegundos. Un flujo de logins desde muchas IP, cada una dentro de su rate limit, ocupa todos los hilos y la memoria, y deja al sistema entero sin responder: también se traban las ventas, porque el mismo threadpool lo usan `fs`, `dns` y `crypto`.
- **Medido (04/11/2026):** argon2id de `@node-rs/argon2` corre en el threadpool de libuv. 8 hashes tardan 108 ms con `UV_THREADPOOL_SIZE=1` y 49 ms con 4 (el valor por defecto). Un límite mayor que el pool no agrega paralelismo, solo cola.
- **Controles actuales (0B.3/0B.3b):** rate limit de ráfagas por IP (20 cada 10 s); los intentos rechazados "no antes de" no verifican nada (ADR-023). No alcanza contra muchas IP.
- **Riesgo residual:** **alto** hasta 0B.9. Mitigado por la regla de no exponer ningún entorno a internet antes de 0B.5 (`ESTADO.md`).
- **Propuesta para 0B.9 (sin implementar):** semáforos por proceso para las verificaciones, con **dos pools separados**:

  | Pool | Qué verifica | Variable | Por defecto [SUPUESTO] |
  |---|---|---|---|
  | Contraseña | login, cambio de contraseña, contraseña del actor en el reset | `AUTH_PASSWORD_VERIFY_CONCURRENCY` | 2 |
  | PIN | verificación de PIN en estaciones (0B.8) | `AUTH_PIN_VERIFY_CONCURRENCY` | 1 |

  - **La suma de los dos pools no puede superar `UV_THREADPOOL_SIZE`**. Así siempre queda al menos un hilo libre para `fs`, `dns` y el resto del servidor. Si la configuración lo viola, **la API no arranca**; hay un test de arranque con esa combinación.
  - **`UV_THREADPOOL_SIZE` queda fijado en 4** en el `Dockerfile` de la API y en `docker-compose.yml` (fijado el 04/11/2026). Si la variable no está definida, como al correr la API fuera de Docker, la validación y el test de arranque asumen **4**, el valor por defecto de libuv.
  - Separar los pools evita que una avalancha de logins desde internet deje sin turno al PIN de las estaciones del mostrador, y al revés.
  - Cada pool tiene una cola corta (`*_QUEUE`, por ejemplo 50) con un tiempo de espera de 2 s. Fuera de eso responde **503 `AUTH_BUSY` con `Retry-After`**.
  - El hash de relleno ocupa un lugar igual que una verificación real: la cola no revela si la cuenta existe.
  - Los intentos rechazados "no antes de" no ocupan lugar.
  - El uso de memoria queda acotado: (contraseña + PIN) × 19 MiB.
  - Cada rechazo por saturación queda en el log, con métrica.
  - El límite es por proceso. Uno global entre instancias necesitaría Redis, fuera del MVP.
- **Tests propuestos para 0B.9:**
  - con N + cola + 1 verificaciones simultáneas, las que sobran reciben 503;
  - saturar el pool de contraseña no frena al de PIN;
  - el lugar se libera también cuando la verificación falla o lanza un error;
  - los intentos rechazados "no antes de" no ocupan lugar;
  - la espera en cola no distingue cuentas existentes de inexistentes;
  - la API no arranca si la suma de los pools supera `UV_THREADPOOL_SIZE`.

## R-04. El login por contraseña reiniciaba el freno del 2FA

- **Categoría STRIDE:** S (suplantación), E (elevación de privilegios).
- **Origen:** revisión automática de seguridad del push de `fase-0/0b-4` (2026-11-07), confirmada a mano en el código de 0B.5.
- **Amenaza:** quien ya conoce la contraseña de una cuenta con 2FA (justo el caso contra el que protege el segundo factor) alterna: login con la contraseña, unos pocos códigos TOTP sin espera, otro login, y así. Antes de la corrección:
  1. los fallos del 2FA se contaban en el mismo contador que los de contraseña (`login_attempt`);
  2. el login por contraseña quedaba como acierto (`SUCCESS`) aunque faltara el 2FA, así que **reiniciaba ese contador**;
  3. y además **hacía conocida la IP** del atacante, con lo que dejaba de regir el retraso por cuenta.
  El freno de ADR-023 dejaba de limitar los códigos probados. Con muchas IP, acertar uno de los ~3 códigos válidos de cada momento (de 10⁶) pasaba de impracticable a cuestión de horas o días [especulando, sin medir].
- **Impacto:** alto: toma de una cuenta ADMIN con 2FA a partir de su contraseña.
- **Corrección (rama `fase-0/0b-4`, sin fusionar):**
  1. **Dos contadores propios del 2FA** por usuario (`mfa_attempt`, migración 0008), también para ADMIN, uno por tipo de código (ajuste del 2026-11-07). Un 2FA correcto de cualquier tipo (o `unlock-user`) reinicia **los dos**; un login por contraseña no toca ninguno.
     - **TOTP** (login, enrolamiento, paso reciente y regeneración de códigos), sin ventana, con espera "no antes de" **escalonada**: desde el 3.er fallo, exponencial (1, 2, 4… s) con tope de 60 s; con **20 fallos acumulados**, 15 minutos entre intentos; con **50**, 1 hora.
     - **Códigos de recuperación**: a lo sumo **5 fallos por hora**. Con 5 fallos en la última hora, el siguiente intento va "no antes de" que el más viejo de esos 5 cumpla la hora. **La espera del TOTP no los bloquea**, así que el dueño puede entrar con un código de recuperación aunque un atacante tenga el TOTP en espera de 1 hora.
  2. **Acierto parcial:** con 2FA pendiente (verificarlo, o enrolarlo si es ADMIN), la contraseña correcta queda como `PARTIAL`: no reinicia contadores ni hace conocida la IP. Lo hace recién el login completo (2FA correcto), que deja su propia fila `SUCCESS`.
  3. **Límite absoluto de 5 códigos incorrectos por sesión parcial** (`mfa_verify` o `mfa_enroll`), de cualquiera de los dos tipos, no configurable. Al 5.º, la sesión se revoca (`MFA_ATTEMPTS`), la respuesta es 401 `MFA_ATTEMPTS_EXCEEDED` y hay que volver a entrar con la contraseña.
  4. **Cada fallo deja `auth.mfa_failed`** (con el tipo de código), y cada 10 fallos de un mismo contador sin reinicio, `auth.mfa_suspicious_attempts` (configurable con `mfaAlertThreshold`). Un login por contraseña no reinicia esa cuenta.
     - **Desde el umbral de alerta (10), cada fallo va también al log de errores de la API** (nivel `error`, evento `auth.mfa_failures_accumulated`). Lleva solo el id del usuario y de la organización, si es ADMIN, el tipo de código, el conteo y la espera que le toca; nunca el nombre de usuario, la IP ni el código. El monitoreo del HITO 7 debe notificarlo (`ESTADO.md`).
  5. **`unlock-user`** reinicia los dos contadores del 2FA.
- **Tests (`mfa.int.test.ts`, 10 y 20–27, y `auth-policy.test.ts`):**
  - el ciclo "login, 5 códigos malos, otro login" acumula la espera (1 y 2 s; luego 4 s; luego el tope de 60 s) y termina en 429; el 5.º fallo revoca la sesión parcial; cada fallo deja su evento y a los 10 sale la alerta;
  - un login parcial no hace conocida la IP ni reinicia el contador de contraseña;
  - la IP de un login completo sigue conocida y exenta del retraso por cuenta;
  - `unlock-user` reinicia los dos contadores (TOTP y códigos de recuperación);
  - paso reciente y regeneración cuentan en el contador del TOTP; un código de recuperación incorrecto no suma a ese contador, y ninguno toca el contador de contraseña;
  - 6 códigos de recuperación incorrectos seguidos reciben 429 (el 6.º, en otra sesión, porque el 5.º agota la sesión parcial); a la hora, el correcto entra;
  - con el TOTP en espera de 1 hora, un código de recuperación correcto entra y reinicia los dos contadores;
  - un atacante que renueva cada hora el tope del TOTP no impide entrar con un código de recuperación válido;
  - tope escalonado: tras 20 fallos el siguiente intento recibe 429 con 15 min, tras 50 con 1 h; un login por contraseña no lo reinicia y `unlock-user` sí; los fallos 20, 21 y 50 quedan en el log de errores sin datos sensibles.
- **Riesgo residual (estimación del 2026-11-07, [especulando], sin medir):** se supone un atacante que ya tiene la contraseña y prueba códigos al azar. En cada intento acierta con probabilidad de unos 3 en un millón (los códigos válidos son el del paso actual y uno de cada lado).
  - **Solo con el tope de 60 s** (la corrección anterior): unos 1.440 códigos por día. Probabilidad de acertar: ≈ 12 % en 30 días y ≈ 79 % en un año. Era **medio**, no bajo como decía la versión anterior de este riesgo.
  - **Con el tope escalonado:** los primeros 20 fallos llevan unos 12 minutos, los 30 siguientes unas 7,5 horas y después va uno por hora, unos 24 por día. Probabilidad de acertar: ≈ 0,2 % en 30 días y ≈ 2,6 % en un año.
  - **Códigos de recuperación:** a lo sumo 5 por hora, unos 120 por día, contra 10 códigos de ~93 bits. La probabilidad de acertar es despreciable (del orden de 10⁻²² en un año).
  - A eso se suma la detección: alerta en la auditoría desde el 10.º fallo de un contador y una línea en el log de errores por cada fallo desde ahí.
  - **Queda medio mientras no exista el monitoreo del HITO 7**, aunque se fusione: sin nadie que reciba la alerta, nada corta un ataque que dura meses, y el 2,6 % anual por cuenta es lo que queda. Baja a **bajo** cuando el monitoreo notifique `auth.mfa_failures_accumulated` y alguien lo atienda.
  - **Efecto secundario aceptado:** quien tiene la contraseña puede dejar el TOTP del dueño en espera de hasta 1 h. El dueño entra igual con un código de recuperación. Si el atacante además gasta los 5 intentos por hora de recuperación con códigos falsos, también los bloquea: el dueño queda fuera hasta que un admin corra `unlock-user`. Se resuelve con `unlock-user` y un cambio de contraseña, que de todos modos corresponde si alguien más la conoce.
  - Hasta fusionarlo, **alto**, y rige la condición de no exponer ningún entorno a internet (`ESTADO.md`).
- **Qué falta:**
  1. Que el CI de GitHub pase con la corrección y se revise el PR de 0B.4 + 0B.5.
  2. Purga de `login_attempt` y `mfa_attempt` a los 90 días, con test (condición del nivel 2 en `ESTADO.md`, antes de cargar datos reales).
  3. Mostrar `auth.mfa_suspicious_attempts` al admin (visor de auditoría, HITO 3).
  4. Que el monitoreo del HITO 7 notifique `auth.mfa_failures_accumulated` del log de errores.
- **Responsable de decidir:** equipo (diseño). La corrección se aprobó el 2026-11-07.
