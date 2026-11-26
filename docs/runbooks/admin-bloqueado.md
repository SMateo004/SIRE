# Runbook: ADMIN bloqueado

Cómo devolverle el acceso a un ADMIN que no puede entrar. Hay dos caminos: **con un segundo ADMIN**, sin tocar el servidor, y **con acceso al servidor**, por los comandos. Ninguno empieza sin la verificación por otro canal del paso 2.

> Estado: describe el comportamiento de la rama `fase-0/0b-4` (0B.4, 0B.5 y la corrección de R-04), **todavía sin fusionar**. No hay pantalla todavía: los pasos con segundo ADMIN se hacen por la API (`/api/v1/...`) hasta que exista la interfaz.

## 1. Qué le pasa: diagnóstico

Pide al ADMIN el mensaje exacto que ve. Muchos bloqueos se resuelven solos y no hace falta resetear nada.

| Lo que ve | Qué es | Qué hacer |
|---|---|---|
| 429 al poner la contraseña | Freno de contraseña de ADR-023 (como mucho 60 s; los fallos cuentan 15 min) | Esperar lo que dice el mensaje. Si sigue, `unlock-user` (§4.1) |
| 401 al poner la contraseña, sin 429 | Contraseña incorrecta, o temporal vencida (72 h) | Reset de contraseña (§3 o §4.2) |
| 429 al poner el código TOTP | Contador del TOTP en espera: hasta 1 h con 50 fallos acumulados | **Entrar con un código de recuperación**: la espera del TOTP no los bloquea. Si no tiene códigos, §3 o §4.1 |
| 429 con un código de recuperación | 5 códigos de recuperación fallidos en la última hora | Esperar a que se cumpla la hora, o `unlock-user` (§4.1) |
| 401 "Demasiados códigos incorrectos" | 5 códigos incorrectos en esta sesión: la sesión se cerró | Volver a entrar con la contraseña |
| Perdió el teléfono y los códigos | Sin segundo factor | Reset del 2FA **y** de contraseña (§3 o §4): sin contraseña temporal no puede volver a enrolar (ADR-031) |
| Olvidó la contraseña y perdió el teléfono | Las dos cosas | Reset de contraseña **y** del 2FA, en ese orden |

**Si el ADMIN dice que él no causó los fallos**, alguien más tiene su contraseña. En ese caso el reset de contraseña es obligatorio, aunque la espera se resuelva sola. Revisa además los eventos de §5.

## 2. Verificación por otro canal (siempre, antes de resetear)

Un pedido de reset puede ser el ataque mismo: quien tiene la contraseña y quiere quitar el 2FA. Antes de cualquier reset:

1. **No respondas por el canal por el que llegó el pedido.** Si llegó por WhatsApp, correo o una llamada de un número nuevo, cuelga y verifica por otro.
2. **Contacta al ADMIN por un dato que ya tenías antes del pedido.** Por ejemplo, el teléfono de la ficha de personal o el de la agenda del dueño, nunca el que te dan en el mismo mensaje. Lo mejor es en persona.
3. **Confirma algo que solo sabe él** y que no está en el sistema. Por ejemplo, quién abrió la tienda ayer o el último proveedor con el que habló.
4. **Anota quién verificó, cómo y a qué hora.** Va en el motivo del ticket o del cuaderno de soporte; el sistema no lo pide.
5. **Si no puedes verificar, no resetees.** Un ADMIN que espera un día es mejor que una cuenta ADMIN tomada.

La contraseña temporal se entrega **en persona o por un canal cifrado**, distinto del canal del pedido, y **nunca por chat en claro**.

## 3. Camino A: con un segundo ADMIN (sin acceso al servidor)

Sirve si hay otro ADMIN activo con su 2FA (cómo crearlo: §4.4). Un empleado con `usuario.gestionar` no puede resetear a un ADMIN.

| # | Quién | Paso | Evento de auditoría |
|---|---|---|---|
| 1 | Segundo ADMIN | Verifica al bloqueado por otro canal (§2) | — |
| 2 | Segundo ADMIN | Entra con contraseña y TOTP. Si su último TOTP tiene más de 5 minutos, renueva el paso reciente: `POST /auth/mfa/step-up` con un TOTP | `auth.login_succeeded`. El paso reciente no deja evento propio |
| 3 | Segundo ADMIN | Si olvidó la contraseña: `POST /users/:id/password-reset`, con su propia contraseña como confirmación. Recibe la temporal una sola vez | `auth.password_reset`, actor = segundo ADMIN. Revoca todas las sesiones del bloqueado y deja en cero **sus dos contadores del 2FA**. El freno de contraseña no se reinicia: si queda alguno, dura como mucho 60 s |
| 4 | Segundo ADMIN | Si perdió el 2FA: `POST /users/:id/mfa-reset` | `mfa.reset`, actor = segundo ADMIN. Borra el secreto y los códigos, revoca sesiones y deja en cero los dos contadores del 2FA |
| 5 | Segundo ADMIN | Entrega la temporal por otro canal (§2) | — |
| 6 | ADMIN bloqueado | Entra con la temporal: solo puede cambiarla | `auth.login_succeeded` (en `login_attempt` queda como acierto parcial) |
| 7 | ADMIN bloqueado | Cambia la contraseña | `auth.password_changed` |
| 8 | ADMIN bloqueado | Si se reseteó el 2FA: enrola uno nuevo con el teléfono y **guarda los 10 códigos de recuperación** fuera del teléfono | `mfa.enrolled` |
| 9 | ADMIN bloqueado | Si el 2FA no se reseteó: pone su TOTP | La sesión pasa a completa. El acierto queda en `mfa_attempt`, no en la auditoría |
| 10 | Segundo ADMIN | Revisa los eventos del bloqueado (§5) | — |

