-- 0004 · slug de la organización: el login lo exige cuando hay más de una (0B.3, ADR-005).
ALTER TABLE "organization" ADD COLUMN "slug" text;
--> statement-breakpoint
CREATE UNIQUE INDEX "organization_slug_uq" ON "organization" USING btree ("slug");
--> statement-breakpoint
ALTER TABLE "organization" ADD CONSTRAINT "organization_slug_check" CHECK ("organization"."slug" ~ '^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$');
