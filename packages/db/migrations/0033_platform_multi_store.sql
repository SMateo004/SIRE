CREATE TYPE "public"."platform_admin_status" AS ENUM('PENDING_PASSWORD_CHANGE', 'ACTIVE', 'DISABLED');--> statement-breakpoint
CREATE TYPE "public"."organization_status" AS ENUM('ACTIVE', 'SUSPENDED');--> statement-breakpoint
CREATE TABLE "platform_admin" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"username" text NOT NULL,
	"full_name" text NOT NULL,
	"password_hash" text NOT NULL,
	"status" "platform_admin_status" DEFAULT 'PENDING_PASSWORD_CHANGE' NOT NULL,
	"password_expires_at" timestamp with time zone,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "platform_admin_mfa" (
	"platform_admin_id" uuid PRIMARY KEY NOT NULL,
	"totp_secret_encrypted" "bytea" NOT NULL,
	"enroll_session_id" uuid,
	"confirmed_at" timestamp with time zone,
	"last_used_step" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "platform_audit_event" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"platform_admin_id" uuid,
	"organization_id" uuid,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"details" jsonb,
	"reason" text,
	"request_id" text,
	"ip" "inet",
	"user_agent" text
);
--> statement-breakpoint
CREATE TABLE "platform_recovery_code" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"platform_admin_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"key_id" text NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "platform_refresh_token" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"session_id" uuid NOT NULL,
	"token_hash" "bytea" NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "platform_session" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"platform_admin_id" uuid NOT NULL,
	"ip" "inet",
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"absolute_expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_reason" text,
	"mfa_verified_at" timestamp with time zone,
	"temporary_password_changed_at" timestamp with time zone,
	"mfa_failures" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "document_counter" (
	"organization_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"last_value" bigint NOT NULL,
	CONSTRAINT "document_counter_organization_id_kind_pk" PRIMARY KEY("organization_id","kind"),
	CONSTRAINT "document_counter_kind_check" CHECK ("document_counter"."kind" in ('SALE', 'QUOTE', 'TRANSFER'))
);
--> statement-breakpoint
DROP INDEX "quote_number_uq";--> statement-breakpoint
DROP INDEX "sale_number_uq";--> statement-breakpoint
ALTER TABLE "quote" ALTER COLUMN "number" DROP IDENTITY;--> statement-breakpoint
ALTER TABLE "quote" ALTER COLUMN "number" SET DEFAULT 0;--> statement-breakpoint
ALTER TABLE "sale" ALTER COLUMN "number" DROP IDENTITY;--> statement-breakpoint
ALTER TABLE "sale" ALTER COLUMN "number" SET DEFAULT 0;--> statement-breakpoint
-- Código de tienda para las organizaciones que no lo tenían: sale del nombre; si no alcanza o choca,
-- lleva los últimos 8 del id.
UPDATE "organization" o SET "slug" = s."slug" FROM (
  SELECT b."id",
    CASE WHEN length(b.base) >= 2 AND b.rn = 1
          AND NOT EXISTS (SELECT 1 FROM "organization" x WHERE x."slug" = b.base)
      THEN b.base
      ELSE rtrim(left(CASE WHEN length(b.base) >= 2 THEN b.base ELSE 'tienda' END, 30), '-')
           || '-' || right(replace(b."id"::text, '-', ''), 8)
    END AS "slug"
  FROM (
    SELECT a."id", a.base, row_number() OVER (PARTITION BY a.base ORDER BY a."id") AS rn
    FROM (
      SELECT "id", trim(BOTH '-' FROM left(regexp_replace(
        translate(lower("name"), 'áéíóúüñÁÉÍÓÚÜÑ', 'aeiouunaeiouun'), '[^a-z0-9]+', '-', 'g'), 31)) AS base
      FROM "organization" WHERE "slug" IS NULL
    ) a
  ) b
) s WHERE o."id" = s."id";--> statement-breakpoint
ALTER TABLE "organization" ALTER COLUMN "slug" SET DEFAULT 't-' || left(replace(gen_random_uuid()::text, '-', ''), 12);--> statement-breakpoint
ALTER TABLE "organization" ALTER COLUMN "slug" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "transfer" ALTER COLUMN "number" DROP IDENTITY;--> statement-breakpoint
ALTER TABLE "transfer" ALTER COLUMN "number" SET DEFAULT 0;--> statement-breakpoint
ALTER TABLE "app_user" ADD COLUMN "is_support" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "auth_session" ADD COLUMN "platform_admin_id" uuid;--> statement-breakpoint
ALTER TABLE "auth_session" ADD COLUMN "support_reason" text;--> statement-breakpoint
ALTER TABLE "audit_event" ADD COLUMN "platform_admin_id" uuid;--> statement-breakpoint
ALTER TABLE "organization" ADD COLUMN "status" "organization_status" DEFAULT 'ACTIVE' NOT NULL;--> statement-breakpoint
ALTER TABLE "organization" ADD COLUMN "business_type" text DEFAULT 'AUTOPARTS' NOT NULL;--> statement-breakpoint
ALTER TABLE "platform_admin_mfa" ADD CONSTRAINT "platform_admin_mfa_platform_admin_id_platform_admin_id_fk" FOREIGN KEY ("platform_admin_id") REFERENCES "public"."platform_admin"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_audit_event" ADD CONSTRAINT "platform_audit_event_platform_admin_id_platform_admin_id_fk" FOREIGN KEY ("platform_admin_id") REFERENCES "public"."platform_admin"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_audit_event" ADD CONSTRAINT "platform_audit_event_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_recovery_code" ADD CONSTRAINT "platform_recovery_code_platform_admin_id_platform_admin_id_fk" FOREIGN KEY ("platform_admin_id") REFERENCES "public"."platform_admin"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_refresh_token" ADD CONSTRAINT "platform_refresh_token_session_id_platform_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."platform_session"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_session" ADD CONSTRAINT "platform_session_platform_admin_id_platform_admin_id_fk" FOREIGN KEY ("platform_admin_id") REFERENCES "public"."platform_admin"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_counter" ADD CONSTRAINT "document_counter_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "platform_admin_username_uq" ON "platform_admin" USING btree (lower("username"));--> statement-breakpoint
CREATE INDEX "platform_audit_event_time_idx" ON "platform_audit_event" USING btree ("occurred_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "platform_audit_event_org_idx" ON "platform_audit_event" USING btree ("organization_id","occurred_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "platform_recovery_code_uq" ON "platform_recovery_code" USING btree ("platform_admin_id","code_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "platform_refresh_token_hash_uq" ON "platform_refresh_token" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "platform_refresh_token_session_idx" ON "platform_refresh_token" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "platform_session_admin_idx" ON "platform_session" USING btree ("platform_admin_id");--> statement-breakpoint
ALTER TABLE "auth_session" ADD CONSTRAINT "auth_session_platform_admin_id_platform_admin_id_fk" FOREIGN KEY ("platform_admin_id") REFERENCES "public"."platform_admin"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_event" ADD CONSTRAINT "audit_event_platform_admin_id_platform_admin_id_fk" FOREIGN KEY ("platform_admin_id") REFERENCES "public"."platform_admin"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "app_user_one_support_uq" ON "app_user" USING btree ("organization_id") WHERE "app_user"."is_support";--> statement-breakpoint
CREATE UNIQUE INDEX "quote_number_uq" ON "quote" USING btree ("organization_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "sale_number_uq" ON "sale" USING btree ("organization_id","number");--> statement-breakpoint
-- Números por tienda: cada una continúa desde el mayor que ya tenía.
INSERT INTO "document_counter" ("organization_id", "kind", "last_value")
  SELECT "organization_id", 'SALE', max("number") FROM "sale" GROUP BY "organization_id"
  UNION ALL
  SELECT "organization_id", 'QUOTE', max("number") FROM "quote" GROUP BY "organization_id"
  UNION ALL
  SELECT "organization_id", 'TRANSFER', max("number") FROM "transfer" GROUP BY "organization_id";--> statement-breakpoint
-- El contador queda bloqueado hasta el commit del documento: dos a la vez se turnan y, si uno se
-- deshace, su número no se pierde. El número que llegue en el INSERT se ignora.
CREATE FUNCTION assign_document_number() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO document_counter AS c (organization_id, kind, last_value)
  VALUES (NEW.organization_id, TG_ARGV[0], 1)
  ON CONFLICT (organization_id, kind) DO UPDATE SET last_value = c.last_value + 1
  RETURNING last_value INTO NEW.number;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER sale_assign_number BEFORE INSERT ON sale
  FOR EACH ROW EXECUTE FUNCTION assign_document_number('SALE');--> statement-breakpoint
CREATE TRIGGER quote_assign_number BEFORE INSERT ON quote
  FOR EACH ROW EXECUTE FUNCTION assign_document_number('QUOTE');--> statement-breakpoint
CREATE TRIGGER transfer_assign_number BEFORE INSERT ON transfer
  FOR EACH ROW EXECUTE FUNCTION assign_document_number('TRANSFER');--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON document_counter FROM app_rw;--> statement-breakpoint
-- La auditoría de plataforma es de solo inserción, como audit_event (ADR-007).
REVOKE UPDATE, DELETE, TRUNCATE ON platform_audit_event FROM app_rw;--> statement-breakpoint
CREATE TRIGGER platform_audit_event_no_update_delete BEFORE UPDATE OR DELETE ON platform_audit_event
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();--> statement-breakpoint
CREATE TRIGGER platform_audit_event_no_truncate BEFORE TRUNCATE ON platform_audit_event
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();--> statement-breakpoint
CREATE TRIGGER platform_admin_set_updated_at BEFORE UPDATE ON platform_admin
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER platform_admin_mfa_set_updated_at BEFORE UPDATE ON platform_admin_mfa
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
