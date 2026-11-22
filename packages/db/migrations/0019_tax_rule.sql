-- 0019 · IVA e IT versionados con vigencia (ADR-015, CLAUDE.md §6). Parte generada por drizzle-kit;
-- al final, lo escrito a mano.
CREATE TABLE "tax_rule" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"rate" numeric(7, 4) NOT NULL,
	"base" text DEFAULT 'SALE' NOT NULL,
	"valid_from" timestamp with time zone NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"reason" text NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cancelled_by_user_id" uuid,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	CONSTRAINT "tax_rule_name_ck" CHECK ("tax_rule"."name" IN ('IVA', 'IT')),
	CONSTRAINT "tax_rule_base_ck" CHECK ("tax_rule"."base" = 'SALE'),
	CONSTRAINT "tax_rule_rate_ck" CHECK ("tax_rule"."rate" >= 0 AND "tax_rule"."rate" < 1),
	CONSTRAINT "tax_rule_reason_ck" CHECK (length(btrim("tax_rule"."reason")) > 0),
	CONSTRAINT "tax_rule_cancel_ck" CHECK (("tax_rule"."active") = ("tax_rule"."cancelled_at" IS NULL)
        AND ("tax_rule"."cancelled_at" IS NULL) = ("tax_rule"."cancelled_by_user_id" IS NULL)
        AND ("tax_rule"."cancelled_at" IS NULL) = ("tax_rule"."cancel_reason" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "tax_rule" ADD CONSTRAINT "tax_rule_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_rule" ADD CONSTRAINT "tax_rule_created_by_user_id_app_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_rule" ADD CONSTRAINT "tax_rule_cancelled_by_user_id_app_user_id_fk" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tax_rule_active_uq" ON "tax_rule" USING btree ("organization_id","name","valid_from") WHERE "tax_rule"."active";--> statement-breakpoint
CREATE INDEX "tax_rule_lookup_idx" ON "tax_rule" USING btree ("organization_id","name","valid_from");--> statement-breakpoint

-- Desde aquí, escrito a mano (no lo genera drizzle-kit).

-- Una vigencia nunca se borra ni se edita. Lo único permitido es anular una que todavía no empezó:
-- active pasa de true a false con quién, cuándo y por qué, y nada más cambia. REVOKE es la primera
-- barrera; el trigger, la segunda (también frente al dueño de la tabla).
REVOKE DELETE, TRUNCATE ON tax_rule FROM app_rw;
--> statement-breakpoint
CREATE FUNCTION tax_rule_guard() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'tax_rule es versionada: % no está permitido', TG_OP
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT (OLD.active AND NOT NEW.active AND OLD.valid_from > now()
          AND NEW.id = OLD.id AND NEW.organization_id = OLD.organization_id
          AND NEW.name = OLD.name AND NEW.rate = OLD.rate AND NEW.base = OLD.base
          AND NEW.valid_from = OLD.valid_from AND NEW.reason = OLD.reason
          AND NEW.created_by_user_id IS NOT DISTINCT FROM OLD.created_by_user_id
          AND NEW.created_at = OLD.created_at) THEN
    RAISE EXCEPTION 'tax_rule: solo se anula una vigencia que todavía no empezó'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER tax_rule_guard BEFORE UPDATE OR DELETE ON tax_rule
  FOR EACH ROW EXECUTE FUNCTION tax_rule_guard();
--> statement-breakpoint
CREATE TRIGGER tax_rule_no_truncate BEFORE TRUNCATE ON tax_rule
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint

-- Las tasas que estaban en organization_setting (clave sales.taxes) pasan a ser la primera vigencia,
-- desde la creación de la organización: así las ventas anteriores siguen explicadas por la tabla.
-- Un valor mal formado no se adivina: esa organización queda sin filas y usa el valor por defecto.
INSERT INTO tax_rule (organization_id, name, rate, valid_from, reason)
SELECT s.organization_id, t.name, round((s.value ->> t.field)::numeric, 4), o.created_at,
       'Migración 0019: tasas vigentes al versionar'
FROM organization_setting s
JOIN organization o ON o.id = s.organization_id
CROSS JOIN (VALUES ('IVA', 'iva'), ('IT', 'it')) AS t(name, field)
WHERE s.key = 'sales.taxes'
  AND s.value ->> 'iva' ~ '^0(\.[0-9]{1,4})?$'
  AND s.value ->> 'it' ~ '^0(\.[0-9]{1,4})?$';
--> statement-breakpoint
DELETE FROM organization_setting WHERE key = 'sales.taxes';
