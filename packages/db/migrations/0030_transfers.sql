CREATE TYPE "public"."transfer_status" AS ENUM('REQUESTED', 'SENT', 'RECEIVED', 'PARTIALLY_RECEIVED', 'CANCELLED');--> statement-breakpoint
ALTER TYPE "public"."stock_movement_type" ADD VALUE 'TRANSFER_OUT';--> statement-breakpoint
ALTER TYPE "public"."stock_movement_type" ADD VALUE 'TRANSIT_IN';--> statement-breakpoint
ALTER TYPE "public"."stock_movement_type" ADD VALUE 'TRANSIT_OUT';--> statement-breakpoint
ALTER TYPE "public"."stock_movement_type" ADD VALUE 'TRANSFER_IN';--> statement-breakpoint
CREATE TABLE "transfer" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"number" integer GENERATED ALWAYS AS IDENTITY (sequence name "transfer_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"origin_branch_id" uuid NOT NULL,
	"destination_branch_id" uuid NOT NULL,
	"status" "transfer_status" DEFAULT 'REQUESTED' NOT NULL,
	"note" text,
	"requested_by" uuid NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_by" uuid,
	"sent_at" timestamp with time zone,
	"received_by" uuid,
	"received_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	CONSTRAINT "transfer_org_id_uq" UNIQUE("organization_id","id"),
	CONSTRAINT "transfer_number_uq" UNIQUE("organization_id","number"),
	CONSTRAINT "transfer_branches_differ" CHECK ("transfer"."origin_branch_id" <> "transfer"."destination_branch_id"),
	CONSTRAINT "transfer_status_columns" CHECK (case "transfer"."status"::text
        when 'REQUESTED' then "transfer"."sent_at" is null and "transfer"."received_at" is null and "transfer"."cancelled_at" is null
        when 'SENT' then "transfer"."sent_at" is not null and "transfer"."sent_by" is not null
          and "transfer"."received_at" is null and "transfer"."cancelled_at" is null
        when 'RECEIVED' then "transfer"."sent_at" is not null and "transfer"."received_at" is not null
          and "transfer"."received_by" is not null and "transfer"."cancelled_at" is null
        when 'PARTIALLY_RECEIVED' then "transfer"."sent_at" is not null and "transfer"."received_at" is not null
          and "transfer"."received_by" is not null and "transfer"."cancelled_at" is null
        when 'CANCELLED' then "transfer"."cancelled_at" is not null and "transfer"."cancelled_by" is not null
          and "transfer"."sent_at" is null and "transfer"."cancel_reason" is not null and btrim("transfer"."cancel_reason") <> ''
        else false end)
);
--> statement-breakpoint
CREATE TABLE "transfer_item" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"transfer_id" uuid NOT NULL,
	"line_number" smallint NOT NULL,
	"product_id" uuid NOT NULL,
	"quantity_requested" numeric(14, 3) NOT NULL,
	"quantity_sent" numeric(14, 3),
	"quantity_received" numeric(14, 3),
	"unit_cost" numeric(18, 6),
	"destination_location_id" uuid,
	"destination_branch_id" uuid NOT NULL,
	"difference_reason" text,
	"send_out_movement_id" uuid,
	"send_transit_movement_id" uuid,
	"receive_transit_movement_id" uuid,
	"receive_in_movement_id" uuid,
	CONSTRAINT "transfer_item_line_uq" UNIQUE("transfer_id","line_number"),
	CONSTRAINT "transfer_item_product_uq" UNIQUE("transfer_id","product_id"),
	CONSTRAINT "transfer_item_requested_positive" CHECK ("transfer_item"."quantity_requested" > 0),
	CONSTRAINT "transfer_item_sent_range" CHECK ("transfer_item"."quantity_sent" is null or ("transfer_item"."quantity_sent" > 0 and "transfer_item"."quantity_sent" <= "transfer_item"."quantity_requested")),
	CONSTRAINT "transfer_item_received_range" CHECK ("transfer_item"."quantity_received" is null
        or ("transfer_item"."quantity_sent" is not null and "transfer_item"."quantity_received" >= 0 and "transfer_item"."quantity_received" <= "transfer_item"."quantity_sent")),
	CONSTRAINT "transfer_item_difference_reason" CHECK ("transfer_item"."quantity_received" is null or "transfer_item"."quantity_received" = "transfer_item"."quantity_sent"
        or ("transfer_item"."difference_reason" is not null and btrim("transfer_item"."difference_reason") <> '')),
	CONSTRAINT "transfer_item_cost_not_negative" CHECK ("transfer_item"."unit_cost" is null or "transfer_item"."unit_cost" >= 0)
);
--> statement-breakpoint
ALTER TABLE "stock_movement" DROP CONSTRAINT "stock_movement_sign_by_type";--> statement-breakpoint
ALTER TABLE "transfer" ADD CONSTRAINT "transfer_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer" ADD CONSTRAINT "transfer_requested_by_app_user_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer" ADD CONSTRAINT "transfer_sent_by_app_user_id_fk" FOREIGN KEY ("sent_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer" ADD CONSTRAINT "transfer_received_by_app_user_id_fk" FOREIGN KEY ("received_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer" ADD CONSTRAINT "transfer_cancelled_by_app_user_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer" ADD CONSTRAINT "transfer_origin_fk" FOREIGN KEY ("organization_id","origin_branch_id") REFERENCES "public"."branch"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer" ADD CONSTRAINT "transfer_destination_fk" FOREIGN KEY ("organization_id","destination_branch_id") REFERENCES "public"."branch"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_item" ADD CONSTRAINT "transfer_item_transfer_fk" FOREIGN KEY ("organization_id","transfer_id") REFERENCES "public"."transfer"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_item" ADD CONSTRAINT "transfer_item_product_fk" FOREIGN KEY ("organization_id","product_id") REFERENCES "public"."product"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_item" ADD CONSTRAINT "transfer_item_location_fk" FOREIGN KEY ("organization_id","destination_branch_id","destination_location_id") REFERENCES "public"."location"("organization_id","branch_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_item" ADD CONSTRAINT "transfer_item_send_out_fk" FOREIGN KEY ("organization_id","send_out_movement_id") REFERENCES "public"."stock_movement"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_item" ADD CONSTRAINT "transfer_item_send_transit_fk" FOREIGN KEY ("organization_id","send_transit_movement_id") REFERENCES "public"."stock_movement"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_item" ADD CONSTRAINT "transfer_item_receive_transit_fk" FOREIGN KEY ("organization_id","receive_transit_movement_id") REFERENCES "public"."stock_movement"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_item" ADD CONSTRAINT "transfer_item_receive_in_fk" FOREIGN KEY ("organization_id","receive_in_movement_id") REFERENCES "public"."stock_movement"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "transfer_origin_status_idx" ON "transfer" USING btree ("organization_id","origin_branch_id","status");--> statement-breakpoint
CREATE INDEX "transfer_destination_status_idx" ON "transfer" USING btree ("organization_id","destination_branch_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "location_one_in_transit_uq" ON "location" USING btree ("branch_id") WHERE "location"."kind" = 'IN_TRANSIT';--> statement-breakpoint
ALTER TABLE "location" ADD CONSTRAINT "location_transit_code" CHECK (("location"."kind"::text = 'IN_TRANSIT') = ("location"."code" = 'en tránsito'));--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_sign_by_type" CHECK (case "stock_movement"."type"::text
        when 'PURCHASE_ENTRY' then "stock_movement"."quantity" > 0
        when 'RETURN' then "stock_movement"."quantity" > 0
        when 'INITIAL_STOCK' then "stock_movement"."quantity" > 0
        when 'SALE_EXIT' then "stock_movement"."quantity" < 0
        when 'TRANSFER_OUT' then "stock_movement"."quantity" < 0
        when 'TRANSIT_OUT' then "stock_movement"."quantity" < 0
        when 'TRANSIT_IN' then "stock_movement"."quantity" > 0
        when 'TRANSFER_IN' then "stock_movement"."quantity" > 0
        else "stock_movement"."quantity" <> 0 end);
-- Desde aquí, escrito a mano (no lo genera drizzle-kit).

-- Una transferencia nunca se borra: se cancela (antes del envío) o queda con su diferencia. REVOKE y
-- trigger, como el resto de los documentos con kardex detrás.
REVOKE DELETE, TRUNCATE ON transfer, transfer_item FROM app_rw;
--> statement-breakpoint
CREATE TRIGGER transfer_no_delete BEFORE DELETE ON transfer
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER transfer_item_no_delete BEFORE DELETE ON transfer_item
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER transfer_no_truncate BEFORE TRUNCATE ON transfer
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER transfer_item_no_truncate BEFORE TRUNCATE ON transfer_item
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint

-- Permiso nuevo del catálogo (packages/shared/src/permissions.ts). solicitar | enviar | recibir |
-- cancelar ya existen desde la 0003. ADMIN tiene filas explícitas con todo el catálogo (ADR-006 §3);
-- los roles provisionales no reciben ninguno (0012, E-28): hasta que el admin se los asigne, las
-- transferencias las opera ADMIN.
INSERT INTO permission (key, module, scope, description) VALUES
  ('transferencia.ver', 'transferencias', 'BRANCH', 'Ver las transferencias de la sucursal (como origen o destino)');
--> statement-breakpoint
INSERT INTO role_permission (role_id, permission_key)
SELECT r.id, 'transferencia.ver' FROM role r WHERE r.system_key = 'ADMIN'
ON CONFLICT DO NOTHING;
