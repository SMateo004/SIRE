-- 0024 · Aplicación del lote del importador en segundo plano (MW-20): el trabajo, su estado y su
-- progreso, en una tabla aparte del lote. Generada por drizzle-kit.
CREATE TYPE "public"."import_apply_job_status" AS ENUM('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED');--> statement-breakpoint
CREATE TABLE "import_apply_job" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"status" "import_apply_job_status" NOT NULL,
	"total_rows" integer NOT NULL,
	"processed_rows" integer DEFAULT 0 NOT NULL,
	"summary" jsonb,
	"error_code" text,
	"error_message" text,
	"requested_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "import_apply_job_progress_ck" CHECK ("import_apply_job"."processed_rows" >= 0 AND "import_apply_job"."processed_rows" <= "import_apply_job"."total_rows"),
	CONSTRAINT "import_apply_job_finished_ck" CHECK (("import_apply_job"."status" IN ('SUCCEEDED', 'FAILED')) = ("import_apply_job"."finished_at" IS NOT NULL)),
	CONSTRAINT "import_apply_job_summary_ck" CHECK (("import_apply_job"."status" = 'SUCCEEDED') = ("import_apply_job"."summary" IS NOT NULL)),
	CONSTRAINT "import_apply_job_error_ck" CHECK (("import_apply_job"."status" = 'FAILED') = ("import_apply_job"."error_code" IS NOT NULL)
        AND ("import_apply_job"."error_code" IS NULL) = ("import_apply_job"."error_message" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "import_apply_job" ADD CONSTRAINT "import_apply_job_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_apply_job" ADD CONSTRAINT "import_apply_job_batch_id_import_batch_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."import_batch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_apply_job" ADD CONSTRAINT "import_apply_job_requested_by_user_id_app_user_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "import_apply_job_active_uq" ON "import_apply_job" USING btree ("batch_id") WHERE "import_apply_job"."status" IN ('QUEUED', 'RUNNING');--> statement-breakpoint
CREATE INDEX "import_apply_job_batch_idx" ON "import_apply_job" USING btree ("batch_id","created_at");
