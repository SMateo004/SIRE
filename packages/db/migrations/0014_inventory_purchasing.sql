-- 0014 · Inventario y compras: ubicaciones, kardex, saldo, costo promedio, historial de costo y compras.
-- Generada con drizzle-kit desde src/schema/inventory.ts y src/schema/purchasing.ts. A mano: la clave
-- única de branch movida al principio (las referencias compuestas la necesitan) y, al final, el
-- trigger del saldo, la inmutabilidad del kardex y los privilegios.

ALTER TABLE "branch" ADD CONSTRAINT "branch_org_id_uq" UNIQUE("organization_id","id");--> statement-breakpoint
CREATE TYPE "public"."location_kind" AS ENUM('ZONE', 'IN_TRANSIT');--> statement-breakpoint
CREATE TYPE "public"."stock_movement_type" AS ENUM('PURCHASE_ENTRY', 'SALE_EXIT', 'ADJUSTMENT', 'RETURN', 'CANCELLATION');--> statement-breakpoint
CREATE TYPE "public"."extra_cost_allocation" AS ENUM('BY_VALUE', 'BY_UNIT');--> statement-breakpoint
CREATE TYPE "public"."extra_cost_kind" AS ENUM('FREIGHT', 'CUSTOMS', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."purchase_status" AS ENUM('DRAFT', 'CONFIRMED', 'VOIDED');--> statement-breakpoint
CREATE TABLE "cost_history" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"movement_id" uuid NOT NULL,
	"previous_average" numeric(18, 6),
	"new_average" numeric(18, 6) NOT NULL,
	"quantity_in" numeric(14, 3) NOT NULL,
	"unit_cost_in" numeric(18, 6) NOT NULL,
	"stock_before" numeric(14, 3) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "location" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"code" text NOT NULL,
	"kind" "location_kind" DEFAULT 'ZONE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "location_org_id_uq" UNIQUE("organization_id","id"),
	CONSTRAINT "location_org_branch_id_uq" UNIQUE("organization_id","branch_id","id"),
	CONSTRAINT "location_branch_code_uq" UNIQUE("branch_id","code"),
	CONSTRAINT "location_code_not_blank" CHECK (btrim("location"."code") <> '')
);
--> statement-breakpoint
CREATE TABLE "product_branch" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_branch_product_branch_uq" UNIQUE("product_id","branch_id")
);
--> statement-breakpoint
CREATE TABLE "product_cost" (
	"organization_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"average_cost" numeric(18, 6),
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_cost_pk" PRIMARY KEY("product_id","branch_id"),
	CONSTRAINT "product_cost_not_negative" CHECK ("product_cost"."average_cost" >= 0)
);
--> statement-breakpoint
CREATE TABLE "stock_balance" (
	"organization_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_balance_pk" PRIMARY KEY("product_id","branch_id","location_id"),
	CONSTRAINT "stock_balance_not_negative" CHECK ("stock_balance"."quantity" >= 0)
);
--> statement-breakpoint
CREATE TABLE "stock_movement" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"type" "stock_movement_type" NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"unit_cost" numeric(18, 6) NOT NULL,
	"reason" text NOT NULL,
	"reference_type" text,
	"reference_id" uuid,
	"reverses_movement_id" uuid,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_movement_org_id_uq" UNIQUE("organization_id","id"),
	CONSTRAINT "stock_movement_reverses_uq" UNIQUE("reverses_movement_id"),
	CONSTRAINT "stock_movement_org_id_product_branch_uq" UNIQUE("organization_id","id","product_id","branch_id"),
	CONSTRAINT "stock_movement_reason_not_blank" CHECK (btrim("stock_movement"."reason") <> ''),
	CONSTRAINT "stock_movement_unit_cost_not_negative" CHECK ("stock_movement"."unit_cost" >= 0),
	CONSTRAINT "stock_movement_sign_by_type" CHECK (case "stock_movement"."type"
        when 'PURCHASE_ENTRY' then "stock_movement"."quantity" > 0
        when 'RETURN' then "stock_movement"."quantity" > 0
        when 'SALE_EXIT' then "stock_movement"."quantity" < 0
        else "stock_movement"."quantity" <> 0 end),
	CONSTRAINT "stock_movement_reverses_only_cancellation" CHECK (("stock_movement"."type" = 'CANCELLATION') = ("stock_movement"."reverses_movement_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "purchase" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"status" "purchase_status" DEFAULT 'CONFIRMED' NOT NULL,
	"supplier_name" text,
	"supplier_document" text,
	"notes" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_org_id_uq" UNIQUE("organization_id","id"),
	CONSTRAINT "purchase_org_id_branch_uq" UNIQUE("organization_id","id","branch_id")
);
--> statement-breakpoint
CREATE TABLE "purchase_extra_cost" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"purchase_id" uuid NOT NULL,
	"kind" "extra_cost_kind" NOT NULL,
	"description" text,
	"amount" numeric(14, 2) NOT NULL,
	"allocation" "extra_cost_allocation" NOT NULL,
	CONSTRAINT "purchase_extra_cost_amount_positive" CHECK ("purchase_extra_cost"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "purchase_item" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"purchase_id" uuid NOT NULL,
	"line_number" smallint NOT NULL,
	"product_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"unit_cost" numeric(18, 6) NOT NULL,
	"allocated_extra" numeric(14, 2) NOT NULL,
	"real_unit_cost" numeric(18, 6) NOT NULL,
	"movement_id" uuid NOT NULL,
	CONSTRAINT "purchase_item_line_uq" UNIQUE("purchase_id","line_number"),
	CONSTRAINT "purchase_item_movement_uq" UNIQUE("movement_id"),
	CONSTRAINT "purchase_item_quantity_positive" CHECK ("purchase_item"."quantity" > 0),
	CONSTRAINT "purchase_item_unit_cost_not_negative" CHECK ("purchase_item"."unit_cost" >= 0),
	CONSTRAINT "purchase_item_allocated_not_negative" CHECK ("purchase_item"."allocated_extra" >= 0)
);
--> statement-breakpoint
ALTER TABLE "cost_history" ADD CONSTRAINT "cost_history_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_history" ADD CONSTRAINT "cost_history_movement_fk" FOREIGN KEY ("organization_id","movement_id","product_id","branch_id") REFERENCES "public"."stock_movement"("organization_id","id","product_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_history" ADD CONSTRAINT "cost_history_branch_fk" FOREIGN KEY ("organization_id","branch_id") REFERENCES "public"."branch"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_history" ADD CONSTRAINT "cost_history_product_fk" FOREIGN KEY ("organization_id","product_id") REFERENCES "public"."product"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "location" ADD CONSTRAINT "location_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "location" ADD CONSTRAINT "location_branch_fk" FOREIGN KEY ("organization_id","branch_id") REFERENCES "public"."branch"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_branch" ADD CONSTRAINT "product_branch_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_branch" ADD CONSTRAINT "product_branch_product_fk" FOREIGN KEY ("organization_id","product_id") REFERENCES "public"."product"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_branch" ADD CONSTRAINT "product_branch_location_fk" FOREIGN KEY ("organization_id","branch_id","location_id") REFERENCES "public"."location"("organization_id","branch_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_cost" ADD CONSTRAINT "product_cost_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_cost" ADD CONSTRAINT "product_cost_product_fk" FOREIGN KEY ("organization_id","product_id") REFERENCES "public"."product"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_cost" ADD CONSTRAINT "product_cost_branch_fk" FOREIGN KEY ("organization_id","branch_id") REFERENCES "public"."branch"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_balance" ADD CONSTRAINT "stock_balance_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_balance" ADD CONSTRAINT "stock_balance_product_fk" FOREIGN KEY ("organization_id","product_id") REFERENCES "public"."product"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_balance" ADD CONSTRAINT "stock_balance_location_fk" FOREIGN KEY ("organization_id","branch_id","location_id") REFERENCES "public"."location"("organization_id","branch_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_product_fk" FOREIGN KEY ("organization_id","product_id") REFERENCES "public"."product"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_location_fk" FOREIGN KEY ("organization_id","branch_id","location_id") REFERENCES "public"."location"("organization_id","branch_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_reverses_fk" FOREIGN KEY ("organization_id","reverses_movement_id") REFERENCES "public"."stock_movement"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_branch_fk" FOREIGN KEY ("organization_id","branch_id") REFERENCES "public"."branch"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_extra_cost" ADD CONSTRAINT "purchase_extra_cost_purchase_fk" FOREIGN KEY ("organization_id","purchase_id") REFERENCES "public"."purchase"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_item" ADD CONSTRAINT "purchase_item_purchase_fk" FOREIGN KEY ("organization_id","purchase_id","branch_id") REFERENCES "public"."purchase"("organization_id","id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_item" ADD CONSTRAINT "purchase_item_product_fk" FOREIGN KEY ("organization_id","product_id") REFERENCES "public"."product"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_item" ADD CONSTRAINT "purchase_item_location_fk" FOREIGN KEY ("organization_id","branch_id","location_id") REFERENCES "public"."location"("organization_id","branch_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_item" ADD CONSTRAINT "purchase_item_movement_fk" FOREIGN KEY ("organization_id","movement_id","product_id","branch_id") REFERENCES "public"."stock_movement"("organization_id","id","product_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cost_history_product_branch_idx" ON "cost_history" USING btree ("product_id","branch_id","created_at");--> statement-breakpoint
CREATE INDEX "stock_movement_product_branch_idx" ON "stock_movement" USING btree ("product_id","branch_id","created_at");--> statement-breakpoint
--> statement-breakpoint

-- Stock = suma de movimientos (CLAUDE.md §3). El saldo lo escribe solo este trigger, como app_owner:
-- la aplicación (app_rw) puede leerlo pero no insertarlo ni cambiarlo. Una salida que dejaría el
-- saldo negativo falla por stock_balance_not_negative, también con dos transacciones a la vez: la
-- segunda espera el cerrojo de la fila y, al seguir, ve el saldo ya descontado.
CREATE FUNCTION stock_movement_apply() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  -- Primero UPDATE y, si no hay fila, INSERT: con INSERT … ON CONFLICT, PostgreSQL evalúa el CHECK
  -- sobre la fila propuesta (la cantidad del movimiento, negativa en una salida) antes del conflicto.
  LOOP
    UPDATE stock_balance
       SET quantity = quantity + NEW.quantity, updated_at = now()
     WHERE product_id = NEW.product_id AND branch_id = NEW.branch_id AND location_id = NEW.location_id;
    IF FOUND THEN
      RETURN NEW;
    END IF;
    BEGIN
      INSERT INTO stock_balance (organization_id, product_id, branch_id, location_id, quantity, updated_at)
      VALUES (NEW.organization_id, NEW.product_id, NEW.branch_id, NEW.location_id, NEW.quantity, now());
      RETURN NEW;
    EXCEPTION WHEN unique_violation THEN
      -- Otra transacción creó la fila al mismo tiempo: se vuelve a intentar el UPDATE.
    END;
  END LOOP;
END
$$;
--> statement-breakpoint
CREATE TRIGGER stock_movement_apply
  AFTER INSERT ON stock_movement
  FOR EACH ROW EXECUTE FUNCTION stock_movement_apply();
--> statement-breakpoint
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON stock_balance FROM app_rw;
--> statement-breakpoint

-- Kardex, historial de costo e ítems de compra: solo inserción (ADR-007), también para el dueño.
REVOKE UPDATE, DELETE, TRUNCATE ON stock_movement, cost_history, purchase_item, purchase_extra_cost FROM app_rw;
--> statement-breakpoint
CREATE TRIGGER stock_movement_no_update_delete
  BEFORE UPDATE OR DELETE ON stock_movement
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER stock_movement_no_truncate
  BEFORE TRUNCATE ON stock_movement
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER cost_history_no_update_delete
  BEFORE UPDATE OR DELETE ON cost_history
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER purchase_item_no_update_delete
  BEFORE UPDATE OR DELETE ON purchase_item
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER purchase_extra_cost_no_update_delete
  BEFORE UPDATE OR DELETE ON purchase_extra_cost
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint

-- Compras, ubicaciones y costo vigente no se borran. La compra podrá cambiar de estado (anulación).
REVOKE DELETE, TRUNCATE ON purchase, location, product_branch, product_cost FROM app_rw;
--> statement-breakpoint
CREATE TRIGGER product_branch_set_updated_at BEFORE UPDATE ON product_branch
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER product_cost_set_updated_at BEFORE UPDATE ON product_cost
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
