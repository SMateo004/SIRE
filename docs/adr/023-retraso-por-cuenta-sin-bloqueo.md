# ADR-023: Retraso "no antes de" por cuenta en lugar del bloqueo duro

- **Estado**: Propuesto (2026-11-03, 0B.3b). **Reemplaza ADR-005 §4** (intentos fallidos). El resto de ADR-005 sigue vigente.
- **Relacionado**: ADR-005, ADR-021; `docs/seguridad/modelo-amenazas.md` R-01; `apps/api/src/modules/auth/internal/login.service.ts`
- **Nota de estado (2026-11-07, R-04).** Sin cambiar las decisiones de este ADR para la contraseña, se agrega:
  - **El 2FA tiene sus propios contadores** (`mfa_attempt`), por usuario y también para ADMIN, uno por tipo de código. Los reinician los dos un 2FA correcto de cualquier tipo y `unlock-user`; un login por contraseña no toca ninguno. Esto reemplaza lo que ADR-020 y ADR-025 §1 decían sobre que esos códigos "cuentan en los contadores de ADR-023": ya no cuentan en el de contraseña.
    - **TOTP** (login, enrolamiento, paso reciente y regeneración): "no antes de" desde el 3.er fallo (1, 2, 4… s), con tope de 60 s y sin ventana; con 20 fallos acumulados, 15 min; con 50, 1 h.
    - **Códigos de recuperación** (ajuste del 2026-11-07): a lo sumo 5 fallos por hora, con "no antes de" hasta que el más viejo de esos 5 cumpla la hora. La espera del TOTP no los bloquea.
  - **Acierto parcial (`PARTIAL`)**: la contraseña correcta de una cuenta con 2FA pendiente no es un `SUCCESS`. No reinicia el contador de la cuenta ni hace conocida la IP. Eso lo hace el login completo, con el 2FA correcto.
  - **A lo sumo 5 códigos incorrectos por sesión parcial**, de los dos tipos sumados; al 5.º se revoca la sesión.
  - Dos acciones de auditoría nuevas, ambas `security`, que amplían el catálogo de ADR-021: `auth.mfa_failed` (cada fallo) y `auth.mfa_suspicious_attempts` (cada 10 fallos de un contador sin reinicio).
  - Estado: implementado en la rama `fase-0/0b-4`, con tests de integración en verde en local; **sin fusionar**. Detalle en `docs/seguridad/modelo-amenazas.md` R-04.

## Contexto

ADR-005 §4 tenía dos mecanismos:

- **Retraso progresivo**, en el que el servidor dormía antes de responder.
- **Bloqueo duro** de 15 minutos a los 10 fallos, solo para cuentas que no son ADMIN.

Al revisarlo aparecieron tres problemas:

1. **Bloqueo de cuentas por terceros (R-01).** Quien conoce el usuario de un vendedor lo deja sin trabajar 15 minutos fallando a propósito, y lo puede repetir.
2. **Dormir no frena los intentos en paralelo.** Mil peticiones simultáneas esperan cada una su segundo, pero en paralelo, y se verifican mil contraseñas por minuto. Las cuentas ADMIN, que no se bloquean, solo tenían esa protección y el rate limit por IP, que con muchas IP no alcanza.
3. **Carrera entre contar, verificar y registrar** (revisión de seguridad automática): dos intentos simultáneos leían el mismo contador. Además, los contadores no filtraban por organización, así que un acierto en otra organización con el mismo nombre de usuario reiniciaba la espera.

## Decisión

1. **Sin bloqueo duro.** Ninguna cuenta se bloquea por fallos, tampoco las que no son ADMIN. La columna `app_user.locked_until` se elimina (migración 0005): nadie la escribía. `user_pin.locked_until` sigue, porque es el bloqueo del PIN de ADR-018.
2. **Tres contadores**, todos con fallos en una ventana de 15 minutos y solo los posteriores al último acierto (o al desbloqueo):

   | Contador | Desde | Retraso | Tope |
   |---|---|---|---|
   | Par cuenta + IP | 3.er fallo | 1, 2, 4… s | 30 s |
   | **Cuenta, solo fallos desde IP desconocidas (también ADMIN)** | **5.º fallo** | **1, 2, 4… s** | **60 s** |
   | IP, para todas las cuentas | 50.º fallo | 1, 2, 4… s | 30 s |

   Todos los valores son [SUPUESTO] y se ajustan por organización en `auth_policy`. Con el tope, una cuenta acepta como mucho un intento por minuto desde IP desconocidas, es decir, 60 por hora; el bloqueo de ADR-005 dejaba unos 40.
   - **IP conocida.** Es una IP desde la que esa cuenta inició sesión con éxito en los últimos **30 días** (`knownIpDays` en `auth_policy`). Desde una IP conocida **no se aplica el retraso por cuenta**, solo el del par cuenta + IP y el de la IP. Los fallos desde IP conocidas no suman al contador por cuenta. Así un atacante, desde otras IP, no puede dejar esperando al dueño en su PC de siempre.
   - **Retención de `login_attempt`: 90 días.** La "IP conocida" depende de ella: si se purga antes de `knownIpDays`, el dueño pierde su IP conocida y vuelve a esperar como cualquiera durante un ataque. `knownIpDays` nunca debe superar la retención. La purga automática todavía no existe: hasta que llegue (con los backups, 0B.10), no se borra nada.
   - **En 0B.8, "conocido" se ata al token de estación** de ADR-018: una PC registrada es conocida para las cuentas que pueden usarla, sin depender de la IP. No se agrega una cookie nueva; se reutiliza ese token, que ya es `HttpOnly` y se guarda solo como hash.
