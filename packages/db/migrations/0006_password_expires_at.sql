-- 0006 · Vencimiento de la contraseña temporal (ADR-024 §3).
ALTER TABLE "app_user" ADD COLUMN "password_expires_at" timestamp with time zone;
