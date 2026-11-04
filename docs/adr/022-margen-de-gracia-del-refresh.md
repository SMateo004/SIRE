# ADR-022: Margen de gracia en la rotación del refresh token

- **Estado**: Propuesto (2026-11-03). Pendiente de aprobación; **no implementado**. Si se acepta, reemplaza la regla "Reutilización detectada" de ADR-005 §2 solo dentro de la ventana definida aquí; fuera de ella, ADR-005 sigue igual.
- **Relacionado**: ADR-005 §2 y §3, ADR-021; `apps/api/src/modules/auth/internal/session.service.ts`; test "dos refresh en paralelo con el mismo token" de `auth.int.test.ts`

## Contexto

Con la rotación estricta de ADR-005, presentar un refresh ya usado revoca la sesión entera. Es lo correcto ante un robo, pero también ocurre sin ningún ataque cuando el mismo navegador renueva dos veces a la vez con la misma cookie: dos pestañas que vencen juntas, un doble clic o un reintento automático. El test de 0B.3 lo deja definido: una petición rota, la otra cuenta como reutilización y la sesión cae. El vendedor tiene que volver a iniciar sesión en medio de una venta.

**Qué resuelve y qué no.** Este ADR resuelve la **concurrencia**: dos peticiones con el mismo refresh que llegan casi juntas desde el mismo navegador. **No resuelve las respuestas perdidas**. Si el servidor rota y la respuesta con la cookie nueva no llega al navegador (se cortó la red o se cerró la pestaña), el navegador se queda con el refresh viejo. El sucesor nunca se usa, y cuando la ventana vence, presentar el viejo revoca la sesión como hoy. Recuperar respuestas perdidas exigiría reenviar el sucesor, que no se puede: de él solo guardamos el hash. Queda fuera de alcance; la mitigación es que la web serialice el refresh.

## Decisión

1. **Regla.** Llega un refresh `T` que ya está usado. Sea `S` el refresh que se emitió al rotar `T`, su sucesor inmediato. Si se cumplen las cuatro condiciones:
   - `now() − T.used_at ≤ refreshGraceSeconds`;
   - `S` existe y `S.used_at` es nulo;
   - `T` es el inmediato anterior de `S` (no uno de dos rotaciones atrás);
   - la sesión sigue activa (no revocada, dentro de la vida máxima y de la inactividad, y el usuario no está desactivado);

   entonces se responde **401 sin revocar la sesión**, sin emitir tokens y sin evento de seguridad. En cualquier otro caso se revoca la sesión y se registra `auth.refresh_reuse_detected`, como hoy.
2. **Ventana.** `refreshGraceSeconds` vale **10 s** por defecto y se configura por organización en `auth_policy` (entre 0 y 60). Con **0** el comportamiento es el estricto de ADR-005. La ventana se mide desde `T.used_at`, que no cambia, así que presentar `T` varias veces no la extiende. El borde es inclusivo: a los 10,000 s todavía vale.
3. **Por qué 401 y no la cookie nueva.** De `S` solo guardamos el hash, así que no se puede reenviar. No hace falta: la pestaña que ganó ya dejó `S` en la cookie, que es la misma para todo el navegador. La web, ante un 401 del refresh, reintenta **una sola vez**; el segundo intento usa `S` y funciona.
4. **Datos.** La migración 0005 agrega `refresh_token.replaced_by_id` (uuid, nulo, FK a `refresh_token`). Se completa en la misma transacción que marca `used_at` y crea `S`. Sin este vínculo no hay forma de saber cuál es el sucesor de `T`.
5. **Concurrencia.** No cambia el mecanismo de 0B.3: el `UPDATE … WHERE used_at IS NULL` deja pasar a una sola petición. La segunda espera el bloqueo de la fila, encuentra `T` usado y ahora evalúa la regla del punto 1 en lugar de revocar directamente.

## Alternativas descartadas

- **Devolver otra vez `S` a quien llega segundo:** habría que guardar `S` en claro o cifrado. Un refresh legible en la base contradice ADR-005 §2.
- **Ventana larga (minutos):** cubriría más respuestas perdidas, pero le daría a un ladrón minutos para usar `T` sin que se detecte.
- **Reutilizar el mismo refresh durante unos segundos (sin rotar):** pierde la detección de reutilización en esa ventana para cualquier atacante, no solo para el navegador propio.

## Consecuencias

- **Riesgo aceptado.** Si un atacante roba `T` y lo usa primero, y el usuario legítimo presenta `T` dentro de la ventana, hoy se detecta y se revoca; con la gracia, no. La detección se demora pero no se pierde: ocurre cuando el usuario reintenta fuera de la ventana, o cuando el atacante usa `S` y el usuario vuelve a presentar `T`.
- La web tiene que reintentar una vez el refresh ante un 401, y aun así conviene que lo serialice entre pestañas (HITO 3).
- El test de 0B.3 "dos refresh en paralelo: uno rota y el otro cuenta como reutilización" cambia de resultado esperado (test 1 de abajo).

## Verificación (8 tests, integración con PostgreSQL real)

1. **Paralelo:** dos refresh simultáneos con el mismo token → uno 200 y otro 401. La sesión **no** se revoca, no queda `auth.refresh_reuse_detected`, y el refresh que ganó sigue sirviendo. Reemplaza al test de 0B.3.
2. **Dentro de la ventana, con el sucesor sin usar:** presentar `T` → 401, la sesión sigue activa, y reintentar con `S` → 200.
3. **Fuera de la ventana:** con `T.used_at` 11 s atrás, presentar `T` → 401, sesión revocada (`REFRESH_REUSE`) y evento.
4. **Sucesor ya usado:** dentro de la ventana, pero `S` ya rotó → revoca y deja evento.
5. **Dos rotaciones atrás:** `T` → `S` → `S2`, presentar `T` dentro de la ventana de `T` → revoca, porque `T` no es el inmediato anterior del refresh vigente.
6. **Ventana en 0:** con `refreshGraceSeconds = 0` en `auth_policy`, el caso del test 2 revoca: comportamiento estricto.
7. **Borde:** con `T.used_at` exactamente `refreshGraceSeconds` atrás → 401 sin revocar; un milisegundo después → revoca. Se fija el reloj desde la base (`now()`) para que el test no dependa del tiempo real.
8. **No se extiende:** presentar `T` cinco veces dentro de la ventana → cinco 401 sin revocar. Pasada la ventana, contada desde el primer uso, el siguiente revoca.
