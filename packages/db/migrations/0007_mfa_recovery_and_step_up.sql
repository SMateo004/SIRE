-- 0007 · Códigos de recuperación con HMAC y paso reciente (ADR-025). Sin datos previos: el 2FA llega ahora.
ALTER TABLE "auth_session" ADD COLUMN "mfa_verified_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "user_mfa_recovery_code" ADD COLUMN "key_id" text NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX "user_mfa_recovery_code_user_hash_uq" ON "user_mfa_recovery_code" USING btree ("user_id","code_hash");
