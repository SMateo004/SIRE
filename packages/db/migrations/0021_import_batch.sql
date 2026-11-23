-- 0021 · Lote del importador de productos (IMP-02) y movimiento INITIAL_STOCK del kardex (IMP-23).
-- Parte generada por drizzle-kit (la regla de signo compara el tipo como texto, porque el valor nuevo
-- del enum no se puede usar en la misma transacción que lo crea); al final, lo escrito a mano.
CREATE TYPE "public"."import_batch_status" AS ENUM('VALIDATED', 'WITH_ERRORS', 'APPLIED', 'REVERTED');--> statement-breakpoint
ALTER TYPE "public"."stock_movement_type" ADD VALUE 'INITIAL_STOCK';--> statement-breakpoint
CREATE TABLE "import_batch" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"file_hash" text NOT NULL,
	"format" text NOT NULL,
	"status" "import_batch_status" NOT NULL,
	"row_count" integer NOT NULL,
	"error_count" integer NOT NULL,
	"warning_count" integer NOT NULL,
	"new_brands" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"new_categories" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"applied_by_user_id" uuid,
	"applied_at" timestamp with time zone,
	"applied_summary" jsonb,
	CONSTRAINT "import_batch_format_ck" CHECK ("import_batch"."format" IN ('xlsx', 'csv')),
	CONSTRAINT "import_batch_applied_ck" CHECK (("import_batch"."status" IN ('APPLIED', 'REVERTED')) = ("import_batch"."applied_at" IS NOT NULL)
        AND ("import_batch"."applied_at" IS NULL) = ("import_batch"."applied_by_user_id" IS NULL)),
	CONSTRAINT "import_batch_errors_ck" CHECK (("import_batch"."status" = 'WITH_ERRORS') = ("import_batch"."error_count" > 0))
);
--> statement-breakpoint
CREATE TABLE "import_batch_row" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"row_number" integer NOT NULL,
	"data" jsonb NOT NULL,
	"existing_product_id" uuid,
	"product_id" uuid
);
--> statement-breakpoint
CREATE TABLE "import_row_issue" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"sheet" text NOT NULL,
	"row_number" integer NOT NULL,
	"field" text,
	"severity" text NOT NULL,
	"code" text NOT NULL,
	"message" text NOT NULL,
	CONSTRAINT "import_row_issue_severity_ck" CHECK ("import_row_issue"."severity" IN ('ERROR', 'WARNING'))
);
--> statement-breakpoint
ALTER TABLE "stock_movement" DROP CONSTRAINT "stock_movement_sign_by_type";--> statement-breakpoint
ALTER TABLE "import_batch" ADD CONSTRAINT "import_batch_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batch" ADD CONSTRAINT "import_batch_branch_id_branch_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batch" ADD CONSTRAINT "import_batch_created_by_user_id_app_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batch" ADD CONSTRAINT "import_batch_applied_by_user_id_app_user_id_fk" FOREIGN KEY ("applied_by_user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batch_row" ADD CONSTRAINT "import_batch_row_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batch_row" ADD CONSTRAINT "import_batch_row_batch_id_import_batch_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."import_batch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batch_row" ADD CONSTRAINT "import_batch_row_existing_product_id_product_id_fk" FOREIGN KEY ("existing_product_id") REFERENCES "public"."product"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batch_row" ADD CONSTRAINT "import_batch_row_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_row_issue" ADD CONSTRAINT "import_row_issue_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_row_issue" ADD CONSTRAINT "import_row_issue_batch_id_import_batch_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."import_batch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "import_batch_file_uq" ON "import_batch" USING btree ("organization_id","file_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "import_batch_row_uq" ON "import_batch_row" USING btree ("batch_id","row_number");--> statement-breakpoint
CREATE INDEX "import_row_issue_batch_idx" ON "import_row_issue" USING btree ("batch_id","row_number");--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_sign_by_type" CHECK (case "stock_movement"."type"::text
        when 'PURCHASE_ENTRY' then "stock_movement"."quantity" > 0
        when 'RETURN' then "stock_movement"."quantity" > 0
        when 'INITIAL_STOCK' then "stock_movement"."quantity" > 0
        when 'SALE_EXIT' then "stock_movement"."quantity" < 0
        else "stock_movement"."quantity" <> 0 end);--> statement-breakpoint

-- Desde aquí, escrito a mano (no lo genera drizzle-kit).

-- La aplicación no borra lotes, filas ni incidencias (IMP-02): quedan como registro de lo que se
-- cargó. Las incidencias tampoco se editan.
REVOKE DELETE, TRUNCATE ON import_batch, import_batch_row FROM app_rw;
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON import_row_issue FROM app_rw;