3. **"No antes de", sin dormir.** Cada contador da una hora: su último fallo más el retraso que le corresponde. Un intento que llega antes de la más tardía de las tres **se rechaza al instante sin verificar la contraseña**: responde 429 `LOGIN_THROTTLED` con `Retry-After` en segundos. El servidor nunca duerme.
4. **Reserva atómica del turno.** En una transacción corta, con `pg_advisory_xact_lock` por organización + nombre de usuario, se cuentan los fallos, se decide y se registra el intento como `PENDING` **antes** de verificar. Los intentos en paralelo ven ese `PENDING` como fallo. Por eso, en una ráfaga contra una cuenta, solo pasan a verificar los intentos que caben bajo el umbral y el resto recibe 429. Después se verifica, fuera de la transacción, y el intento se cierra con su resultado.
   - La clave del lock se arma **en SQL con el mismo `lower()`** que usan los contadores y la búsqueda. Si se normalizara en JavaScript, algunos caracteres Unicode darían otra clave, y dos variantes del mismo usuario tomarían locks distintos sobre el mismo contador.
   - El lock se toma **igual exista o no la cuenta**: un usuario inexistente sigue el mismo camino y tarda lo mismo.
   - Un `PENDING` **siempre cuenta como fallo**: el que está en curso, para que lo vean los intentos en paralelo, y el que quedó sin cerrar porque el proceso cayó entre la reserva y el cierre (más de 30 s).
5. **Un intento rechazado no cuenta.** Queda en `login_attempt` como `THROTTLED`, para monitoreo, pero no suma fallos. Así un atacante no puede alargar la espera de la cuenta a voluntad.
6. **Por organización.** El par y la cuenta se cuentan dentro de la organización resuelta, y un acierto en otra no los reinicia. La IP se cuenta para todas.
7. **No enumeración.** La espera se calcula por el nombre de usuario escrito, exista o no la cuenta. El 429 no revela cuáles existen, y el 401 sigue siendo único (ADR-005 §1).
8. **Alerta.** `failed_login_count` es monótono: suma uno por fallo y solo vuelve a cero con un acierto o con `unlock-user`, sin ventana. Cada 10 fallos de ese contador, ADMIN o no, se registra `auth.suspicious_attempts`, así un ataque lento, con pocos fallos por ventana, también la dispara. `auth.locked` deja de usarse.
9. **`unlock-user`** sigue igual: deja un acierto `UNLOCKED` que reinicia los contadores.

## Alternativas descartadas

- **Mantener el bloqueo duro:** deja abierta la denegación de servicio de R-01.
- **Seguir durmiendo en el servidor:** no frena los intentos en paralelo y además ocupa conexiones.
- **Saltear la espera cuando la contraseña es correcta:** la diferencia de tiempo revelaría la contraseña.
- **Contar solo por par:** con muchas IP se prueban contraseñas sin límite.

## Consecuencias

- Desde su IP conocida, el dueño no espera por el ataque. Desde una IP nueva, sí: hasta 60 s por intento mientras el ataque sigue. Es mejor que 15 minutos bloqueado, y la sesión dura 12 horas.
- **Huecos aceptados** (en R-01): el dueño que entra desde una IP nueva espera durante un ataque; el primer login de una cuenta nueva no tiene IP conocida; y un atacante que comparte la IP del dueño (por ejemplo, la misma red de la sucursal) solo queda sujeto al par cuenta + IP.
- Cada login hace dos transacciones (reserva y cierre) y toma un advisory lock por cuenta.
- Si el proceso cae entre la reserva y el cierre, el intento queda como `PENDING` y cuenta como fallo. Es el lado seguro.
- La web muestra la espera de `Retry-After` en lugar de un error genérico.

## Verificación (tests de integración)

- Par: desde el 3.er fallo, el siguiente intento da 429 con `Retry-After: 1` sin verificar; pasado el tiempo vuelve a aceptar y la espera crece.
- Cuenta desde muchas IP: desde el 5.º fallo, 429; con muchos fallos la espera llega al tope de 60 s y no lo pasa; pasado el minuto, la contraseña correcta entra.
- **ADMIN, 20 intentos en paralelo desde 20 IP: exactamente 5 se verifican (401) y 15 reciben 429.** `verify` se llama 5 veces y no hay bloqueo.
- Los intentos rechazados no suman fallos ni alargan la espera.
- Una cuenta inexistente recibe la misma espera.
- Cada 10 fallos queda `auth.suspicious_attempts`, aunque estén separados por más de la ventana (ataque lento), y nunca `auth.locked`.
- Un acierto del mismo nombre de usuario en otra organización no reinicia la espera.
- `unlock-user` reinicia el contador.
- **IP conocida:** un atacante dispara un fallo desde otra IP justo al abrirse cada ventana durante 5 ciclos; desde IP desconocidas la cuenta sigue limitada (2, 4, 8, 16 y 32 s) y el dueño, desde su IP conocida, entra sin 429.
- Los fallos desde una IP conocida no suman a la cuenta, pero sí al par.
- Un `PENDING` de más de 30 s cuenta como fallo.
- Un usuario inexistente con 20 intentos en paralelo: solo 5 se verifican. El lock se toma igual que para una cuenta real, y el test de tiempos sigue sin distinguirlos.