Si se resetean contraseña y 2FA juntos, el orden es 3 → 4, y el bloqueado hace 6 → 7 → 8. **Para volver a enrolar hacen falta los dos resets:** desde ADR-031, un ADMIN sin 2FA solo enrola desde la sesión que abre el paso 7. Si esa sesión se cierra o vence antes de enrolar, se repite el reset de contraseña. Cada reset revoca las sesiones abiertas, también las de un posible atacante.

## 4. Camino B: con acceso al servidor

Sirve cuando no hay otro ADMIN, o cuando el segundo tampoco puede entrar. Se corre en el servidor de la API, con el `.env` de producción, por SSH. Cada comando queda auditado con el **sistema como actor** (`actor_user_id` vacío) y `request_id = cli:<comando>`. Quién lo corrió lo dice solo el registro del servidor: anótalo (§2.4).

Antes de cualquier comando: verifica por otro canal (§2).

Cada comando de esta sección imprime primero `Destino: host X, base Y.`, antes de conectar. Compruébalo antes de seguir. Si el host no es local, el comando no conecta sin `--confirm-host` (§4.5).

### 4.1 Solo reiniciar la espera: `unlock-user`

```bash
pnpm unlock-user -- --username <usuario>
```

Salida, con la base en el mismo servidor:

```text
Destino: host 127.0.0.1, base sisrep.
Cuenta "<usuario>": 3 intentos fallidos desde el último acierto; el contador quedó en cero y la espera se reinició.
```

Deja en cero el freno de contraseña y los dos contadores del 2FA. No cambia la contraseña ni el 2FA, y no cierra sesiones. Úsalo solo si el ADMIN causó los fallos él mismo; si no, haz el reset de contraseña. Evento: `auth.unlocked`.

### 4.2 Contraseña: `reset-password`

```bash
pnpm reset-password -- --username <usuario>
```

Salida, con la base en el mismo servidor:

```text
Destino: host 127.0.0.1, base sisrep.
Contraseña de "<usuario>" reseteada. Todas sus sesiones quedaron cerradas.
  Contraseña temporal (se muestra una sola vez): <temporal>
  Vence: <fecha>
Debe cambiarla en el primer ingreso.
```

Imprime la temporal **una sola vez, por la salida estándar** (nunca va al log). Mismo efecto que el paso 3 del camino A. Evento: `auth.password_reset`, con `request_id = cli:reset-password`.

### 4.3 2FA: `reset-mfa`

```bash
pnpm reset-mfa -- --username <usuario>
```

Salida, con la base en el mismo servidor:

```text
Destino: host 127.0.0.1, base sisrep.
2FA de "<usuario>" borrado. Sus sesiones quedaron cerradas; deberá enrolarlo de nuevo.
```

Mismo efecto que el paso 4 del camino A. Falla si el usuario no tiene 2FA. Evento: `mfa.reset`, con `request_id = cli:reset-mfa`. Para volver a enrolar, el ADMIN necesita además `reset-password` (§4.2), ADR-031.

Después, el ADMIN sigue los pasos 6 a 9 del camino A. Con varias organizaciones, agrega `--org <slug>` a cada comando.

### 4.4 Crear el segundo ADMIN: `create-user --role ADMIN --confirm`

Conviene que cada instalación tenga dos ADMIN desde el primer día: es lo que hace posible el camino A. El segundo se crea solo desde el servidor, nunca editando la base:

```bash
pnpm create-user -- --username <usuario> --full-name "<nombre>" --role ADMIN --confirm
```

- Sin `--confirm`, el comando no asigna ADMIN y no escribe nada.
- Si el host de la base no es local, agrega además `--confirm-host` (§4.5).
- `create-admin` no sirve para esto: solo crea el primer ADMIN y se niega si ya hay uno no deshabilitado.
- Imprime la contraseña temporal **una sola vez**. Vence a las 72 h. Se entrega **en persona o por un canal cifrado, nunca por chat en claro** (§2).
- En el primer ingreso, el ADMIN nuevo cambia la contraseña y **enrola el 2FA obligatoriamente**; sin eso no llega a una sesión completa. Sigue los pasos 6 a 8 del camino A.

