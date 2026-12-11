-- 0027 · Nombres de marca y de categoría sin distinguir mayúsculas con la collation ICU raíz (H6, 2026-12-02).
-- 0018 usaba lower(name), que depende de la collation de la base: con LC_CTYPE=C, lower('Á') no cambia y
-- «ÁCIDO» y «ácido» eran dos marcas para la base y una para el importador (toLowerCase de JavaScript).
-- "und-x-icu" baja igual en cualquier base (requiere PostgreSQL con ICU: Windows, la imagen oficial y
-- Render lo traen). Si una base en C ya tiene «Ácido» y «ácido», esta migración falla: unificarlas antes.
DROP INDEX "brand_org_lower_name_uq";--> statement-breakpoint
DROP INDEX "category_org_root_lower_name_uq";--> statement-breakpoint
DROP INDEX "category_org_parent_lower_name_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "brand_org_lower_name_uq" ON "brand" USING btree ("organization_id",lower("name" collate "und-x-icu"));--> statement-breakpoint
CREATE UNIQUE INDEX "category_org_root_lower_name_uq" ON "category" USING btree ("organization_id",lower("name" collate "und-x-icu")) WHERE "category"."parent_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "category_org_parent_lower_name_uq" ON "category" USING btree ("organization_id","parent_id",lower("name" collate "und-x-icu")) WHERE "category"."parent_id" is not null;