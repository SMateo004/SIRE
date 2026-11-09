# `apps/web`

Cascarón de la web. Cada carpeta aparece con su primer archivo.

| Carpeta | Contenido | Desde |
|---|---|---|
| `src/app` | Arranque, proveedores y rutas | W-03 |
| `src/design` | Tokens y componentes del sistema de diseño | W-04 |
| `src/api` | Cliente de la API y errores normalizados | W-11 |
| `src/session` | Access token en memoria, refresh y coordinación entre pestañas | W-12 |
| `src/screens` | Una carpeta por pantalla | W-21 |

Los tests van junto al archivo que prueban, con el nombre `*.test.ts` o `*.test.tsx`.

```bash
pnpm --filter @sisrep/web test
```
