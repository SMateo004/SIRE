CREATE TYPE "public"."transfer_difference_action" AS ENUM('REPLENISH', 'WRITE_OFF', 'CLAIM');--> statement-breakpoint
CREATE TABLE "transfer_difference" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"transfer_id" uuid NOT NULL,
	"transfer_item_id" uuid NOT NULL,
	"action" "transfer_difference_action" NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"reason" text NOT NULL,
	"unit_cost" numeric(18, 6),
	"loss_value" numeric(18, 6),
	"transit_movement_id" uuid,
	"origin_movement_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transfer_difference_quantity_positive" CHECK ("transfer_difference"."quantity" > 0),
	CONSTRAINT "transfer_difference_reason" CHECK (btrim("transfer_difference"."reason") <> ''),
	CONSTRAINT "transfer_difference_action_columns" CHECK (case "transfer_difference"."action"::text
        when 'REPLENISH' then "transfer_difference"."transit_movement_id" is not null and "transfer_difference"."origin_movement_id" is not null
          and "transfer_difference"."unit_cost" is not null and "transfer_difference"."loss_value" is null
        when 'WRITE_OFF' then "transfer_difference"."transit_movement_id" is not null and "transfer_difference"."origin_movement_id" is null
          and "transfer_difference"."unit_cost" is not null and "transfer_difference"."loss_value" is not null
        when 'CLAIM' then "transfer_difference"."transit_movement_id" is null and "transfer_difference"."origin_movement_id" is null
          and "transfer_difference"."unit_cost" is null and "transfer_difference"."loss_value" is null
        else false end)
);
--> statement-breakpoint
ALTER TABLE "transfer_difference" ADD CONSTRAINT "transfer_difference_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_difference" ADD CONSTRAINT "transfer_difference_transfer_fk" FOREIGN KEY ("organization_id","transfer_id") REFERENCES "public"."transfer"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_difference" ADD CONSTRAINT "transfer_difference_item_fk" FOREIGN KEY ("transfer_item_id") REFERENCES "public"."transfer_item"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_difference" ADD CONSTRAINT "transfer_difference_transit_fk" FOREIGN KEY ("organization_id","transit_movement_id") REFERENCES "public"."stock_movement"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_difference" ADD CONSTRAINT "transfer_difference_origin_fk" FOREIGN KEY ("organization_id","origin_movement_id") REFERENCES "public"."stock_movement"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "transfer_difference_item_idx" ON "transfer_difference" USING btree ("transfer_item_id");-- Desde aquí, escrito a mano (no lo genera drizzle-kit).

-- Una resolución no se edita ni se borra (ADR-007): un error se corrige con otra resolución, no con un
-- UPDATE. REVOKE y trigger, como el kardex.
REVOKE UPDATE, DELETE, TRUNCATE ON transfer_difference FROM app_rw;
--> statement-breakpoint
CREATE TRIGGER transfer_difference_no_update_delete
  BEFORE UPDATE OR DELETE ON transfer_difference
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER transfer_difference_no_truncate
  BEFORE TRUNCATE ON transfer_difference
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint

-- Segunda barrera: lo resuelto (reposiciones y bajas) nunca supera la diferencia de la línea, aunque dos
-- resoluciones lleguen a la vez. Bloquea la línea y suma.
CREATE FUNCTION transfer_difference_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  line_transfer uuid;
  diff numeric;
  resolved numeric;
BEGIN
  SELECT transfer_id, quantity_sent - quantity_received INTO line_transfer, diff
    FROM transfer_item WHERE id = NEW.transfer_item_id FOR UPDATE;
  IF line_transfer IS DISTINCT FROM NEW.transfer_id THEN
    RAISE EXCEPTION 'la línea no pertenece a la transferencia' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'transfer_difference_same_transfer';
  END IF;
  IF diff IS NULL OR diff <= 0 THEN
    RAISE EXCEPTION 'la línea no tiene diferencia' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'transfer_difference_within_pending';
  END IF;
  SELECT coalesce(sum(quantity), 0) INTO resolved FROM transfer_difference
    WHERE transfer_item_id = NEW.transfer_item_id AND action <> 'CLAIM';
  IF NEW.quantity > diff - resolved THEN
    RAISE EXCEPTION 'la cantidad supera lo que sigue pendiente' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'transfer_difference_within_pending';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER transfer_difference_guard BEFORE INSERT ON transfer_difference
  FOR EACH ROW EXECUTE FUNCTION transfer_difference_guard();
--> statement-breakpoint

-- Permiso nuevo (packages/shared/src/permissions.ts). ADMIN tiene filas explícitas con todo el catálogo
-- (ADR-006 §3); ningún rol provisional lo recibe.
INSERT INTO permission (key, module, scope, description) VALUES
  ('transferencia.resolver', 'transferencias', 'BRANCH', 'Resolver la diferencia de una transferencia (reponer, dar de baja o reclamar)');
--> statement-breakpoint
INSERT INTO role_permission (role_id, permission_key)
SELECT r.id, 'transferencia.resolver' FROM role r WHERE r.system_key = 'ADMIN'
ON CONFLICT DO NOTHING;
