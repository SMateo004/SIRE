# Web en Vercel, API y base en Render

Render se crea primero (`docs/despliegue.md`). Vercel publica la web y reenvía `/api` y `/health` a Render
(`vercel.json`), así que para el navegador todo está en una sola dirección y la sesión funciona sin cambios.

## Pasos

1. **Render:** New → Blueprint → este repositorio. Pide `AUTH_ALLOWED_ORIGINS`, `JWT_KEY_ID` y
   `JWT_PRIVATE_KEY` (las llaves se generan con `pnpm --filter @sisrep/api gen:jwt-key`).
2. Anota la dirección que Render le dio al servicio. Si no es `https://sisrep.onrender.com`, cámbiala en
   las dos líneas `destination` de `vercel.json`.
3. **Vercel:** Add New → Project → este repositorio, carpeta raíz del repositorio, Node 24. No hacen falta
   variables de entorno.
4. En Render, `AUTH_ALLOWED_ORIGINS` = la dirección de Vercel (y la de Render si también se usa), separadas
   por coma y sin barra final. Vuelve a desplegar.
5. **Primer admin supremo**, en el Shell del servicio de Render:

   ```bash
   cd /app/apps/api && node dist/cli/create-platform-admin.js --username supremo --full-name "Tu Nombre" --confirm-host
   ```

   Muestra la contraseña temporal una sola vez. Al entrar en la web, deja vacío «Código de tienda».

## A saber

- El plan gratuito de Vercel no es para uso comercial: para alquilar el sistema hace falta un plan pago.
- Con `TRUST_PROXY=hops:1` la API ve la dirección del reenvío de Vercel y no la del cliente: los intentos
  fallidos de ingreso se cuentan en conjunto. `hops:2` ve la del cliente, pero permite falsificarla a quien
  llame directo a Render. Se deja `hops:1` (más estricto) hasta restringir ese acceso directo.
- Las vistas previas de Vercel tienen otra dirección y no podrán iniciar sesión.
