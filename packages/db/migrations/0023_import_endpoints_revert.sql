-- 0023 · Endpoints del importador y reversión del lote (IMP-18 a IMP-27). Parte generada por
-- drizzle-kit; al final, lo escrito a mano.
ALTER TABLE "import_batch" ADD COLUMN "accepted_locations" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "import_batch" ADD COLUMN "reverted_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "import_batch" ADD COLUMN "reverted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "import_batch" ADD COLUMN "revert_reason" text;--> statement-breakpoint
ALTER TABLE "import_batch" ADD CONSTRAINT "import_batch_reverted_by_user_id_app_user_id_fk" FOREIGN KEY ("reverted_by_user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batch" ADD CONSTRAINT "import_batch_reverted_ck" CHECK (("import_batch"."status" = 'REVERTED') = ("import_batch"."reverted_at" IS NOT NULL)
        AND ("import_batch"."reverted_at" IS NULL) = ("import_batch"."reverted_by_user_id" IS NULL)
        AND ("import_batch"."reverted_at" IS NULL) = ("import_batch"."revert_reason" IS NULL));--> statement-breakpoint

-- Desde aquí, escrito a mano (no lo genera drizzle-kit).

-- Permiso nuevo del catálogo (Q-6, propuesta del responsable confirmada el 2026-11-23): solo ADMIN
-- revierte un lote. ADMIN tiene filas explícitas con todo el catálogo (ADR-006 §3).
INSERT INTO permission (key, module, scope, description) VALUES
  ('importacion.revertir', 'catalogo', 'ORGANIZATION', 'Revertir un lote de importación aplicado');
--> statement-breakpoint
INSERT INTO role_permission (role_id, permission_key)
SELECT r.id, 'importacion.revertir' FROM role r WHERE r.system_key = 'ADMIN'
ON CONFLICT DO NOTHING;
