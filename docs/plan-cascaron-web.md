# Plan del cascarón de la web

Sin código. Va sobre `pr/0b-5`: necesita sus rutas de 2FA. Empieza cuando 0B.4 y 0B.5 estén fusionados. Hoy `main` tiene el prototipo (PR #18) en `apps/web`: este cascarón lo reemplaza, y el prototipo sigue en la rama `proto/dueno`.

## Alcance

| Pantalla | Alcance del token | Rutas de la API |
|---|---|---|
| Login | sin sesión | `POST /auth/login` |
| Cambio de contraseña | `password_change`, `full` | `POST /auth/password` |
| Enrolamiento del 2FA: QR o clave, confirmación y códigos de recuperación mostrados una sola vez | `mfa_enroll` | `POST /auth/mfa/enroll`, `POST /auth/mfa/enroll/confirm` |
| Verificación del 2FA, con TOTP o código de recuperación | `mfa_verify` | `POST /auth/mfa/verify` |
| Inicio vacío con la sesión | `full` | `GET /auth/me`, `POST /auth/logout` |

**Fuera:** usuarios y roles, paso reciente en pantalla, gestión de sesiones, POS y catálogo.

## Cómo se decide qué pantalla mostrar

Una sola función, a partir del `scope` que devuelve la API: `password_change` → cambio de contraseña; `mfa_enroll` → enrolamiento; `mfa_verify` → verificación; `full` → inicio. El frontend no decide permisos: si la API dice 403, se muestra.

**Errores que hay que tratar:** 401 de login, 429 con `Retry-After` (cuenta regresiva), 401 `MFA_FAILED`, 401 `MFA_ATTEMPTS_EXCEEDED` (vuelve al login), 422 de política de contraseña con sus motivos.

## Tokens y sesión

- El access token vive **solo en memoria**, nunca en `localStorage`.
- Al abrir o recargar, se pide un refresh. La cookie es `HttpOnly`, y la API exige un `Origin` permitido.
- Al recibir 401, se refresca una vez y se reintenta; si falla, vuelve al login.

### Serializar el refresh entre pestañas

**Es obligatorio.** El refresh es rotativo: presentar uno ya usado **revoca la sesión entera** (ADR-005), y el margen de gracia de ADR-022 no está implementado. Dos pestañas que refrescan a la vez cierran la sesión del usuario.

- Un solo refresh a la vez entre pestañas, con la **Web Locks API** (`navigator.locks`).
- Dentro del lock, antes de llamar a la API, se comprueba si otra pestaña ya renovó.
- El token nuevo se reparte con **BroadcastChannel**. Dentro de cada pestaña, las peticiones esperan la misma promesa.
- El cierre de sesión también se avisa por ese canal.
- Sin Web Locks en el navegador: la web no refresca en paralelo y pide volver a entrar [SUPUESTO; los navegadores actuales la soportan].

## Sistema de diseño mínimo

| Pieza | Contenido |
|---|---|
| Tokens en CSS | Color semántico, tipografía, espacio, radio y **movimiento**: 200 ms o menos, y `prefers-reduced-motion` |
| Componentes | Botón, campo con error, formulario, aviso, tarjeta, diálogo, cuenta regresiva |
| Accesibilidad | AA, foco visible, todo por teclado, errores anunciados |
| Idioma | es-BO |

Sin modo oscuro ni animaciones de entrada (`docs/ruta-urgente.md`, HITO 3).

## Dependencias

Router, cliente de datos y validación: los mínimos, con versión exacta y al menos 14 días. El QR necesita una librería, o se muestra solo la clave para escribirla a mano: **decisión pendiente**. Recomiendo una librería de QR, porque escribir la clave en el mostrador es propenso a errores.

## Tests

- Unitarios: selección de pantalla por alcance; cuenta regresiva.
- Refresh: dos pestañas simuladas con el token vencido hacen **un solo** refresh y la sesión sigue activa.
- E2E contra la API real: login, cambio de contraseña, enrolamiento y entrada; 2FA incorrecto; 429; códigos de recuperación; salir en una pestaña cierra la otra.
- Accesibilidad con axe, y recorrido por teclado.
- Ninguna ruta de la web guarda tokens en almacenamiento persistente.

## A verificar antes de empezar

- Que el navegador acepte la cookie `__Secure-` en `http://localhost`. Si no, el desarrollo local necesita HTTPS.
- Que `AUTH_ALLOWED_ORIGINS` incluya el origen de Vite en desarrollo.

## Estimación

| Parte | Días-persona |
|---|---|
| Tokens de diseño | 1 – 1,5 |
| Componentes | 1 – 1,5 |
| Rutas, cliente de API y selección por alcance | 1,5 – 2,5 |
| Serialización del refresh | 0,5 – 1 |
| Login | 0,5 – 0,75 |
| Cambio de contraseña | 0,5 – 0,75 |
| Enrolamiento y verificación del 2FA | 1 – 1,5 |
| Tests E2E y accesibilidad | 1 – 1,5 |
| **Total** | **7 – 11** [estimación, sin medir] |

Está dentro de los 9 – 15 del HITO 3, que además incluye usuarios, roles, atajos del POS y visor de auditoría.
