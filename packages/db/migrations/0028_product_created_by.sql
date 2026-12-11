-- 0028 · Quién dio de alta cada producto (ficha y listados). Generada por drizzle-kit; el relleno de
-- los productos existentes se agregó a mano: primero el actor del evento product.created y, para los
-- que creó el importador, quien aplicó el lote. Los demás (seed, anteriores a la auditoría) quedan
-- en nulo y la web muestra «sin registro».
-- Era la 0027; se renumeró a 0028 porque ops/respaldos ya usa 0027 (0027_catalog_names_icu).
ALTER TABLE "product" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "product" ADD CONSTRAINT "product_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
UPDATE "product" p SET "created_by" = e."actor_user_id"
FROM (
  SELECT DISTINCT ON (entity_id) entity_id, actor_user_id
  FROM "audit_event"
  WHERE entity_type = 'product' AND action = 'product.created' AND actor_user_id IS NOT NULL
  ORDER BY entity_id, occurred_at
) e
WHERE e.entity_id = p.id::text AND p."created_by" IS NULL;--> statement-breakpoint
UPDATE "product" p SET "created_by" = b."applied_by_user_id"
FROM "import_batch_row" r
JOIN "import_batch" b ON b.id = r.batch_id
WHERE r.product_id = p.id AND b."applied_by_user_id" IS NOT NULL AND p."created_by" IS NULL;
