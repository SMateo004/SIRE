# W-01: cookie `__Secure-` en `http://localhost` y orígenes de Vite

**Fecha:** 2026-11-08. **Resultado:** el desarrollo local **no necesita HTTPS** en los navegadores probados. Vite debe abrirse por `http://localhost:5173`, no por `127.0.0.1`.

## Cómo se probó

Con la API real y `vite` al frente, sobre una base PostgreSQL desechable y los usuarios ficticios del seed de desarrollo (contraseña generada en la corrida). Una página temporal, servida por Vite y no versionada, ejecutó esta secuencia en el navegador:

1. `refresh` sin sesión.
2. `login` con `vendedor1`.
3. Lectura de `document.cookie`.
4. `refresh` dos veces, para confirmar que la cookie rotada también se guarda.
5. `logout` y otro `refresh`.

La API envió exactamente esta cookie (valor omitido):

```text
__Secure-sisrep_rt=<valor>; Path=/api/v1/auth; HttpOnly; Secure; SameSite=Strict
```

## Resultado por navegador

| Paso | Espera | Edge 157 (headless) | Chromium 152 (panel de Claude) | Firefox 86 (headless) |
|---|---|---|---|---|
| `refresh` sin sesión | 401 | 401 | 401 | 401 |
| `login` (`scope: full`) | 200 | 200 | 200 | 200 |
| JavaScript ve la cookie | no | no | no | no |
| `refresh` 1 y 2 | 200 | 200 | 200 | 200 |
| `logout` | 204 | 204 | 204 | 204 |
| `refresh` tras `logout` | 401 | 401 | 401 | 401 |

Los tres tratan `http://localhost` como contexto seguro (`isSecureContext: true`).

En la primera corrida, el panel de Claude recibió 500 en el `login`. El log de la API muestra un timeout de conexión a PostgreSQL con la máquina cargada por otras pruebas, no un problema de la cookie. La segunda corrida dio el resultado de la tabla.

## `AUTH_ALLOWED_ORIGINS`

Medido con `POST /api/v1/auth/refresh` y distintos `Origin`. El 401 significa que pasó el control de origen y solo faltó la cookie.

| Configuración de la API | `Origin` | Respuesta |
|---|---|---|
| Sin la variable (valor de desarrollo) o `.env.example` | `http://localhost:5173` | 401 |
| Sin la variable | `http://localhost:8080` | 401 |
| Sin la variable | `http://ajeno.test` | 403 |
| Sin la variable | sin `Origin` | 403 |
| Sin la variable | `http://127.0.0.1:5173` | 403 |
| Valor por defecto de `docker-compose.yml` (solo `:8080`) | `http://localhost:5173` | 403 |
| Valor por defecto de `docker-compose.yml` (solo `:8080`) | `http://localhost:8080` | 401 |

El proxy de Vite conserva el `Origin` del navegador. Dos consecuencias para trabajar en local:

- Con la API de `pnpm --filter @sisrep/api dev` y el `.env` de ejemplo, Vite funciona sin más.
- Con la API de Docker Compose, Vite recibe 403 salvo que `.env` defina `AUTH_ALLOWED_ORIGINS` con `http://localhost:5173`.

## Sin verificar

- **Safari:** no hay macOS en este equipo. Quien desarrolle con Safari debe repetir la prueba.
- **Google Chrome:** no está instalado. Se probó su motor mediante Edge y Chromium.
- **Firefox actual:** solo se probó la versión 86, la instalada.
