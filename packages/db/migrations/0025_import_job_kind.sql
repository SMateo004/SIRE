-- 0025 · Reversión del lote del importador en segundo plano (MW-21): el trabajo de 0024 dice si
-- aplica o revierte. Los trabajos existentes son de aplicación. Generada por drizzle-kit.
CREATE TYPE "public"."import_job_kind" AS ENUM('APPLY', 'REVERT');--> statement-breakpoint
ALTER TABLE "import_apply_job" ADD COLUMN "kind" "import_job_kind" DEFAULT 'APPLY' NOT NULL;