-- 0017 · Roles de organización que acompañan a Vendedor y Almacenista (2026-11-19). Escrita a mano.
--
-- Un rol de sucursal no otorga permisos de organización (ADR-006 §4). Vendedor y Almacenista traían
-- producto.ver, y Vendedor cliente.gestionar, que son de organización: no tenían efecto. Esos
-- permisos pasan a dos roles de organización provisionales que se asignan junto con los de sucursal.
-- Lo que cada usuario puede hacer queda igual a lo aprobado en B6-21.

INSERT INTO "role" ("organization_id", "name", "description", "scope", "provisional")
SELECT o."id", d."name", d."description", 'ORGANIZATION', true
FROM "organization" o CROSS JOIN (VALUES
  ('Consulta de catálogo', 'Provisional: ver el catálogo. Acompaña a Vendedor y Almacenista.'),
  ('Clientes', 'Provisional: gestionar clientes. Acompaña al Vendedor.')
) AS d("name", "description")
ON CONFLICT ("organization_id", lower("name")) DO NOTHING;
--> statement-breakpoint
INSERT INTO "role_permission" ("role_id", "permission_key")
SELECT r."id", d."key"
FROM "role" r
JOIN (VALUES
  ('consulta de catálogo', 'producto.ver'),
  ('clientes', 'cliente.gestionar')
) AS d("role", "key") ON d."role" = lower(r."name")
WHERE r."provisional" AND r."scope" = 'ORGANIZATION'
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Cada usuario con Vendedor o Almacenista provisional recibe sus roles de organización.
INSERT INTO "user_role_assignment" ("user_id", "role_id", "branch_id")
SELECT DISTINCT a."user_id", c."id", NULL::uuid
FROM "user_role_assignment" a
JOIN "role" r ON r."id" = a."role_id" AND r."provisional" AND r."scope" = 'BRANCH'
JOIN (VALUES
  ('vendedor', 'consulta de catálogo'),
  ('vendedor', 'clientes'),
  ('almacenista', 'consulta de catálogo')
) AS m("branch_role", "companion") ON m."branch_role" = lower(r."name")
JOIN "role" c ON c."organization_id" = r."organization_id"
  AND c."provisional" AND c."scope" = 'ORGANIZATION' AND lower(c."name") = m."companion"
WHERE NOT EXISTS (
  SELECT 1 FROM "user_role_assignment" x
  WHERE x."user_id" = a."user_id" AND x."role_id" = c."id"
);
--> statement-breakpoint
-- Los permisos de organización salen de los roles de sucursal provisionales, donde no tenían efecto.
DELETE FROM "role_permission" p
USING "role" r
WHERE p."role_id" = r."id" AND r."provisional" AND r."scope" = 'BRANCH'
  AND p."permission_key" IN ('producto.ver', 'cliente.gestionar');
--> statement-breakpoint
-- ADR-006 §4: un cambio de permisos vale desde el siguiente request.
UPDATE "app_user" SET "perm_version" = "perm_version" + 1
WHERE "id" IN (
  SELECT a."user_id" FROM "user_role_assignment" a
  JOIN "role" r ON r."id" = a."role_id"
  WHERE r."provisional"
);
