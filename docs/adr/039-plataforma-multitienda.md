# ADR-039: varias tiendas en una instalación y admin de plataforma

Estado: aceptada (decisión del dueño del producto, 2026-12-10). Reemplaza «multi-tenant fuera del MVP».

## Contexto

El sistema se alquila. Una sola instalación (web en Vercel, API y PostgreSQL en Render) atiende a varias
tiendas, y quien alquila (el «admin supremo») las da de alta, las suspende y les da soporte.

## Decisión

- **Identidad de plataforma separada** (`platform_admin`, con su 2FA, sesiones, refresh y auditoría).
  Ninguna fila pertenece a una organización. Sus tokens llevan audiencia `sisrep-platform`; los de
  tienda, `sisrep-api`. Ninguno vale en las rutas del otro. 2FA TOTP obligatorio.
- Se crea y se recupera **solo desde el servidor** (`create-platform-admin`, `--reset`).
- **Un solo formulario de ingreso.** Sin código de tienda se prueba el admin de plataforma y, si hay una
  sola tienda, su usuario. Con código, el usuario de esa tienda. Todo rechazo responde lo mismo.
- `organization`: `slug` obligatorio (el código de tienda), `status` ACTIVE o SUSPENDED y
  `business_type` (texto, hoy `AUTOPARTS`). Suspendida: no se inicia sesión, no se refresca y no se
  opera (lo comprueba el guard en cada petición).
- **Un solo alta de tienda** (API y `create-admin`): organización, almacén central, rol ADMIN y
  provisionales, margen mínimo global, usuario ADMIN con contraseña temporal y auditoría.
- **Soporte:** un usuario por tienda (`app_user.is_support`) sin contraseña utilizable, con rol ADMIN,
  invisible e intocable para la tienda. La sesión dura 30 minutos, no se refresca, exige motivo y lleva
  el id del admin de plataforma: cada evento de auditoría y cada petición que cambia algo quedan con él.
- La **auditoría de plataforma** (`platform_audit_event`) es de solo inserción: copia de los eventos de
  tienda hechos por la plataforma, sin valores, más los de la propia cuenta.
- El **estado del sistema** (respaldos y errores) es de la plataforma, no de una tienda.
- Los números de venta, cotización y transferencia son **consecutivos por tienda**
  (`document_counter` y un disparador).

## Alternativas descartadas

- Un `app_user` sin organización como superadmin: obliga a que cada consulta acepte organización nula.
- Una instalación por tienda: multiplica respaldos, migraciones y costo.
- «Entrar como» el ADMIN real de la tienda: la auditoría diría que fue él.

## Aislamiento y lo que queda pendiente

El aislamiento sigue en la aplicación: cada consulta filtra por la organización del token, con pruebas de
dos tiendas. Quedan pendientes, como segunda barrera: **RLS** en PostgreSQL y **claves foráneas
compuestas** `(organization_id, id)` donde todavía son simples. Tampoco hay **facturación del alquiler**
ni **otros tipos de negocio** con funciones distintas (`business_type` solo se guarda). Con más de una
instancia de la API, la caché de políticas y el importador necesitan revisión.
