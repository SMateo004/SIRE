-- 0008 · Intentos del 2FA aparte del login por contraseña (R-04, nota de ADR-023). Sin datos previos.
CREATE TABLE "mfa_attempt" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"session_id" uuid,
	"ip" "inet",
	"purpose" text NOT NULL,
	"kind" text,
	"success" boolean NOT NULL,
	"reason" text NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mfa_attempt" ADD CONSTRAINT "mfa_attempt_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mfa_attempt" ADD CONSTRAINT "mfa_attempt_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mfa_attempt" ADD CONSTRAINT "mfa_attempt_session_id_auth_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."auth_session"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mfa_attempt_user_idx" ON "mfa_attempt" USING btree ("user_id","occurred_at");--> statement-breakpoint
CREATE INDEX "mfa_attempt_session_idx" ON "mfa_attempt" USING btree ("session_id");