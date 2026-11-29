-- 0018 · Nombres de marca y de categoría únicos sin distinguir mayúsculas (2026-11-19).
-- Si una base ya tiene "Bosch" y "BOSCH", esta migración falla: hay que unificarlas antes.
CREATE UNIQUE INDEX "brand_org_lower_name_uq" ON "brand" USING btree ("organization_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "category_org_root_lower_name_uq" ON "category" USING btree ("organization_id",lower("name")) WHERE "category"."parent_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "category_org_parent_lower_name_uq" ON "category" USING btree ("organization_id","parent_id",lower("name")) WHERE "category"."parent_id" is not null;