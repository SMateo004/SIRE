-- 0026 · Vehículos nuevos de la hoja Compatibilidad del importador (PD-14): el lote los lista y
-- aplicar exige aceptarlos, como las ubicaciones. Generada por drizzle-kit.
ALTER TABLE "import_batch" ADD COLUMN "new_vehicles" jsonb DEFAULT '[]'::jsonb NOT NULL;