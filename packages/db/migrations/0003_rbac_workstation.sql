-- 0003 · RBAC por alcance y estaciones (ADR-006, ADR-018). Generada con drizzle-kit en dos pasadas
-- (bajas y altas, para que no la tome como un renombre) y completada a mano: relleno de role,
-- triggers, catálogo de permisos y permisos de ADMIN.

CREATE TYPE "public"."access_scope" AS ENUM('ORGANIZATION', 'BRANCH');
--> statement-breakpoint
-- role: alcance y clave estable. Se rellenan desde is_system para que una base de desarrollo con el
-- seed de 0A.5 migre sin error; las asignaciones de user_branch_role no se migran (ADR-006 §1).
ALTER TABLE "role" ADD COLUMN "scope" "access_scope";
--> statement-breakpoint
ALTER TABLE "role" ADD COLUMN "system_key" text;
--> statement-breakpoint
UPDATE "role" SET
  "scope" = CASE WHEN "is_system" THEN 'ORGANIZATION'::access_scope ELSE 'BRANCH'::access_scope END,
  "system_key" = CASE WHEN "is_system" THEN 'ADMIN' END;
--> statement-breakpoint
ALTER TABLE "role" ALTER COLUMN "scope" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "role" DROP COLUMN "is_system";
--> statement-breakpoint
-- Sin migración de datos: en desarrollo se vuelve a correr db:seed; en una instalación nueva, create-admin.
DROP TABLE "user_branch_role" CASCADE;
--> statement-breakpoint
CREATE TABLE "user_role_assignment" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"user_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"branch_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_role_assignment_uq" UNIQUE NULLS NOT DISTINCT("user_id","role_id","branch_id")
);
--> statement-breakpoint
CREATE TABLE "workstation" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"token_hash" "bytea",
	"registered_by" uuid NOT NULL,
	"registered_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	"last_seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workstation_user" (
	"workstation_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workstation_user_workstation_id_user_id_pk" PRIMARY KEY("workstation_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "auth_session" ADD COLUMN "workstation_id" uuid;
--> statement-breakpoint
ALTER TABLE "permission" ADD COLUMN "scope" "access_scope" NOT NULL;
--> statement-breakpoint
ALTER TABLE "user_role_assignment" ADD CONSTRAINT "user_role_assignment_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "user_role_assignment" ADD CONSTRAINT "user_role_assignment_role_id_role_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."role"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "user_role_assignment" ADD CONSTRAINT "user_role_assignment_branch_id_branch_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branch"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "workstation" ADD CONSTRAINT "workstation_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "workstation" ADD CONSTRAINT "workstation_branch_id_branch_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branch"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "workstation" ADD CONSTRAINT "workstation_registered_by_app_user_id_fk" FOREIGN KEY ("registered_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "workstation_user" ADD CONSTRAINT "workstation_user_workstation_id_workstation_id_fk" FOREIGN KEY ("workstation_id") REFERENCES "public"."workstation"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "workstation_user" ADD CONSTRAINT "workstation_user_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "user_role_assignment_user_idx" ON "user_role_assignment" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX "user_role_assignment_branch_idx" ON "user_role_assignment" USING btree ("branch_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "workstation_branch_name_uq" ON "workstation" USING btree ("branch_id",lower("name"));
--> statement-breakpoint
CREATE UNIQUE INDEX "workstation_token_hash_uq" ON "workstation" USING btree ("token_hash");
--> statement-breakpoint
CREATE INDEX "workstation_user_user_idx" ON "workstation_user" USING btree ("user_id");
--> statement-breakpoint
ALTER TABLE "auth_session" ADD CONSTRAINT "auth_session_workstation_id_workstation_id_fk" FOREIGN KEY ("workstation_id") REFERENCES "public"."workstation"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "role_org_system_key_uq" ON "role" USING btree ("organization_id","system_key");
--> statement-breakpoint
ALTER TABLE "role" ADD CONSTRAINT "role_system_key_check" CHECK ("role"."system_key" is null or "role"."system_key" = 'ADMIN');
--> statement-breakpoint
ALTER TABLE "role" ADD CONSTRAINT "role_admin_scope_check" CHECK ("role"."system_key" is null or "role"."scope" = 'ORGANIZATION');
--> statement-breakpoint
-- Roles del sistema: no se borran ni cambian de clave o de alcance. Un rol con asignaciones tampoco
-- cambia de alcance, porque dejaría asignaciones inválidas.
CREATE FUNCTION role_guard() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.system_key IS NOT NULL THEN
      RAISE EXCEPTION 'El rol del sistema % no se puede borrar', OLD.system_key
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.system_key IS DISTINCT FROM OLD.system_key THEN
    RAISE EXCEPTION 'La clave de sistema de un rol no se puede cambiar'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.scope <> OLD.scope THEN
    IF OLD.system_key IS NOT NULL THEN
      RAISE EXCEPTION 'El rol del sistema % no puede cambiar de alcance', OLD.system_key
        USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM user_role_assignment WHERE role_id = OLD.id) THEN
      RAISE EXCEPTION 'Un rol con asignaciones no puede cambiar de alcance'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER role_guard BEFORE UPDATE OR DELETE ON role
  FOR EACH ROW EXECUTE FUNCTION role_guard();
