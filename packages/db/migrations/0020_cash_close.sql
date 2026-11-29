-- 0020 · Cierre de caja real y forma de reintegro de las devoluciones (MW-14). Parte generada por
-- drizzle-kit (salvo el DEFAULT temporal de refund_method: las devoluciones anteriores quedan en
-- CASH, que era el supuesto del cierre, y después la columna queda sin defecto); al final, lo
-- escrito a mano.
CREATE TABLE "cash_close" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"expected_cash" numeric(18, 4) NOT NULL,
	"counted_cash" numeric(18, 4) NOT NULL,
	"difference" numeric(18, 4) NOT NULL,
	"reason" text,
	"summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"closed_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"supersedes_id" uuid,
	CONSTRAINT "cash_close_counted_ck" CHECK ("cash_close"."counted_cash" >= 0),
	CONSTRAINT "cash_close_difference_ck" CHECK ("cash_close"."difference" = "cash_close"."counted_cash" - "cash_close"."expected_cash"),
	CONSTRAINT "cash_close_reason_ck" CHECK (("cash_close"."reason" IS NOT NULL AND length(btrim("cash_close"."reason")) > 0)
        OR ("cash_close"."difference" = 0 AND "cash_close"."supersedes_id" IS NULL AND "cash_close"."reason" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "sale_return" ADD COLUMN "refund_method" "payment_method" DEFAULT 'CASH' NOT NULL;--> statement-breakpoint
ALTER TABLE "sale_return" ALTER COLUMN "refund_method" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "cash_close" ADD CONSTRAINT "cash_close_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_close" ADD CONSTRAINT "cash_close_branch_id_branch_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_close" ADD CONSTRAINT "cash_close_closed_by_user_id_app_user_id_fk" FOREIGN KEY ("closed_by_user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cash_close_original_uq" ON "cash_close" USING btree ("organization_id","branch_id","business_date") WHERE "cash_close"."supersedes_id" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "cash_close_supersedes_uq" ON "cash_close" USING btree ("supersedes_id");--> statement-breakpoint
CREATE INDEX "cash_close_branch_date_idx" ON "cash_close" USING btree ("organization_id","branch_id","business_date");--> statement-breakpoint

-- Desde aquí, escrito a mano (no lo genera drizzle-kit).

-- Un cierre corrige a otro de la misma tabla.
ALTER TABLE "cash_close" ADD CONSTRAINT "cash_close_supersedes_id_cash_close_id_fk"
  FOREIGN KEY ("supersedes_id") REFERENCES "public"."cash_close"("id");
--> statement-breakpoint

-- El cierre es inmutable: corregirlo es otro cierre. REVOKE y trigger, como el historial de precios.
REVOKE UPDATE, DELETE, TRUNCATE ON cash_close FROM app_rw;
--> statement-breakpoint
CREATE TRIGGER cash_close_immutable BEFORE UPDATE OR DELETE ON cash_close
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER cash_close_no_truncate BEFORE TRUNCATE ON cash_close
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint

-- Permiso nuevo del catálogo (packages/shared/src/permissions.ts). ADMIN tiene filas explícitas con
-- todo el catálogo (ADR-006 §3); ningún otro rol lo recibe por defecto.
INSERT INTO permission (key, module, scope, description) VALUES
  ('caja.cerrar', 'ventas', 'BRANCH', 'Registrar y corregir el cierre de caja del día');
--> statement-breakpoint
INSERT INTO role_permission (role_id, permission_key)
SELECT r.id, 'caja.cerrar' FROM role r WHERE r.system_key = 'ADMIN'
ON CONFLICT DO NOTHING;
