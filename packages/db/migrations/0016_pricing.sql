-- 0016 · Precio aprobado del producto (F13): historial de solo inserción. Parte generada por
-- drizzle-kit; al final, lo escrito a mano.
CREATE TABLE "price_history" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"price" numeric(18, 4) NOT NULL,
	"currency" text DEFAULT 'BOB' NOT NULL,
	"reason" text,
	"approved_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_history_price_ck" CHECK ("price_history"."price" > 0),
	CONSTRAINT "price_history_currency_ck" CHECK ("price_history"."currency" = 'BOB')
);
--> statement-breakpoint
ALTER TABLE "price_history" ADD CONSTRAINT "price_history_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_history" ADD CONSTRAINT "price_history_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_history" ADD CONSTRAINT "price_history_approved_by_user_id_app_user_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "price_history_product_idx" ON "price_history" USING btree ("organization_id","product_id","created_at");--> statement-breakpoint

-- Desde aquí, escrito a mano (no lo genera drizzle-kit).

-- El historial de precios es de solo inserción (F13, ADR-017): un precio nuevo es una fila nueva y el
-- anterior queda como estaba. Se quita el privilegio a la app y un trigger es la segunda barrera.
REVOKE UPDATE, DELETE, TRUNCATE ON price_history FROM app_rw;
--> statement-breakpoint
CREATE TRIGGER price_history_immutable BEFORE UPDATE OR DELETE ON price_history
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