--> statement-breakpoint
-- ADR-006 §1: rol ORGANIZATION sin sucursal, rol BRANCH con sucursal; todo de la misma organización.
CREATE FUNCTION user_role_assignment_check() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  role_scope access_scope;
  role_org uuid;
  user_org uuid;
  branch_org uuid;
BEGIN
  SELECT scope, organization_id INTO role_scope, role_org FROM role WHERE id = NEW.role_id;
  SELECT organization_id INTO user_org FROM app_user WHERE id = NEW.user_id;
  IF role_org IS DISTINCT FROM user_org THEN
    RAISE EXCEPTION 'El rol y el usuario son de organizaciones distintas'
      USING ERRCODE = 'check_violation';
  END IF;
  IF role_scope = 'ORGANIZATION' AND NEW.branch_id IS NOT NULL THEN
    RAISE EXCEPTION 'Un rol de organización se asigna sin sucursal'
      USING ERRCODE = 'check_violation';
  END IF;
  IF role_scope = 'BRANCH' AND NEW.branch_id IS NULL THEN
    RAISE EXCEPTION 'Un rol de sucursal se asigna con sucursal'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.branch_id IS NOT NULL THEN
    SELECT organization_id INTO branch_org FROM branch WHERE id = NEW.branch_id;
    IF branch_org IS DISTINCT FROM role_org THEN
      RAISE EXCEPTION 'La sucursal es de otra organización'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER user_role_assignment_check BEFORE INSERT OR UPDATE ON user_role_assignment
  FOR EACH ROW EXECUTE FUNCTION user_role_assignment_check();
--> statement-breakpoint
-- La estación, su sucursal y quien la registró son de la misma organización.
CREATE FUNCTION workstation_check() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM branch WHERE id = NEW.branch_id AND organization_id = NEW.organization_id)
     OR NOT EXISTS (SELECT 1 FROM app_user WHERE id = NEW.registered_by AND organization_id = NEW.organization_id) THEN
    RAISE EXCEPTION 'La estación, su sucursal y quien la registra deben ser de la misma organización'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER workstation_check BEFORE INSERT OR UPDATE ON workstation
  FOR EACH ROW EXECUTE FUNCTION workstation_check();
--> statement-breakpoint
-- Los usuarios permitidos en una estación son de su misma organización.
CREATE FUNCTION workstation_user_check() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM workstation w JOIN app_user u ON u.organization_id = w.organization_id
    WHERE w.id = NEW.workstation_id AND u.id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'El usuario es de otra organización que la estación'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER workstation_user_check BEFORE INSERT OR UPDATE ON workstation_user
  FOR EACH ROW EXECUTE FUNCTION workstation_user_check();
