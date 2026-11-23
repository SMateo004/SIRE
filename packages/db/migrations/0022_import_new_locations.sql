-- 0022 · El lote del importador lista las ubicaciones que crearía; aplicar exige aceptarlas.
-- Generada por drizzle-kit. Los lotes anteriores quedan con la lista vacía.
ALTER TABLE "import_batch" ADD COLUMN "new_locations" jsonb DEFAULT '[]'::jsonb NOT NULL;