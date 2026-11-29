-- 0015 · Ventas, devoluciones, cotizaciones y política de margen (HITO 6). Parte generada por drizzle-kit;
-- al final, lo escrito a mano.
CREATE TYPE "public"."margin_level" AS ENUM('PRODUCT', 'CATEGORY', 'GLOBAL');--> statement-breakpoint
CREATE TYPE "public"."payment_method" AS ENUM('CASH', 'QR', 'TRANSFER', 'CARD');--> statement-breakpoint
CREATE TYPE "public"."quote_status" AS ENUM('OPEN', 'CONVERTED');--> statement-breakpoint
CREATE TYPE "public"."sale_authorization_method" AS ENUM('SESSION');--> statement-breakpoint
CREATE TYPE "public"."sale_status" AS ENUM('COMPLETED', 'VOIDED');--> statement-breakpoint
CREATE TABLE "margin_policy" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"level" "margin_level" NOT NULL,
	"product_id" uuid,
	"category_id" uuid,
	"min_margin" numeric(7, 4) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "margin_policy_ref_ck" CHECK (("margin_policy"."level" = 'PRODUCT' AND "margin_policy"."product_id" IS NOT NULL AND "margin_policy"."category_id" IS NULL)
        OR ("margin_policy"."level" = 'CATEGORY' AND "margin_policy"."category_id" IS NOT NULL AND "margin_policy"."product_id" IS NULL)
        OR ("margin_policy"."level" = 'GLOBAL' AND "margin_policy"."product_id" IS NULL AND "margin_policy"."category_id" IS NULL)),
	CONSTRAINT "margin_policy_range_ck" CHECK ("margin_policy"."min_margin" >= 0 AND "margin_policy"."min_margin" < 1)
);
--> statement-breakpoint
CREATE TABLE "quote" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"number" bigint GENERATED ALWAYS AS IDENTITY (sequence name "quote_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"status" "quote_status" DEFAULT 'OPEN' NOT NULL,
	"seller_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"valid_until" timestamp with time zone NOT NULL,
	"currency" text DEFAULT 'BOB' NOT NULL,
	"iva_rate" numeric(7, 4) NOT NULL,
	"it_rate" numeric(7, 4) NOT NULL,
	"gross" numeric(18, 4) NOT NULL,
	"discount" numeric(18, 4) NOT NULL,
	"total" numeric(18, 4) NOT NULL,
	"iva" numeric(18, 4) NOT NULL,
	"it" numeric(18, 4) NOT NULL,
	"sale_id" uuid,
	CONSTRAINT "quote_currency_ck" CHECK ("quote"."currency" = 'BOB'),
	CONSTRAINT "quote_status_ck" CHECK (("quote"."status" = 'CONVERTED') = ("quote"."sale_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "quote_item" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"quote_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"product_id" uuid NOT NULL,
	"sku_snapshot" text NOT NULL,
	"name_snapshot" text NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"unit_price" numeric(18, 4) NOT NULL,
	"gross" numeric(18, 4) NOT NULL,
	"discount" numeric(18, 4) NOT NULL,
	"net" numeric(18, 4) NOT NULL,
	"iva" numeric(18, 4) NOT NULL,
	"it" numeric(18, 4) NOT NULL,
	CONSTRAINT "quote_item_quantity_ck" CHECK ("quote_item"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "sale" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"number" bigint GENERATED ALWAYS AS IDENTITY (sequence name "sale_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"status" "sale_status" DEFAULT 'COMPLETED' NOT NULL,
	"seller_user_id" uuid NOT NULL,
	"session_user_id" uuid NOT NULL,
	"workstation_id" uuid,
	"customer_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"physical_invoice_number" text,
	"quote_id" uuid,
	"currency" text DEFAULT 'BOB' NOT NULL,
	"gross" numeric(18, 4) NOT NULL,
	"discount" numeric(18, 4) NOT NULL,
	"total" numeric(18, 4) NOT NULL,
	"iva" numeric(18, 4) NOT NULL,
	"it" numeric(18, 4) NOT NULL,
	"below_minimum" boolean NOT NULL,
	"authorization_method" "sale_authorization_method",
	"authorization_reason" text,
	"authorized_by_user_id" uuid,
	"void_reason" text,
	"voided_by_user_id" uuid,
	"voided_at" timestamp with time zone,
	CONSTRAINT "sale_currency_ck" CHECK ("sale"."currency" = 'BOB'),
	CONSTRAINT "sale_invoice_ck" CHECK ("sale"."physical_invoice_number" IS NULL OR length("sale"."physical_invoice_number") BETWEEN 1 AND 30),
	CONSTRAINT "sale_authorization_ck" CHECK (("sale"."authorization_reason" IS NULL) = ("sale"."authorized_by_user_id" IS NULL)
        AND ("sale"."authorization_reason" IS NULL) = ("sale"."authorization_method" IS NULL)),
	CONSTRAINT "sale_void_ck" CHECK (("sale"."status" = 'VOIDED') = ("sale"."voided_at" IS NOT NULL)
        AND ("sale"."voided_at" IS NULL) = ("sale"."void_reason" IS NULL)
        AND ("sale"."voided_at" IS NULL) = ("sale"."voided_by_user_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "sale_item" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"sale_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"product_id" uuid NOT NULL,
	"sku_snapshot" text NOT NULL,
	"name_snapshot" text NOT NULL,
	"location_id" uuid NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"unit_price" numeric(18, 4) NOT NULL,
	"gross" numeric(18, 4) NOT NULL,
	"discount" numeric(18, 4) NOT NULL,
	"net" numeric(18, 4) NOT NULL,
	"unit_cost_snapshot" numeric(18, 4) NOT NULL,
	"cost" numeric(18, 4) NOT NULL,
	"iva_rate" numeric(7, 4) NOT NULL,
	"it_rate" numeric(7, 4) NOT NULL,
	"iva" numeric(18, 4) NOT NULL,
	"it" numeric(18, 4) NOT NULL,
	"margin" numeric(12, 4) NOT NULL,
	"min_margin" numeric(7, 4) NOT NULL,
	"min_margin_level" "margin_level" NOT NULL,
	"below_minimum" boolean NOT NULL,
	CONSTRAINT "sale_item_quantity_ck" CHECK ("sale_item"."quantity" > 0),
	CONSTRAINT "sale_item_net_ck" CHECK ("sale_item"."net" > 0 AND "sale_item"."net" = "sale_item"."gross" - "sale_item"."discount")
);
--> statement-breakpoint
CREATE TABLE "sale_payment" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"sale_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"method" "payment_method" NOT NULL,
	"currency" text DEFAULT 'BOB' NOT NULL,
	"amount" numeric(18, 4) NOT NULL,
	"change" numeric(18, 4) DEFAULT '0' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sale_payment_currency_ck" CHECK ("sale_payment"."currency" = 'BOB'),
	CONSTRAINT "sale_payment_amount_ck" CHECK ("sale_payment"."amount" > 0 AND "sale_payment"."change" >= 0),
	CONSTRAINT "sale_payment_change_ck" CHECK ("sale_payment"."method" = 'CASH' OR "sale_payment"."change" = 0)
);
--> statement-breakpoint
CREATE TABLE "sale_return" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"sale_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"refund_total" numeric(18, 4) NOT NULL,
	CONSTRAINT "sale_return_reason_ck" CHECK (length(trim("sale_return"."reason")) > 0)
);
--> statement-breakpoint
CREATE TABLE "sale_return_item" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"sale_return_id" uuid NOT NULL,
	"sale_item_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"refund" numeric(18, 4) NOT NULL,
	CONSTRAINT "sale_return_item_quantity_ck" CHECK ("sale_return_item"."quantity" > 0)
);
--> statement-breakpoint
ALTER TABLE "margin_policy" ADD CONSTRAINT "margin_policy_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "margin_policy" ADD CONSTRAINT "margin_policy_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "margin_policy" ADD CONSTRAINT "margin_policy_category_id_category_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."category"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote" ADD CONSTRAINT "quote_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote" ADD CONSTRAINT "quote_branch_id_branch_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote" ADD CONSTRAINT "quote_seller_user_id_app_user_id_fk" FOREIGN KEY ("seller_user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_item" ADD CONSTRAINT "quote_item_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_item" ADD CONSTRAINT "quote_item_quote_id_quote_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quote"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_item" ADD CONSTRAINT "quote_item_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale" ADD CONSTRAINT "sale_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale" ADD CONSTRAINT "sale_branch_id_branch_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale" ADD CONSTRAINT "sale_seller_user_id_app_user_id_fk" FOREIGN KEY ("seller_user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale" ADD CONSTRAINT "sale_session_user_id_app_user_id_fk" FOREIGN KEY ("session_user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale" ADD CONSTRAINT "sale_workstation_id_workstation_id_fk" FOREIGN KEY ("workstation_id") REFERENCES "public"."workstation"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale" ADD CONSTRAINT "sale_quote_id_quote_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quote"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale" ADD CONSTRAINT "sale_authorized_by_user_id_app_user_id_fk" FOREIGN KEY ("authorized_by_user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale" ADD CONSTRAINT "sale_voided_by_user_id_app_user_id_fk" FOREIGN KEY ("voided_by_user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_item" ADD CONSTRAINT "sale_item_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_item" ADD CONSTRAINT "sale_item_sale_id_sale_id_fk" FOREIGN KEY ("sale_id") REFERENCES "public"."sale"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_item" ADD CONSTRAINT "sale_item_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_item" ADD CONSTRAINT "sale_item_location_id_location_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_payment" ADD CONSTRAINT "sale_payment_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_payment" ADD CONSTRAINT "sale_payment_sale_id_sale_id_fk" FOREIGN KEY ("sale_id") REFERENCES "public"."sale"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_payment" ADD CONSTRAINT "sale_payment_branch_id_branch_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_return" ADD CONSTRAINT "sale_return_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_return" ADD CONSTRAINT "sale_return_sale_id_sale_id_fk" FOREIGN KEY ("sale_id") REFERENCES "public"."sale"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_return" ADD CONSTRAINT "sale_return_branch_id_branch_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_return" ADD CONSTRAINT "sale_return_location_id_location_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_return" ADD CONSTRAINT "sale_return_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_return_item" ADD CONSTRAINT "sale_return_item_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_return_item" ADD CONSTRAINT "sale_return_item_sale_return_id_sale_return_id_fk" FOREIGN KEY ("sale_return_id") REFERENCES "public"."sale_return"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_return_item" ADD CONSTRAINT "sale_return_item_sale_item_id_sale_item_id_fk" FOREIGN KEY ("sale_item_id") REFERENCES "public"."sale_item"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_return_item" ADD CONSTRAINT "sale_return_item_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "margin_policy_global_uq" ON "margin_policy" USING btree ("organization_id") WHERE "margin_policy"."level" = 'GLOBAL';--> statement-breakpoint
CREATE UNIQUE INDEX "margin_policy_product_uq" ON "margin_policy" USING btree ("organization_id","product_id") WHERE "margin_policy"."level" = 'PRODUCT';--> statement-breakpoint
CREATE UNIQUE INDEX "margin_policy_category_uq" ON "margin_policy" USING btree ("organization_id","category_id") WHERE "margin_policy"."level" = 'CATEGORY';--> statement-breakpoint
CREATE UNIQUE INDEX "quote_number_uq" ON "quote" USING btree ("number");--> statement-breakpoint
CREATE INDEX "quote_org_branch_number_idx" ON "quote" USING btree ("organization_id","branch_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "quote_item_line_uq" ON "quote_item" USING btree ("quote_id","line_no");--> statement-breakpoint
CREATE UNIQUE INDEX "sale_number_uq" ON "sale" USING btree ("number");--> statement-breakpoint
CREATE INDEX "sale_org_branch_created_idx" ON "sale" USING btree ("organization_id","branch_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "sale_item_line_uq" ON "sale_item" USING btree ("sale_id","line_no");--> statement-breakpoint
CREATE UNIQUE INDEX "sale_item_product_uq" ON "sale_item" USING btree ("sale_id","product_id");--> statement-breakpoint
CREATE INDEX "sale_payment_sale_idx" ON "sale_payment" USING btree ("sale_id");--> statement-breakpoint
CREATE INDEX "sale_payment_branch_created_idx" ON "sale_payment" USING btree ("organization_id","branch_id","created_at");--> statement-breakpoint
CREATE INDEX "sale_return_sale_idx" ON "sale_return" USING btree ("sale_id");--> statement-breakpoint
CREATE INDEX "sale_return_item_sale_item_idx" ON "sale_return_item" USING btree ("sale_item_id");
--> statement-breakpoint

-- Desde aquí, escrito a mano (no lo genera drizzle-kit).

-- La cotización apunta a la venta que la convirtió y la venta a su cotización: la segunda FK va aparte.
ALTER TABLE "quote" ADD CONSTRAINT "quote_sale_id_sale_id_fk" FOREIGN KEY ("sale_id") REFERENCES "public"."sale"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE TRIGGER margin_policy_set_updated_at BEFORE UPDATE ON margin_policy
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint

-- Una venta, una devolución o una cotización nunca se borran (CLAUDE.md §3): se quita el privilegio
-- a la app y un trigger es la segunda barrera, también para el dueño.
REVOKE DELETE, TRUNCATE ON sale, sale_item, sale_payment, sale_return, sale_return_item, quote, quote_item FROM app_rw;
--> statement-breakpoint
CREATE TRIGGER sale_no_delete BEFORE DELETE ON sale
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER quote_no_delete BEFORE DELETE ON quote
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint

-- Líneas, pagos, devoluciones y líneas de cotización son de solo inserción: congelan lo que pasó.
CREATE TRIGGER sale_item_immutable BEFORE UPDATE OR DELETE ON sale_item
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER sale_return_immutable BEFORE UPDATE OR DELETE ON sale_return
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER sale_return_item_immutable BEFORE UPDATE OR DELETE ON sale_return_item
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER quote_item_immutable BEFORE UPDATE OR DELETE ON quote_item
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER sale_payment_immutable BEFORE UPDATE OR DELETE ON sale_payment
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint

-- Una venta solo cambia para anularse, una sola vez (FLUJOS F8), o para registrar su número de
-- factura física (venta.factura_fisica.editar). Segunda barrera de la regla del servicio.
CREATE FUNCTION sale_update_guard() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  editable CONSTANT text[] := ARRAY['status', 'void_reason', 'voided_by_user_id', 'voided_at', 'physical_invoice_number'];
BEGIN
  IF OLD.status = 'VOIDED' THEN
    RAISE EXCEPTION 'La venta % ya está anulada', OLD.number USING ERRCODE = 'check_violation';
  END IF;
  IF (to_jsonb(NEW) - editable) IS DISTINCT FROM (to_jsonb(OLD) - editable) THEN
    RAISE EXCEPTION 'Una venta solo se anula o recibe su factura física' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER sale_update_guard BEFORE UPDATE ON sale
  FOR EACH ROW EXECUTE FUNCTION sale_update_guard();
--> statement-breakpoint

-- Una cotización solo pasa de abierta a convertida, una vez.
CREATE FUNCTION quote_update_guard() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.status <> 'OPEN' OR NEW.status <> 'CONVERTED'
    OR (to_jsonb(NEW) - ARRAY['status', 'sale_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'sale_id']) THEN
    RAISE EXCEPTION 'Una cotización solo se convierte en venta una vez' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER quote_update_guard BEFORE UPDATE ON quote
  FOR EACH ROW EXECUTE FUNCTION quote_update_guard();