--> statement-breakpoint
CREATE TRIGGER workstation_set_updated_at BEFORE UPDATE ON workstation
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
-- Catálogo de permisos (ADR-006 §5), generado desde PERMISSIONS de @sisrep/shared.
INSERT INTO permission (key, module, scope, description) VALUES
  ('usuario.gestionar', 'usuarios', 'ORGANIZATION', 'Crear, editar, desactivar y desbloquear usuarios; resetear contraseña y 2FA'),
  ('rol.gestionar', 'usuarios', 'ORGANIZATION', 'Crear y editar roles, sus permisos y sus asignaciones'),
  ('sesion.gestionar', 'usuarios', 'ORGANIZATION', 'Ver y cerrar sesiones de otros usuarios'),
  ('estacion.gestionar', 'usuarios', 'ORGANIZATION', 'Registrar y revocar estaciones; desbloquear PIN'),
  ('sucursal.gestionar', 'sucursales', 'ORGANIZATION', 'Crear y editar sucursales'),
  ('ubicacion.gestionar', 'sucursales', 'ORGANIZATION', 'Crear y editar ubicaciones físicas'),
  ('configuracion.gestionar', 'configuracion', 'ORGANIZATION', 'Cambiar la configuración de la organización'),
  ('producto.ver', 'catalogo', 'ORGANIZATION', 'Buscar y ver productos'),
  ('producto.crear', 'catalogo', 'ORGANIZATION', 'Dar de alta productos'),
  ('producto.editar', 'catalogo', 'ORGANIZATION', 'Editar productos'),
  ('atributo.gestionar', 'catalogo', 'ORGANIZATION', 'Definir atributos de producto'),
  ('categoria.gestionar', 'catalogo', 'ORGANIZATION', 'Gestionar categorías'),
  ('marca.gestionar', 'catalogo', 'ORGANIZATION', 'Gestionar marcas'),
  ('vehiculo.gestionar', 'catalogo', 'ORGANIZATION', 'Gestionar vehículos'),
  ('compatibilidad.gestionar', 'catalogo', 'ORGANIZATION', 'Gestionar compatibilidades producto–vehículo'),
  ('equivalencia.gestionar', 'catalogo', 'ORGANIZATION', 'Gestionar equivalencias entre productos'),
  ('importacion.ejecutar', 'catalogo', 'ORGANIZATION', 'Ejecutar importaciones masivas'),
  ('producto.ver_costo', 'costos', 'ORGANIZATION', 'Ver costos de productos'),
  ('margen.ver', 'costos', 'ORGANIZATION', 'Ver márgenes'),
  ('precio.editar', 'costos', 'ORGANIZATION', 'Editar y aprobar precios y márgenes'),
  ('stock.ver', 'inventario', 'BRANCH', 'Ver stock y ubicación en la sucursal'),
  ('stock.ver_otras_sucursales', 'inventario', 'BRANCH', 'Ver la cantidad en otras sucursales'),
  ('stock.ver_ubicacion_otras', 'inventario', 'BRANCH', 'Ver la ubicación en otras sucursales'),
  ('stock.ajustar', 'inventario', 'BRANCH', 'Registrar ajustes de stock'),
  ('stock.ajuste.aprobar', 'inventario', 'BRANCH', 'Aprobar ajustes de stock'),
  ('conteo.gestionar', 'inventario', 'BRANCH', 'Gestionar conteos físicos'),
  ('incidencia.resolver', 'inventario', 'BRANCH', 'Resolver incidencias de inventario'),
  ('stock.reubicar', 'inventario', 'BRANCH', 'Cambiar la ubicación de un producto'),
  ('transferencia.solicitar', 'transferencias', 'BRANCH', 'Solicitar transferencias'),
  ('transferencia.enviar', 'transferencias', 'BRANCH', 'Enviar transferencias'),
  ('transferencia.recibir', 'transferencias', 'BRANCH', 'Recibir transferencias'),
  ('transferencia.cancelar', 'transferencias', 'BRANCH', 'Cancelar transferencias antes del envío'),
  ('proveedor.gestionar', 'compras', 'ORGANIZATION', 'Gestionar proveedores'),
  ('tipo_cambio.gestionar', 'compras', 'ORGANIZATION', 'Registrar el tipo de cambio'),
  ('compra.crear', 'compras', 'ORGANIZATION', 'Crear compras'),
  ('compra.registrar_costo', 'compras', 'ORGANIZATION', 'Cargar costos de compra y adicionales'),
  ('compra.confirmar', 'compras', 'ORGANIZATION', 'Confirmar compras'),
  ('compra.anular', 'compras', 'ORGANIZATION', 'Anular compras'),
  ('compra.recepcionar', 'compras', 'BRANCH', 'Registrar cantidades recibidas y ubicación, sin ver costos'),
  ('venta.crear', 'ventas', 'BRANCH', 'Registrar ventas y su número de factura física (una vez)'),
  ('venta.descuento', 'ventas', 'BRANCH', 'Aplicar descuentos'),
  ('venta.bajo_margen', 'ventas', 'BRANCH', 'Autorizar ventas bajo el margen mínimo'),
  ('venta.anular', 'ventas', 'BRANCH', 'Anular ventas'),
  ('venta.devolver', 'ventas', 'BRANCH', 'Registrar devoluciones'),
  ('venta.factura_fisica.editar', 'ventas', 'BRANCH', 'Cambiar un número de factura física ya registrado'),
  ('cliente.gestionar', 'clientes', 'ORGANIZATION', 'Gestionar clientes'),
  ('auditoria.ver', 'auditoria', 'ORGANIZATION', 'Ver la auditoría'),
  ('auditoria.exportar', 'auditoria', 'ORGANIZATION', 'Exportar la auditoría'),
  ('reporte.ver', 'reportes', 'ORGANIZATION', 'Ver reportes');
--> statement-breakpoint
-- ADR-006 §3: ADMIN tiene filas explícitas con todo el catálogo. En una base nueva no hay roles y
-- no inserta nada; create-admin y el seed se las asignan al crear el rol.
INSERT INTO role_permission (role_id, permission_key)
SELECT r.id, p.key FROM role r CROSS JOIN permission p WHERE r.system_key = 'ADMIN'
ON CONFLICT DO NOTHING;
