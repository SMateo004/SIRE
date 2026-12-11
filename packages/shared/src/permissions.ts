// Catálogo de permisos (ADR-006 §5). Es la fuente de verdad: la migración 0003 siembra las mismas
// claves y un test de integración compara la base con esta lista.
// Las claves van en español, tal como las define CLAUDE.md (ADR-014).

export const ACCESS_SCOPES = ['ORGANIZATION', 'BRANCH'] as const;
export type AccessScope = (typeof ACCESS_SCOPES)[number];

export interface PermissionDefinition {
  readonly key: string;
  readonly module: string;
  // ORGANIZATION: se evalúa contra la organización. BRANCH: contra la sucursal del recurso o la activa.
  readonly scope: AccessScope;
  readonly description: string;
}

const O = 'ORGANIZATION';
const S = 'BRANCH';

// Una línea por permiso, como tabla: prettier lo partiría en 250 líneas.
// prettier-ignore
export const PERMISSIONS = [
  // Usuarios
  { key: 'usuario.gestionar', module: 'usuarios', scope: O, description: 'Crear, editar, desactivar y desbloquear usuarios; resetear contraseña y 2FA' },
  { key: 'rol.gestionar', module: 'usuarios', scope: O, description: 'Crear y editar roles, sus permisos y sus asignaciones' },
  { key: 'sesion.gestionar', module: 'usuarios', scope: O, description: 'Ver y cerrar sesiones de otros usuarios' },
  { key: 'estacion.gestionar', module: 'usuarios', scope: O, description: 'Registrar y revocar estaciones; desbloquear PIN' },
  // Sucursales y configuración
  { key: 'sucursal.gestionar', module: 'sucursales', scope: O, description: 'Crear y editar sucursales' },
  { key: 'ubicacion.gestionar', module: 'sucursales', scope: O, description: 'Crear y editar ubicaciones físicas' },
  { key: 'configuracion.gestionar', module: 'configuracion', scope: O, description: 'Cambiar la configuración de la organización' },
  // Catálogo
  { key: 'producto.ver', module: 'catalogo', scope: O, description: 'Buscar y ver productos' },
  { key: 'producto.crear', module: 'catalogo', scope: O, description: 'Dar de alta productos' },
  { key: 'producto.editar', module: 'catalogo', scope: O, description: 'Editar productos' },
  { key: 'atributo.gestionar', module: 'catalogo', scope: O, description: 'Definir atributos de producto' },
  { key: 'categoria.gestionar', module: 'catalogo', scope: O, description: 'Gestionar categorías' },
  { key: 'marca.gestionar', module: 'catalogo', scope: O, description: 'Gestionar marcas' },
  { key: 'vehiculo.gestionar', module: 'catalogo', scope: O, description: 'Gestionar vehículos' },
  { key: 'compatibilidad.gestionar', module: 'catalogo', scope: O, description: 'Gestionar compatibilidades producto–vehículo' },
  { key: 'equivalencia.gestionar', module: 'catalogo', scope: O, description: 'Gestionar equivalencias entre productos' },
  { key: 'importacion.ejecutar', module: 'catalogo', scope: O, description: 'Ejecutar importaciones masivas' },
  { key: 'importacion.revertir', module: 'catalogo', scope: O, description: 'Revertir un lote de importación aplicado' },
  // Costos y precios
  { key: 'producto.ver_costo', module: 'costos', scope: O, description: 'Ver costos de productos' },
  { key: 'margen.ver', module: 'costos', scope: O, description: 'Ver márgenes' },
  { key: 'precio.editar', module: 'costos', scope: O, description: 'Editar y aprobar precios y márgenes' },
  // Inventario
  { key: 'stock.ver', module: 'inventario', scope: S, description: 'Ver stock y ubicación en la sucursal' },
  { key: 'stock.ver_otras_sucursales', module: 'inventario', scope: S, description: 'Ver la cantidad en otras sucursales' },
  { key: 'stock.ver_ubicacion_otras', module: 'inventario', scope: S, description: 'Ver la ubicación en otras sucursales' },
  { key: 'stock.ajustar', module: 'inventario', scope: S, description: 'Registrar ajustes de stock' },
  { key: 'stock.ajuste.aprobar', module: 'inventario', scope: S, description: 'Aprobar ajustes de stock' },
  { key: 'conteo.gestionar', module: 'inventario', scope: S, description: 'Gestionar conteos físicos' },
  { key: 'incidencia.resolver', module: 'inventario', scope: S, description: 'Resolver incidencias de inventario' },
  { key: 'stock.reubicar', module: 'inventario', scope: S, description: 'Cambiar la ubicación de un producto' },
  // Transferencias
  { key: 'transferencia.ver', module: 'transferencias', scope: S, description: 'Ver las transferencias de la sucursal (como origen o destino)' },
  { key: 'transferencia.solicitar', module: 'transferencias', scope: S, description: 'Solicitar transferencias' },
  { key: 'transferencia.enviar', module: 'transferencias', scope: S, description: 'Enviar transferencias' },
  { key: 'transferencia.recibir', module: 'transferencias', scope: S, description: 'Recibir transferencias' },
  { key: 'transferencia.cancelar', module: 'transferencias', scope: S, description: 'Cancelar transferencias antes del envío' },
  { key: 'transferencia.resolver', module: 'transferencias', scope: S, description: 'Resolver la diferencia de una transferencia (reponer, dar de baja o reclamar)' },
  // Compras
  { key: 'proveedor.gestionar', module: 'compras', scope: O, description: 'Gestionar proveedores' },
  { key: 'tipo_cambio.gestionar', module: 'compras', scope: O, description: 'Registrar el tipo de cambio' },
  { key: 'compra.crear', module: 'compras', scope: O, description: 'Crear compras' },
  { key: 'compra.registrar_costo', module: 'compras', scope: O, description: 'Cargar costos de compra y adicionales' },
  { key: 'compra.confirmar', module: 'compras', scope: O, description: 'Confirmar compras' },
  { key: 'compra.anular', module: 'compras', scope: O, description: 'Anular compras' },
  { key: 'compra.recepcionar', module: 'compras', scope: S, description: 'Registrar cantidades recibidas y ubicación, sin ver costos' },
  // Ventas
  { key: 'venta.crear', module: 'ventas', scope: S, description: 'Registrar ventas y su número de factura física (una vez)' },
  { key: 'venta.descuento', module: 'ventas', scope: S, description: 'Aplicar descuentos' },
  { key: 'venta.bajo_margen', module: 'ventas', scope: S, description: 'Autorizar ventas bajo el margen mínimo' },
  { key: 'venta.anular', module: 'ventas', scope: S, description: 'Anular ventas' },
  { key: 'venta.devolver', module: 'ventas', scope: S, description: 'Registrar devoluciones' },
  { key: 'venta.factura_fisica.editar', module: 'ventas', scope: S, description: 'Cambiar un número de factura física ya registrado' },
  { key: 'caja.cerrar', module: 'ventas', scope: S, description: 'Registrar y corregir el cierre de caja del día' },
  // Clientes
  { key: 'cliente.gestionar', module: 'clientes', scope: O, description: 'Gestionar clientes' },
  // Auditoría y reportes
  { key: 'auditoria.ver', module: 'auditoria', scope: O, description: 'Ver la auditoría' },
  { key: 'auditoria.exportar', module: 'auditoria', scope: O, description: 'Exportar la auditoría' },
  { key: 'reporte.ver', module: 'reportes', scope: O, description: 'Ver reportes' },
] as const satisfies readonly PermissionDefinition[];

