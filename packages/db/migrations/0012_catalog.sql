-- 0012 · Catálogo (ADR-027): productos, códigos, vehículos, compatibilidad, equivalencias y atributos.
-- Generada con drizzle-kit desde src/schema/catalog.ts. A mano: normalize_code (antes de las tablas,
-- porque una columna generada la usa) y, al final, los bloqueos, los triggers y la vista.

-- Una sola definición de la normalización (ADR-027 §2): mayúsculas, sin espacios, guiones, puntos ni barras.
-- El buscador normaliza la consulta con esta misma función.
CREATE FUNCTION normalize_code(text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
AS $$ SELECT upper(regexp_replace($1, '[[:space:]./\-]', '', 'g')) $$;
--> statement-breakpoint
CREATE TYPE "public"."attribute_data_type" AS ENUM('TEXT', 'NUMBER', 'BOOLEAN', 'LIST');--> statement-breakpoint
CREATE TYPE "public"."equivalence_type" AS ENUM('IDENTICAL', 'ALTERNATIVE');--> statement-breakpoint
CREATE TYPE "public"."product_code_type" AS ENUM('INTERNAL', 'OEM', 'SUPPLIER', 'EAN', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."product_price_status" AS ENUM('PRICE_PENDING', 'SELLABLE');--> statement-breakpoint
CREATE TYPE "public"."product_status" AS ENUM('ACTIVE', 'DISCONTINUED');--> statement-breakpoint
CREATE TABLE "attribute_definition" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"key" text NOT NULL,
	"label" text NOT NULL,
	"data_type" "attribute_data_type" NOT NULL,
	"unit_label" text,
	"options" jsonb,
	"required" boolean DEFAULT false NOT NULL,
	"filterable" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attribute_definition_org_id_uq" UNIQUE("organization_id","id"),
	CONSTRAINT "attribute_definition_key_check" CHECK ("attribute_definition"."key" ~ '^[a-z][a-z0-9_]{0,62}$'),
	CONSTRAINT "attribute_definition_options_check" CHECK (("attribute_definition"."data_type" = 'LIST') = ("attribute_definition"."options" is not null) and ("attribute_definition"."options" is null or jsonb_typeof("attribute_definition"."options") = 'array'))
);
--> statement-breakpoint
CREATE TABLE "attribute_definition_category" (
	"organization_id" uuid NOT NULL,
	"attribute_definition_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	CONSTRAINT "attribute_definition_category_attribute_definition_id_category_id_pk" PRIMARY KEY("attribute_definition_id","category_id")
);
--> statement-breakpoint
CREATE TABLE "brand" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "brand_org_id_uq" UNIQUE("organization_id","id")
);
--> statement-breakpoint
CREATE TABLE "category" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"parent_id" uuid,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "category_org_id_uq" UNIQUE("organization_id","id"),
	CONSTRAINT "category_org_parent_name_uq" UNIQUE NULLS NOT DISTINCT("organization_id","parent_id","name"),
	CONSTRAINT "category_not_own_parent_check" CHECK ("category"."parent_id" is null or "category"."parent_id" <> "category"."id")
);
--> statement-breakpoint
CREATE TABLE "product" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"sku" text DEFAULT '' NOT NULL,
	"name" text NOT NULL,
	"brand_id" uuid,
	"category_id" uuid,
	"unit_id" uuid,
	"status" "product_status" DEFAULT 'ACTIVE' NOT NULL,
	"price_status" "product_price_status" DEFAULT 'PRICE_PENDING' NOT NULL,
	"attributes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"name_search" text GENERATED ALWAYS AS (lower(immutable_unaccent(name))) STORED NOT NULL,
	"name_tsv" "tsvector" GENERATED ALWAYS AS (to_tsvector('spanish'::regconfig, immutable_unaccent(name))) STORED NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_org_id_uq" UNIQUE("organization_id","id"),
	CONSTRAINT "product_attributes_object_check" CHECK (jsonb_typeof("product"."attributes") = 'object')
);
--> statement-breakpoint
CREATE TABLE "product_code" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"type" "product_code_type" NOT NULL,
	"code" text NOT NULL,
	"normalized_code" text GENERATED ALWAYS AS (normalize_code(code)) STORED NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_code_product_type_code_uq" UNIQUE("product_id","type","normalized_code"),
	CONSTRAINT "product_code_not_blank_check" CHECK ("product_code"."normalized_code" <> '')
);
--> statement-breakpoint
CREATE TABLE "product_compatibility" (
	"organization_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"vehicle_id" uuid NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_compatibility_product_id_vehicle_id_pk" PRIMARY KEY("product_id","vehicle_id")
);
--> statement-breakpoint
CREATE TABLE "product_equivalence" (
	"organization_id" uuid NOT NULL,
	"product_a_id" uuid NOT NULL,
	"product_b_id" uuid NOT NULL,
	"type" "equivalence_type" NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_equivalence_product_a_id_product_b_id_pk" PRIMARY KEY("product_a_id","product_b_id"),
	CONSTRAINT "product_equivalence_order_check" CHECK ("product_equivalence"."product_a_id" < "product_equivalence"."product_b_id")
);
--> statement-breakpoint
CREATE TABLE "unit" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"allows_fraction" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "unit_org_id_uq" UNIQUE("organization_id","id")
);
--> statement-breakpoint
CREATE TABLE "vehicle" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"make" text NOT NULL,
	"model" text NOT NULL,
	"generation" text,
	"year_from" smallint NOT NULL,
	"year_to" smallint NOT NULL,
	"engine" text,
	"fuel" text,
	"natural_key" text GENERATED ALWAYS AS (lower(immutable_unaccent(make || '|' || model || '|' || coalesce(generation, '') || '|' || coalesce(engine, '')))) STORED NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vehicle_org_id_uq" UNIQUE("organization_id","id"),
	CONSTRAINT "vehicle_years_check" CHECK ("vehicle"."year_from" between 1900 and 2100 and "vehicle"."year_to" between "vehicle"."year_from" and 2100)
);
--> statement-breakpoint
ALTER TABLE "attribute_definition" ADD CONSTRAINT "attribute_definition_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attribute_definition_category" ADD CONSTRAINT "attribute_definition_category_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attribute_definition_category" ADD CONSTRAINT "attribute_definition_category_attribute_fk" FOREIGN KEY ("organization_id","attribute_definition_id") REFERENCES "public"."attribute_definition"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attribute_definition_category" ADD CONSTRAINT "attribute_definition_category_category_fk" FOREIGN KEY ("organization_id","category_id") REFERENCES "public"."category"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand" ADD CONSTRAINT "brand_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category" ADD CONSTRAINT "category_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category" ADD CONSTRAINT "category_parent_fk" FOREIGN KEY ("organization_id","parent_id") REFERENCES "public"."category"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product" ADD CONSTRAINT "product_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product" ADD CONSTRAINT "product_brand_fk" FOREIGN KEY ("organization_id","brand_id") REFERENCES "public"."brand"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product" ADD CONSTRAINT "product_category_fk" FOREIGN KEY ("organization_id","category_id") REFERENCES "public"."category"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product" ADD CONSTRAINT "product_unit_fk" FOREIGN KEY ("organization_id","unit_id") REFERENCES "public"."unit"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_code" ADD CONSTRAINT "product_code_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_code" ADD CONSTRAINT "product_code_product_fk" FOREIGN KEY ("organization_id","product_id") REFERENCES "public"."product"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_compatibility" ADD CONSTRAINT "product_compatibility_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_compatibility" ADD CONSTRAINT "product_compatibility_product_fk" FOREIGN KEY ("organization_id","product_id") REFERENCES "public"."product"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_compatibility" ADD CONSTRAINT "product_compatibility_vehicle_fk" FOREIGN KEY ("organization_id","vehicle_id") REFERENCES "public"."vehicle"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_equivalence" ADD CONSTRAINT "product_equivalence_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_equivalence" ADD CONSTRAINT "product_equivalence_a_fk" FOREIGN KEY ("organization_id","product_a_id") REFERENCES "public"."product"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_equivalence" ADD CONSTRAINT "product_equivalence_b_fk" FOREIGN KEY ("organization_id","product_b_id") REFERENCES "public"."product"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit" ADD CONSTRAINT "unit_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicle" ADD CONSTRAINT "vehicle_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "attribute_definition_org_key_uq" ON "attribute_definition" USING btree ("organization_id","key");--> statement-breakpoint
CREATE INDEX "attribute_definition_category_category_idx" ON "attribute_definition_category" USING btree ("category_id");--> statement-breakpoint
CREATE UNIQUE INDEX "brand_org_name_uq" ON "brand" USING btree ("organization_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "product_org_sku_uq" ON "product" USING btree ("organization_id","sku");--> statement-breakpoint
CREATE INDEX "product_org_brand_idx" ON "product" USING btree ("organization_id","brand_id");--> statement-breakpoint
CREATE INDEX "product_org_category_idx" ON "product" USING btree ("organization_id","category_id");--> statement-breakpoint
CREATE INDEX "product_name_search_trgm_idx" ON "product" USING gin ("name_search" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "product_name_tsv_idx" ON "product" USING gin ("name_tsv");--> statement-breakpoint
CREATE INDEX "product_attributes_idx" ON "product" USING gin ("attributes" jsonb_path_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "product_code_org_unique_types_uq" ON "product_code" USING btree ("organization_id","normalized_code") WHERE "product_code"."type" in ('INTERNAL', 'EAN');--> statement-breakpoint
CREATE INDEX "product_code_org_normalized_idx" ON "product_code" USING btree ("organization_id","normalized_code" text_pattern_ops);--> statement-breakpoint
CREATE INDEX "product_code_product_idx" ON "product_code" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "product_compatibility_vehicle_idx" ON "product_compatibility" USING btree ("organization_id","vehicle_id","product_id");--> statement-breakpoint
CREATE INDEX "product_equivalence_b_idx" ON "product_equivalence" USING btree ("product_b_id");--> statement-breakpoint
CREATE UNIQUE INDEX "unit_org_code_uq" ON "unit" USING btree ("organization_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "vehicle_org_natural_key_uq" ON "vehicle" USING btree ("organization_id","natural_key");
--> statement-breakpoint

-- SKU generado cuando falta (ADR-027 §1, [SUPUESTO]): el default '' de la columna y un NULL explícito
-- llegan aquí. La secuencia es global y no transaccional: un rollback deja huecos, nunca repetidos.
CREATE SEQUENCE product_sku_seq;
--> statement-breakpoint
CREATE FUNCTION product_assign_sku() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  candidate text;
BEGIN
  IF NEW.sku IS NOT NULL AND btrim(NEW.sku) <> '' THEN
    RETURN NEW;
  END IF;
  -- Salta los valores que ya se hayan cargado a mano con este mismo formato.
  LOOP
    candidate := 'SIS-' || lpad(nextval('product_sku_seq')::text, 7, '0');
    EXIT WHEN NOT EXISTS (
      SELECT 1 FROM product p
      WHERE p.organization_id = NEW.organization_id AND p.sku = candidate
    ) AND NOT EXISTS (
      SELECT 1 FROM product_code c
      WHERE c.organization_id = NEW.organization_id
        AND c.normalized_code = normalize_code(candidate)
        AND c.type IN ('INTERNAL', 'EAN')
    );
  END LOOP;
  NEW.sku := candidate;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER product_assign_sku
  BEFORE INSERT ON product
  FOR EACH ROW EXECUTE FUNCTION product_assign_sku();
--> statement-breakpoint

-- Todo SKU, generado o no, se puede buscar: el buscador lee product_code.
CREATE FUNCTION product_register_internal_code() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  INSERT INTO product_code (organization_id, product_id, type, code)
  VALUES (NEW.organization_id, NEW.id, 'INTERNAL', NEW.sku);
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER product_register_internal_code
  AFTER INSERT ON product
  FOR EACH ROW EXECUTE FUNCTION product_register_internal_code();
--> statement-breakpoint

-- Los productos nunca se borran (ADR-027 §1): se descontinúan. Se quita el privilegio a la app y un
-- trigger es la segunda barrera, también para el dueño.
REVOKE DELETE, TRUNCATE ON product FROM app_rw;
--> statement-breakpoint
CREATE TRIGGER product_no_delete
  BEFORE DELETE ON product
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER product_no_truncate
  BEFORE TRUNCATE ON product
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint

-- Cambiar la clave o el tipo de un atributo con valores existentes se rechaza (ADR-027 §6).
CREATE FUNCTION attribute_definition_guard() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF (NEW.key, NEW.data_type) IS DISTINCT FROM (OLD.key, OLD.data_type)
     AND EXISTS (
       SELECT 1 FROM product p
       WHERE p.organization_id = OLD.organization_id AND p.attributes ? OLD.key
     )
  THEN
    RAISE EXCEPTION 'El atributo % ya tiene valores: no se puede cambiar su clave ni su tipo', OLD.key
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER attribute_definition_guard
  BEFORE UPDATE ON attribute_definition
  FOR EACH ROW EXECUTE FUNCTION attribute_definition_guard();
--> statement-breakpoint

-- Lectura en los dos sentidos de la fila canónica (ADR-027 §5).
CREATE VIEW product_equivalence_view AS
  SELECT organization_id, product_a_id AS product_id, product_b_id AS equivalent_id, type, notes
  FROM product_equivalence
  UNION ALL
  SELECT organization_id, product_b_id AS product_id, product_a_id AS equivalent_id, type, notes
  FROM product_equivalence;
--> statement-breakpoint

CREATE TRIGGER category_set_updated_at BEFORE UPDATE ON category
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER brand_set_updated_at BEFORE UPDATE ON brand
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER unit_set_updated_at BEFORE UPDATE ON unit
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER product_set_updated_at BEFORE UPDATE ON product
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER vehicle_set_updated_at BEFORE UPDATE ON vehicle
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER attribute_definition_set_updated_at BEFORE UPDATE ON attribute_definition
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
