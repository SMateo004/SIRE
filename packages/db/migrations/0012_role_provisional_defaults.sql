-- 0012 · Vendedor y Almacenista por organización, marcados como provisionales hasta E-28 (0B.6, B6-21).
ALTER TABLE "role" ADD COLUMN "provisional" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
INSERT INTO "role" ("organization_id", "name", "description", "scope", "provisional")
SELECT o."id", d."name", 'Provisional hasta confirmar E-28.', 'BRANCH', true
FROM "organization" o CROSS JOIN (VALUES ('Vendedor'), ('Almacenista')) AS d("name")
ON CONFLICT ("organization_id", lower("name")) DO NOTHING;
--> statement-breakpoint
-- Una base de desarrollo ya sembrada los tiene con otro id y los permisos anteriores.
UPDATE "role" SET "provisional" = true
WHERE "system_key" IS NULL AND lower("name") IN ('vendedor', 'almacenista');
--> statement-breakpoint
-- ADR-006 §4: un cambio de permisos vale desde el siguiente request.
UPDATE "app_user" SET "perm_version" = "perm_version" + 1
WHERE "id" IN (
  SELECT a."user_id" FROM "user_role_assignment" a
  JOIN "role" r ON r."id" = a."role_id"
  WHERE r."provisional"
);
--> statement-breakpoint
DELETE FROM "role_permission" p
USING "role" r
WHERE p."role_id" = r."id" AND r."provisional" AND (
  p."permission_key" IN (
    'transferencia.solicitar',
    'producto.ver_costo', 'margen.ver', 'compra.registrar_costo'
  )
  OR (lower(r."name") = 'almacenista'
      AND p."permission_key" IN ('transferencia.enviar', 'transferencia.recibir'))
);
--> statement-breakpoint
INSERT INTO "role_permission" ("role_id", "permission_key")
SELECT r."id", d."key"
FROM "role" r
JOIN (VALUES
  ('vendedor', 'producto.ver'),
  ('vendedor', 'stock.ver'),
  ('vendedor', 'stock.ver_otras_sucursales'),
  ('vendedor', 'venta.crear'),
  ('vendedor', 'cliente.gestionar'),
  ('almacenista', 'producto.ver'),
  ('almacenista', 'stock.ver'),
  ('almacenista', 'stock.ver_otras_sucursales'),
  ('almacenista', 'stock.reubicar'),
  ('almacenista', 'compra.recepcionar')
) AS d("role", "key") ON d."role" = lower(r."name")
WHERE r."provisional"
ON CONFLICT DO NOTHING;