Eventos: `user.created`, `role.assigned` y `user.admin_created`, con el sistema como actor y `request_id = cli:create-user`.

### 4.5 Destino de la base y `--confirm-host`

`unlock-user`, `reset-password`, `reset-mfa`, `create-user`, `create-admin` y `db:migrate` imprimen `Destino: host X, base Y.` antes de conectar. Léelo antes de seguir: dice a qué base apunta el `.env`. Conservan sus demás banderas.

Con un host no local y sin la bandera, la salida es esta, y no se conecta ni se escribe nada:

```text
Destino: host db, base sisrep.
El host "db" no es local: repite con --confirm-host. No se conectó ni se escribió nada.
```

Si el host no es `localhost`, `127.0.0.1` o `::1`, el comando no conecta sin `--confirm-host`. Es una confirmación aparte de `--confirm`, que solo autoriza dar el rol ADMIN.

**Un host de servicio Docker (`db`, `postgres`) cuenta como no local**, por dos motivos:

- El comando compara el texto del host y no resuelve el nombre. Un nombre no dice dónde está la base: `db` puede ser un contenedor de esta máquina o un servidor de otra red, según desde dónde se corra.
- Un `.env` de producción copiado por error se ve igual que uno de desarrollo si los dos usan un nombre. La confirmación obliga a mirar el destino antes de escribir.

El servicio `migrate` de `docker-compose.yml` pasa `--confirm-host` porque ahí el destino lo fija el propio compose. A mano, dentro de un contenedor, se agrega igual: `docker compose run --rm api node dist/cli/create-user.js --confirm-host …`.

`localhost` tampoco prueba que la base sea de prueba: un túnel SSH se ve como local. Lee la línea de destino aunque el comando no pida confirmación.

## 5. Eventos que conviene revisar

Todos son de la categoría `security`. Hasta que exista el visor de auditoría (HITO 3), se leen en la base con esta consulta, **solo de lectura**. Va dentro de una transacción `read only`, así que la base rechaza cualquier escritura aunque el usuario de conexión pueda escribir, y termina con `rollback`. 0B.10 agrega un rol de base de datos de solo lectura para estas consultas; cuando exista, se usa ese usuario de conexión:

```sql
begin transaction read only;
select occurred_at, action, actor_user_id, request_id, reason, after
from audit_event
where entity_id = '<id del usuario>'
order by occurred_at desc
limit 50;
rollback;
```

| Evento | Lo deja | Qué buscar |
|---|---|---|
| `auth.mfa_failed` | Cada código del 2FA incorrecto (con el tipo: TOTP o recuperación) | Muchos fallos que el ADMIN no reconoce: alguien tiene su contraseña |
| `auth.mfa_suspicious_attempts` | Cada 10 fallos de un mismo contador del 2FA | Ídem, ya como alerta |
| `auth.suspicious_attempts` | Cada 10 fallos de contraseña | Intentos de adivinar la contraseña |
| `auth.unlocked` | `unlock-user` | Que coincida con un pedido verificado |
| `auth.password_reset` | Reset por la API o por `reset-password` | Actor y hora, contra lo anotado en §2 |
| `mfa.reset` | `mfa-reset` o `reset-mfa` | Ídem |
| `user.admin_created` | `create-user --role ADMIN --confirm` (§4.4) | Un ADMIN nuevo que nadie pidió es señal de servidor comprometido |
| `auth.password_changed` | El ADMIN al cambiar la temporal | Que ocurra después del reset |
| `mfa.enrolled` | El nuevo enrolamiento | Que ocurra después del reset del 2FA |
| `auth.login_succeeded` | Cada login con contraseña correcta | Logins de horas o lugares raros antes del bloqueo |

El log de errores de la API tiene además `auth.mfa_failures_accumulated`, una línea por cada fallo del 2FA desde el 10.º acumulado. El monitoreo del HITO 7 debe notificarla; mientras no exista, revísala a mano si hay sospecha.

## 6. Qué no hacer

- Resetear sin verificar por otro canal, aunque el pedido parezca urgente o venga "del dueño".
- Mandar la temporal por chat en claro, o por el mismo canal del pedido.
- **Editar a mano cualquier tabla de la base, nunca** (`app_user`, `user_mfa`, `mfa_attempt` ni ninguna otra): se pierde la auditoría y se rompen las invariantes. Para todo lo de este runbook hay un comando o un endpoint; la única consulta directa permitida es la de §5, de solo lectura.
- Usar `unlock-user` cuando el ADMIN no reconoce los fallos: eso le da más intentos al atacante. Corresponde el reset de contraseña.