export type PermissionKey = (typeof PERMISSIONS)[number]['key'];

export const PERMISSION_KEYS: readonly PermissionKey[] = PERMISSIONS.map((p) => p.key);

// Rol del sistema: el nombre se puede editar, la clave no (ADR-006 §2).
export const ADMIN_ROLE_KEY = 'ADMIN';

// Roles por defecto (ADR-006 §5). Vendedor y Almacenista son provisionales hasta E-28 y el admin
// los puede editar. Admin recibe siempre el catálogo completo.
//
// Un rol de sucursal no otorga permisos de organización (ADR-006 §4). Hasta el 2026-11-19, Vendedor
// y Almacenista traían producto.ver (y Vendedor, cliente.gestionar), que son de organización, y no
// podían usarlos. Ahora esos permisos van en dos roles de organización que acompañan a los de
// sucursal: "Consulta de catálogo" a los dos y "Clientes" al Vendedor. Lo que cada uno puede hacer es
// lo aprobado en B6-21; solo cambia por qué rol llega cada permiso.
export const DEFAULT_ROLE_PERMISSIONS = {
  seller: ['stock.ver', 'stock.ver_otras_sucursales', 'venta.crear'],
  warehouse: ['stock.ver', 'stock.ver_otras_sucursales', 'stock.reubicar', 'compra.recepcionar'],
  catalogViewer: ['producto.ver'],
  // [SUPUESTO] ADR-006: los documentos no dicen si el vendedor gestiona clientes.
  customers: ['cliente.gestionar'],
} as const satisfies Record<string, readonly PermissionKey[]>;

export const SELLER_ROLE_NAME = 'Vendedor';
export const WAREHOUSE_ROLE_NAME = 'Almacenista';
export const CATALOG_VIEWER_ROLE_NAME = 'Consulta de catálogo';
export const CUSTOMERS_ROLE_NAME = 'Clientes';

// Los roles con los que nace cada organización (migraciones 0012 y 0017, create-admin, seed).
export const PROVISIONAL_ROLES = [
  {
    name: SELLER_ROLE_NAME,
    description: 'Provisional hasta confirmar E-28.',
    scope: 'BRANCH',
    permissions: DEFAULT_ROLE_PERMISSIONS.seller,
  },
  {
    name: WAREHOUSE_ROLE_NAME,
    description: 'Provisional hasta confirmar E-28.',
    scope: 'BRANCH',
    permissions: DEFAULT_ROLE_PERMISSIONS.warehouse,
  },
  {
    name: CATALOG_VIEWER_ROLE_NAME,
    description: 'Provisional: ver el catálogo. Acompaña a Vendedor y Almacenista.',
    scope: 'ORGANIZATION',
    permissions: DEFAULT_ROLE_PERMISSIONS.catalogViewer,
  },
  {
    name: CUSTOMERS_ROLE_NAME,
    description: 'Provisional: gestionar clientes. Acompaña al Vendedor.',
    scope: 'ORGANIZATION',
    permissions: DEFAULT_ROLE_PERMISSIONS.customers,
  },
] as const;

/** Roles de organización que se asignan junto con cada rol provisional de sucursal. */
export const PROVISIONAL_COMPANION_ROLES: Readonly<Record<string, readonly string[]>> = {
  [SELLER_ROLE_NAME]: [CATALOG_VIEWER_ROLE_NAME, CUSTOMERS_ROLE_NAME],
  [WAREHOUSE_ROLE_NAME]: [CATALOG_VIEWER_ROLE_NAME],
};
