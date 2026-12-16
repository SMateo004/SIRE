import { REASON_MIN_LENGTH } from '@sisrep/shared';

// Glosario de la interfaz: una palabra por concepto y los textos de las pantallas que ya siguen el
// patrón común (docs/informes/ux-antes.md). Los textos nuevos o cambiados se escriben aquí, no en la
// pantalla. Los mensajes siguen un molde: qué pasó, por qué (si no es obvio) y qué hacer.
//
// Palabras elegidas (y las que dejan de usarse en pantalla):
// - «Ubicación» (no «zona»): el lugar físico del repuesto en la sucursal (D-07).
// - «Repuesto»: lo que se busca, vende y compra. «Producto» queda para el catálogo del admin.
// - «Prorrateo» y «SKU» se quedan porque son las palabras del pedido del dueño (alta guiada), pero
//   nunca solos: siempre con lo que significan al lado («flete, aduana y otros repartidos entre las
//   unidades», «código interno»).
// - «Historial de movimientos» (no «kardex»).

/** Palabras que no deben volver a aparecer en los textos del glosario (lo revisa glossary.test.ts). */
export const RETIRED_WORDS = ['zona', 'kardex', 'estimado'] as const;

export const SHORTCUTS = {
  bar: 'Atajos del teclado',
  /** Atajos de todo el mostrador: abren la pantalla desde cualquier otra. */
  nav: { '/venta': 'F2', '/buscar': 'F3', '/cotizacion': 'F4' },
  addPart: { keys: 'Enter', action: 'agrega el repuesto' },
  charge: { keys: 'F9', action: 'cobra' },
  saveQuote: { keys: 'F9', action: 'guarda la cotización' },
  search: { keys: 'Enter', action: 'busca' },
  clear: { keys: 'Esc', action: 'limpia la búsqueda' },
  move: { keys: '↑ ↓', action: 'recorre las sugerencias' },
} as const;

/** Estado del sistema en Inicio (OLEADA 5): solo para el administrador. */
export const SYSTEM_STATUS = {
  title: 'Estado del sistema',
  loadFailed: 'No se pudo leer el estado del sistema.',
  backupStale: (hours: number) =>
    `El último respaldo tiene más de ${hours} horas. Revisa que la tarea de respaldos esté corriendo.`,
  backupMissing: 'No hay ningún respaldo en la carpeta. Corre un respaldo ahora.',
  backupUnconfigured:
    'El servidor no sabe dónde están los respaldos (falta BACKUP_DIR): aquí no se puede vigilar si se están haciendo.',
  verificationFailed:
    'La última verificación semanal FALLÓ: no está comprobado que el respaldo se pueda restaurar. Revisa verificacion.log y vuelve a correrla.',
  verificationStale: (days: number) =>
    `La última verificación semanal tiene más de ${days} días. Revisa que la tarea semanal esté corriendo.`,
  rows: {
    backup: 'Último respaldo',
    verification: 'Última verificación semanal',
    errors: 'Errores en las últimas 24 horas',
  },
  backup: {
    ok: (age: string) => `Hace ${age}`,
    stale: (age: string) => `Hace ${age}: demasiado viejo`,
    missing: 'Ninguno',
    unconfigured: 'Sin configurar en el servidor',
  },
  verification: {
    ok: (when: string) => `Bien, el ${when}`,
    failed: (when: string) => `Falló, el ${when}`,
    stale: (when: string) => `Bien, pero vieja: el ${when}`,
    missing: 'Todavía no se hizo',
    unconfigured: 'Sin configurar en el servidor',
  },
  errors: {
    ok: 'Ninguno',
    attention: (n: number) => (n === 1 ? '1 error del servidor' : `${n} errores del servidor`),
    unconfigured: 'Sin configurar en el servidor',
  },
  hours: (h: number) =>
    h < 1 ? 'menos de 1 hora' : h < 48 ? `${Math.floor(h)} h` : `${Math.floor(h / 24)} días`,
} as const;

export const HOME = {
  title: 'Inicio',
  signedInAs: 'Sesión iniciada como',
  tasks: '¿Qué vas a hacer?',
  pending: 'Pendientes de hoy',
  nothingPending: 'Nada pendiente por ahora.',
  openQuotes: (n: number) =>
    n === 1 ? '1 cotización abierta en la sucursal' : `${n} cotizaciones abiertas en la sucursal`,
  cashOpen: (branch: string) => `La caja de hoy en ${branch} no está cerrada`,
  askForReturns:
    'Para devolver o anular una venta, pide a un administrador: tu usuario no tiene ese permiso.',
  noBranch: 'Elige la sucursal activa (arriba) para ver los pendientes de la sucursal.',
  loadFailed: 'No se pudieron cargar los pendientes. El resto de la pantalla sigue funcionando.',
  /** Las tareas, en el orden en que se muestran. El texto es la acción, no el nombre de la pantalla. */
  task: {
    '/venta': 'Vender',
    '/buscar': 'Buscar un repuesto',
    '/cotizacion': 'Cotizar',
    '/productos': 'Agregar o editar un producto',
    '/compra': 'Cargar una compra',
    '/transferencias': 'Pedir, enviar o recibir mercadería',
    '/importacion': 'Importar un Excel',
    '/caja': 'Cerrar la caja de hoy',
    '/ventas': 'Anular o devolver',
    '/stock': 'Ver el stock',
    '/configuracion': 'Configurar márgenes e impuestos',
    '/usuarios': 'Crear usuarios y darles acceso',
    '/roles': 'Ver y cambiar qué puede hacer cada rol',
    '/auditoria': 'Ver quién hizo qué y cuándo',
    '/atributos': 'Definir las características de los repuestos',
  },
} as const;

export const EMPTY = {
  search: {
    title: (q: string) => `No hay repuestos para «${q}».`,
    hint: 'Prueba con menos palabras, con el código sin guiones o con el vehículo y el repuesto, por ejemplo «corolla 2010 filtro aceite».',
  },
  searchStart: {
    title: 'Escribe un código, un nombre o un vehículo.',
    hint: 'Sirven el código interno, el OEM o el del proveedor, con o sin espacios y guiones.',
  },
  sale: {
    title: 'Todavía no hay repuestos en esta venta.',
    hint: 'Así se arma sin tocar el mouse:',
    steps: [
      'Escribe el código, el OEM o el nombre en «Agregar repuesto» y pulsa Enter.',
      'Elige con ↑ ↓ y pulsa Enter otra vez para agregarlo.',
      'Ajusta la cantidad y cobra con F9.',
    ],
  },
  quote: {
    title: 'Todavía no hay repuestos en esta cotización.',
    hint: 'Agrega los repuestos como en una venta (Enter busca, Enter agrega) y guárdala con F9: queda lista para imprimir.',
  },
  transfers: {
    title: 'Todavía no hay transferencias.',
    hint: 'Cuando una sucursal pide mercadería a otra, el pedido aparece aquí con su estado. Para pedir la primera, pulsa «Solicitar transferencia».',
  },
  transfersFiltered: {
    title: 'No hay transferencias con esos filtros.',
    hint: 'Quita algún filtro o cambia la sucursal para ver más.',
  },
  transferLines: {
    title: 'El pedido todavía no tiene repuestos.',
    hint: 'Busca cada repuesto que necesitas y escribe cuántas unidades pides. La sucursal de origen puede enviar menos de lo pedido, nunca más.',
  },
  purchase: {
    title: 'La compra todavía no tiene repuestos.',
    hint: 'Busca cada repuesto que llegó, escribe la cantidad y el costo, y al final agrega el flete o la aduana.',
  },
} as const;

export const SEARCH = {
  field: 'Buscar por código, nombre o vehículo',
  clear: 'Limpiar',
  equivalentTypes: {
    IDENTICAL: 'Idéntico al buscado',
    ALTERNATIVE: 'Alternativo al buscado',
  },
  equivalentsTitle: 'Equivalentes con stock',
  filtersTitle: 'Filtrar por',
  clearFilters: 'Quitar filtros',
  yes: 'Sí',
  no: 'No',
  /** Tarjeta de un producto del que no quedó registro de quién lo dio de alta. */
  unknownCreator: 'sin registro de quién',
} as const;

export const PRODUCT = {
  sku: 'Código interno (SKU; vacío: lo genera el sistema)',
  internalCode: 'Código interno (SKU)',
  chooseLocation: 'Elige una ubicación',
  attributes: 'Características',
  yes: 'Sí',
  no: 'No',
  noAttributeValue: 'Sin valor',
  locationOption: (code: string, products: number) =>
    `${code} (${products} ${products === 1 ? 'producto' : 'productos'})`,
  newLocation: 'Ubicación nueva…',
  newLocationCode: 'Código de la ubicación nueva',
  discontinueTitle: (name: string) => `¿Descontinuar ${name}?`,
  discontinueBody:
    'Un producto descontinuado no se puede vender: no entra en ventas ni cotizaciones. Su stock y su historial no cambian, y se puede volver a «Activo» desde esta misma pantalla.',
  discontinueLabel: 'Sí, descontinuar',
  newLocationCodeIn: (branch: string) => `Código de la ubicación nueva en ${branch}`,
  locationHelp:
    'La ubicación se elige de las que ya tiene la sucursal. «Ubicación nueva…» la crea al guardar: úsala solo si el estante todavía no está en la lista.',
  unitCost: 'Costo unitario',
  unitCostLine: (cost: string) => `Costo unitario = compra + prorrateo = ${cost}`,
  unitCostDetail: (p: {
    purchase: string;
    freight: string;
    customs: string;
    other: string;
    extras: string;
    quantity: string;
  }) =>
    `Compra ${p.purchase} + prorrateo: flete ${p.freight} + aduana ${p.customs} + otros ${p.other} = ${p.extras}, repartidos entre ${p.quantity} u.`,
  unitCostHint:
    'Escribe el precio de compra y la cantidad: el flete, la aduana y los otros costos se reparten entre las unidades, como en una compra.',
  locationsHelp:
    'Una ubicación por sucursal: elige una de la lista o «Ubicación nueva…». Para cambiar una ya asignada usa «Cambiar ubicación»: pide motivo y, si hay stock, queda en el historial de movimientos.',
  relocate: (branch: string) => `Cambiar ubicación en ${branch}`,
  relocateTo: (branch: string) => `Ubicación nueva en ${branch}`,
  relocateMissing:
    'Falta la ubicación nueva o el motivo: escribe los dos (el motivo, 3 letras o más).',
  relocatedMoved: (n: string) =>
    ` Se movieron ${n} unidades; queda en el historial de movimientos.`,
  relocatedEmpty: ' No tenía stock: solo cambió la ubicación.',
  currentPrice: (price: string) => `Precio vigente: ${price}.`,
} as const;

/** Cambio de precio (F13) con el margen a la vista (decisión del 2026-12-03: avisa y pide confirmar). */
export const PRICE = {
  title: 'Precio de venta',
  none: 'Sin precio aprobado: el producto no se puede vender.',
  field: 'Precio nuevo (Bs)',
  fieldError: 'Escribe un precio mayor que 0, con hasta 4 decimales (sirven la coma o el punto).',
  reason: 'Motivo del precio (opcional)',
  submit: 'Aprobar precio',
  marginsTitle: 'Margen con este precio',
  noCost:
    'El producto todavía no tiene costo en ninguna sucursal: el margen se calcula cuando entre stock con costo.',
  branchLine: (p: {
    branch: string;
    cost?: string | undefined;
    margin?: string | undefined;
    minimum?: string | undefined;
  }) =>
    [
      p.branch,
      p.cost && `costo ${p.cost}`,
      p.margin && `margen ${p.margin}`,
      p.minimum && `mínimo ${p.minimum}`,
    ]
      .filter(Boolean)
      .join(' · '),
  belowTag: 'bajo el mínimo',
  belowNotice: (branches: string) =>
    `Con este precio el margen queda bajo el mínimo en ${branches}. Puedes aprobarlo igual: se te pedirá confirmar y queda en la auditoría.`,
  confirmTitle: '¿Aprobar un precio bajo el margen mínimo?',
  confirmBody: (price: string, branches: string) =>
    `El precio ${price} deja el margen bajo el mínimo en ${branches}. La aprobación queda registrada con tu usuario en la auditoría.`,
  confirmLabel: 'Sí, aprobar igual',
  loadFailed: 'No se pudo cargar el precio vigente.',
  saveFailed: 'No se pudo aprobar el precio.',
  previewFailed: 'No se pudo calcular el margen. Puedes aprobar el precio igual.',
} as const;

export const PURCHASE = {
  entersIn: (branch: string) => `La mercadería entra en ${branch}.`,
  locationColumn: 'Ubicación',
  realCostColumn: 'Costo real por unidad',
  fillLine: 'Completa cantidad y costo',
  missingIntro: 'Para registrar la compra falta:',
  missingLines: 'Al menos un repuesto',
  missingLine: (name: string) => `Cantidad y costo unitario de ${name}`,
  missingExtra: (n: number) => `Importe del costo adicional ${n}`,
  keepLocation: 'La que ya tiene',
  confirmTitle: '¿Registrar la compra?',
  confirmBody: (lines: number, units: number, branch: string) =>
    `Entran ${units} ${units === 1 ? 'unidad' : 'unidades'} de ${lines} ${lines === 1 ? 'repuesto' : 'repuestos'} en ${branch}, con su costo real. Una compra registrada no se puede anular.`,
  confirmLabel: 'Sí, registrar',
  margin: {
    checking: 'Revisando el margen…',
    wouldBeBelow: 'Con esta compra el precio vigente quedaría bajo el margen mínimo:',
    isBelow: 'El precio vigente quedó bajo el margen mínimo:',
    line: (name: string, price: string, margin: string, level: string, minimum: string) =>
      `${name}: con el precio de ${price} el margen queda en ${margin} (mínimo ${level}: ${minimum}).`,
    level: { PRODUCT: 'propio', CATEGORY: 'de la categoría', GLOBAL: 'global' } as const,
    advice: 'La compra no se bloquea: revisa el precio en Productos.',
    previewFailed: 'No se pudo revisar el margen antes de registrar.',
    unchecked: 'No se pudo revisar el margen: revisa en Productos los precios de lo que compraste.',
  },
} as const;

/**
 * Transferencias entre sucursales (OLEADA 2). Palabras: «en tránsito» = lo enviado y aún no recibido
 * (no se vende ni cuenta en ninguna sucursal); «diferencia» = lo enviado que no llegó, que queda en
 * tránsito con su motivo hasta que el administrador lo resuelva.
 */
const transferNumber = (n: number): string => `T-${String(n).padStart(4, '0')}`;

export const TRANSFER = {
  title: 'Transferencias entre sucursales',
  newButton: 'Solicitar transferencia',
  back: 'Volver a la lista',
  open: 'Abrir',
  number: transferNumber,
  status: {
    REQUESTED: 'Solicitada',
    SENT: 'Enviada, en tránsito',
    RECEIVED: 'Recibida',
    PARTIALLY_RECEIVED: 'Recibida con diferencia',
    CANCELLED: 'Cancelada',
  } as const,
  filters: {
    status: 'Estado',
    allStatuses: 'Todos los estados',
    branch: 'Sucursal',
    allBranches: 'Todas mis sucursales',
    direction: 'Sentido',
    anyDirection: 'Llegan y salen',
    incoming: 'Llegan a la sucursal',
    outgoing: 'Salen de la sucursal',
    pendingOnly: 'Solo con diferencia pendiente',
  },
  columns: {
    number: 'N.º',
    route: 'De → a',
    status: 'Estado',
    date: 'Pedida',
    lines: 'Repuestos',
    actions: 'Acciones',
  },
  more: 'Ver más',
  loadFailed: 'No se pudieron cargar las transferencias. Revisa la conexión y vuelve a intentarlo.',
  route: (origin: string, destination: string) => `${origin} → ${destination}`,
  noPermissionToRequest:
    'Tu usuario no puede solicitar transferencias en esta sucursal. Pídele al administrador el permiso «Solicitar transferencias».',
  noActiveBranch: 'Elige la sucursal activa (arriba): el pedido se hace para esa sucursal.',
  // Solicitar
  requestTitle: 'Solicitar transferencia',
  requestFor: (branch: string) => `Pides mercadería para ${branch} (la sucursal activa).`,
  origin: 'Se la pides a',
  chooseOrigin: 'Elige la sucursal de origen',
  pickPart: 'Agregar repuesto al pedido',
  note: 'Nota para el origen (opcional)',
  quantityOf: (name: string) => `Cantidad de ${name}`,
  missingIntro: 'Para solicitar la transferencia falta:',
  missingOrigin: 'La sucursal de origen',
  missingLines: 'Al menos un repuesto',
  missingQuantity: (name: string) => `Una cantidad entera mayor que 0 de ${name}`,
  confirmRequestTitle: '¿Solicitar la transferencia?',
  confirmRequestBody: (units: number, lines: number, origin: string, destination: string) =>
    `Pides ${units} ${units === 1 ? 'unidad' : 'unidades'} de ${lines} ${lines === 1 ? 'repuesto' : 'repuestos'} a ${origin} para ${destination}. Hasta que ${origin} la envíe no se mueve ningún stock, y puedes cancelarla con un motivo.`,
  confirmRequestLabel: 'Sí, solicitar',
  requestFailed: 'No se pudo solicitar la transferencia.',
  // Detalle
  line: {
    name: 'Repuesto',
    requested: 'Pedido',
    sent: 'Enviado',
    received: 'Recibido',
    difference: 'Diferencia',
    location: 'Ubicación',
    unitCost: 'Costo unitario',
    lineCost: 'Costo de la línea',
  },
  totalCost: (amount: string) => `Costo total enviado: ${amount}`,
  history: {
    requested: (who: string, when: string) => `Pedida por ${who} el ${when}`,
    sent: (who: string, when: string) => `Enviada por ${who} el ${when}`,
    received: (who: string, when: string) => `Recibida por ${who} el ${when}`,
    cancelled: (who: string, when: string, reason: string) =>
      `Cancelada por ${who} el ${when}. Motivo: ${reason}`,
  },
  inTransit:
    'Mientras está en tránsito, la mercadería no se puede vender ni cuenta en el stock de ninguna sucursal.',
  pendingDifference: (units: string, name: string, branch: string, reason: string) =>
    `Faltan ${units} ${units === '1' ? 'unidad' : 'unidades'} de ${name}: siguen en tránsito hacia ${branch}. Motivo: ${reason}.`,
  // Resolver la diferencia (OLEADA 3)
  resolveTitle: 'Resolver la diferencia',
  resolveHelp:
    'Reponer devuelve las unidades al origen; dar de baja registra la pérdida al costo del envío y las saca del tránsito; reclamar deja la nota y la diferencia sigue pendiente.',
  resolveLine: 'Línea',
  resolveLineOption: (name: string, units: string) => `${name} · pendientes ${units}`,
  resolveAction: 'Qué se hace',
  resolveActions: {
    REPLENISH: 'Reponer al origen',
    WRITE_OFF: 'Dar de baja (pérdida)',
    CLAIM: 'Reclamar (queda pendiente)',
  },
  resolveQuantity: 'Unidades',
  resolveReason: 'Motivo o nota (obligatorio)',
  resolveButton: 'Registrar resolución',
  resolveInvalid: (pending: string) =>
    `Las unidades tienen que ser un entero entre 1 y ${pending}.`,
  resolveNeedsReason: 'Escribe el motivo o la nota (3 letras o más).',
  resolveFailed: 'No se pudo registrar la resolución.',
  resolveDone: 'Resolución registrada.',
  confirmResolveTitle: (n: number) => `Resolver la diferencia de ${transferNumber(n)}`,
  confirmResolveLabel: 'Registrar',
  confirmResolveBody: (action: string, units: string, name: string) =>
    `${action}: ${units} de ${name}. Queda en el historial y no se puede deshacer; un error se corrige con otra resolución.`,
  resolutionsTitle: 'Resoluciones de la diferencia',
  resolutionRow: (action: string, units: string, who: string, when: string, reason: string) =>
    `${action} · ${units} · ${who} el ${when} · Motivo: ${reason}`,
  resolutionLoss: (value: string) => `Pérdida al costo: Bs ${value}`,
  differenceResolved: 'Diferencia resuelta',
  loadOneFailed: 'No se pudo cargar la transferencia.',
  // Enviar
  sendTitle: 'Enviar',
  sendHelp:
    'Escribe cuántas unidades de cada repuesto envías. Puedes enviar menos de lo pedido, nunca más. Salen de tu sucursal al costo promedio y quedan en tránsito.',
  sendQuantity: (name: string) => `Cantidad que envías de ${name}`,
  sendButton: 'Enviar mercadería',
  sendInvalid: (name: string, max: string) =>
    `La cantidad de ${name} tiene que ser un entero entre 1 y ${max}.`,
  confirmSendTitle: (n: number) => `¿Enviar la transferencia ${transferNumber(n)}?`,
  confirmSendBody: (units: number, origin: string, destination: string) =>
    `Salen ${units} ${units === 1 ? 'unidad' : 'unidades'} de ${origin} y quedan en tránsito hacia ${destination}. Un envío no se puede cancelar: si algo no llega, se registra como diferencia al recibir.`,
  confirmSendLabel: 'Sí, enviar',
  sendFailed: 'No se pudo enviar la transferencia.',
  // Recibir
  receiveTitle: 'Recibir',
  receiveHelp:
    'Escribe cuántas unidades llegaron de cada repuesto. Si llegó menos de lo enviado, explica por qué: lo que falta queda en tránsito como diferencia pendiente. Si el repuesto no tiene ubicación en esta sucursal, elígela.',
  receiveQuantity: (name: string) => `Cantidad recibida de ${name}`,
  receiveLocation: (name: string) => `Ubicación de ${name}`,
  keepLocation: 'La que ya tiene',
  differenceReason: (name: string) => `Motivo de la diferencia de ${name}`,
  receiveButton: 'Recibir mercadería',
  receiveInvalid: (name: string, max: string) =>
    `La cantidad recibida de ${name} tiene que ser un entero entre 0 y ${max}.`,
  receiveNeedsReason: (name: string) => `Escribe por qué llegó menos de ${name}.`,
  confirmReceiveTitle: (n: number) => `¿Recibir la transferencia ${transferNumber(n)}?`,
  confirmReceiveBody: (units: number, missing: number, destination: string) =>
    `Entran ${units} ${units === 1 ? 'unidad' : 'unidades'} en ${destination}, con el costo con que salieron.` +
    (missing > 0
      ? ` Faltan ${missing}: quedan en tránsito como diferencia pendiente. La recepción no se puede deshacer.`
      : ' La recepción no se puede deshacer.'),
  confirmReceiveLabel: 'Sí, recibir',
  receiveFailed: 'No se pudo recibir la transferencia.',
  // Cancelar
  cancelTitle: 'Cancelar el pedido',
  cancelReason: 'Motivo de la cancelación',
  cancelButton: 'Cancelar transferencia',
  cancelNeedsReason: 'Escribe por qué se cancela.',
  confirmCancelTitle: (n: number) => `¿Cancelar la transferencia ${transferNumber(n)}?`,
  confirmCancelBody:
    'El pedido queda cancelado con tu motivo y no mueve stock. Solo se puede cancelar antes del envío.',
  confirmCancelLabel: 'Sí, cancelar',
  cancelFailed: 'No se pudo cancelar la transferencia.',
} as const;

export const IMPORT = {
  applyConfirmTitle: '¿Aplicar el lote?',
  applyConfirmBody: (products: number, units: number) =>
    `Se crean ${products} ${products === 1 ? 'producto' : 'productos'} sin precio aprobado y entran ${units} ${units === 1 ? 'unidad' : 'unidades'} de stock inicial. Se puede revertir el lote mientras sus productos no se vendan ni se muevan.`,
  applyConfirmLabel: 'Sí, aplicar',
  /**
   * Columna de una incidencia, con el encabezado del Excel (columns.ts de la API). Las de la hoja
   * Compatibilidad dicen la hoja: la fila de una y otra hoja se numera igual.
   */
  columns: {
    internalCode: 'Código interno',
    oem: 'OEM',
    supplierCode: 'Proveedor',
    name: 'Nombre',
    brand: 'Marca',
    category: 'Categoría',
    vehicles: 'Vehículos compatibles',
    location: 'Ubicación',
    quantity: 'Cantidad',
    unitCost: 'Costo unitario de compra',
    currency: 'Moneda',
    notes: 'Notas',
    productCode: 'Compatibilidad: Código del producto',
    vehicleBrand: 'Compatibilidad: Marca del vehículo',
    model: 'Compatibilidad: Modelo',
    yearFrom: 'Compatibilidad: Año desde',
    yearTo: 'Compatibilidad: Año hasta',
  } as Record<string, string>,
  acceptAllLocations: 'Aceptar todas las ubicaciones',
  checkAll: 'Marcar todas',
} as const;

export const CASH = {
  confirmCloseTitle: (date: string) =>
    `¿Cerrar la caja del ${date.split('-').reverse().join('/')}?`,
  confirmCorrectionTitle: '¿Registrar la corrección del cierre?',
  confirmSummary: (counted: string, expected: string, difference: string) =>
    `Contado ${counted}, esperado ${expected}, diferencia ${difference}. El cierre no se edita: si hay un error, se corrige con otro cierre.`,
  confirmCloseLabel: 'Sí, cerrar caja',
  confirmCorrectionLabel: 'Sí, registrar corrección',
  show: 'Ver reporte',
  readOnly: 'El reporte solo lee. El cierre de caja se registra aparte y no se puede editar.',
  expected: (amount: string) => `Efectivo esperado en caja: ${amount}`,
  refundsHelp: 'Solo las devoluciones reintegradas en efectivo se restan del efectivo esperado.',
  noSales: {
    title: 'No hubo ventas ese día.',
    hint: 'Las ventas aparecen aquí al cobrarlas. Para ver otro día, cambia la fecha y pulsa «Ver reporte».',
  },
  counted: 'Efectivo contado (Bs)',
  reason: 'Motivo del cierre (obligatorio si hay diferencia)',
  difference: (amount: string) => `Diferencia con lo esperado: ${amount}.`,
  missingCounted: 'Escribe el efectivo contado, con hasta 2 decimales.',
  missingReason: 'Hay diferencia: escribe el motivo.',
  missingCorrection: 'Escribe por qué se corrige el cierre.',
  closeFailed: 'No se pudo cerrar la caja.',
  loadFailed: 'No se pudo cargar el reporte.',
} as const;

export const SALE = {
  total: 'Total',
} as const;

/** Reglas comunes (PLAN.md §1, 2026-12-03): los mismos valores que la API, de @sisrep/shared. */
export const RULES = {
  reasonTooShort: (what: string) => `Escribe el motivo ${what}: ${REASON_MIN_LENGTH} letras o más.`,
  costNotPositive: (name: string) =>
    `El costo unitario de ${name} tiene que ser mayor que 0: sin costo no se calcula el costo real ni el margen.`,
} as const;

export const ERRORS = {
  /** Fallo de red o respuesta inesperada: qué pasó y qué hacer. */
  generic: (what: string) => `No se pudo ${what}. Revisa la conexión y vuelve a intentarlo.`,
} as const;

/**
 * Usuarios y roles (OLEADA 3). Solo el administrador. «Contraseña temporal»: la que se entrega en persona
 * y se cambia al entrar; se muestra una sola vez.
 */
export const USERS = {
  title: 'Usuarios',
  table: 'Personas con acceso al sistema',
  loadFailed: 'No se pudieron cargar los usuarios. Revisa la conexión y vuelve a intentarlo.',
  newButton: 'Crear usuario',
  manage: (name: string) => `Administrar a ${name}`,
  manageButton: 'Administrar',
  close: 'Cerrar',
  columns: {
    user: 'Usuario',
    name: 'Nombre',
    status: 'Estado',
    roles: 'Roles',
    actions: 'Acciones',
  },
  status: {
    PENDING_PASSWORD_CHANGE: 'Debe cambiar su contraseña',
    ACTIVE: 'Activo',
    DISABLED: 'Desactivado',
  },
  you: '(tú)',
  noRoles: 'Sin roles',
  roleAt: (role: string, branch: string | null) => (branch ? `${role} en ${branch}` : role),
  // Alta
  createTitle: 'Crear usuario',
  username: 'Usuario (3 a 32 letras, números, punto, guion)',
  fullName: 'Nombre completo',
  role: 'Rol',
  branch: 'Sucursal',
  pickRole: 'Elige un rol',
  pickBranch: 'Elige una sucursal',
  adminByConsole:
    'El rol de administrador solo se da desde el servidor, con el comando create-user.',
  createMissing: 'Para crear el usuario falta:',
  missingUsername: 'El usuario (3 a 32 letras, números, punto, guion o guion bajo).',
  missingName: 'El nombre completo.',
  missingRole: 'El rol.',
  missingBranch: 'La sucursal: ese rol es de sucursal.',
  createButton: 'Crear',
  createFailed: 'No se pudo crear el usuario.',
  // Contraseña temporal, una sola vez
  temporaryTitle: 'Contraseña temporal',
  temporaryFor: (user: string) => `Contraseña temporal de ${user}`,
  temporaryWarning:
    'Se muestra una sola vez: no se puede volver a ver. Entrégala en persona o por un canal cifrado, nunca por chat. Tendrá que cambiarla al entrar.',
  temporaryExpires: (when: string) => `Vence el ${when}.`,
  temporaryDone: 'Ya la anoté',
  // Acciones
  deactivate: 'Desactivar',
  reactivate: 'Reactivar',
  resetPassword: 'Resetear contraseña',
  resetMfa: 'Resetear verificación en dos pasos',
  deactivateTitle: (name: string) => `Desactivar a ${name}`,
  deactivateHelp:
    'No podrá entrar y se cierran sus sesiones. Se puede reactivar después. Nadie puede desactivarse a sí mismo ni dejar a la tienda sin administrador.',
  deactivateReason: 'Motivo (obligatorio)',
  deactivateNeedsReason: 'Escribe el motivo (3 letras o más).',
  deactivateFailed: 'No se pudo desactivar al usuario.',
  reactivateTitle: (name: string) => `¿Reactivar a ${name}?`,
  reactivateBody:
    'Vuelve con una contraseña temporal nueva, que verás una sola vez. La anterior ya no sirve.',
  reactivateConfirm: 'Sí, reactivar',
  reactivateFailed: 'No se pudo reactivar al usuario.',
  resetPasswordTitle: (name: string) => `Resetear la contraseña de ${name}`,
  resetPasswordHelp:
    'Se cierran sus sesiones y recibe una contraseña temporal. Antes, confirma con tu propia contraseña. Verifica por otro canal que de verdad lo pidió quien dice ser.',
  resetPasswordHelpPlatform:
    'Se cierran sus sesiones y recibe una contraseña temporal. Verifica por otro canal que de verdad lo pidió quien dice ser.',
  actorPassword: 'Tu contraseña',
  resetPasswordNeeds: 'Escribe tu contraseña.',
  resetPasswordConfirm: 'Resetear',
  resetPasswordFailed: 'No se pudo resetear la contraseña.',
  resetMfaTitle: (name: string) => `¿Quitar la verificación en dos pasos de ${name}?`,
  resetMfaBody:
    'Se borra su aplicación de autenticación y sus códigos de recuperación y se cierran sus sesiones. Tendrá que activarla de nuevo; si es administrador, también hace falta resetear su contraseña.',
  resetMfaConfirm: 'Sí, quitar',
  resetMfaFailed: 'No se pudo quitar la verificación en dos pasos.',
  resetMfaDone: 'Verificación en dos pasos borrada.',
  // Roles del usuario
  assignTitle: 'Asignar un rol',
  assignButton: 'Asignar',
  assignFailed: 'No se pudo asignar el rol.',
  removeRole: (role: string) => `Quitar el rol ${role}`,
  removeRoleFailed: 'No se pudo quitar el rol.',
  assignReason: 'Motivo de la asignación (obligatorio)',
  assignNeedsReason: `Escribe el motivo de la asignación: ${REASON_MIN_LENGTH} letras o más.`,
  removeRoleTitle: (role: string, who: string) => `¿Quitar el rol ${role} a ${who}?`,
  removeRoleHelp:
    'Quitar un rol cambia lo que esta persona puede hacer. Queda en la auditoría con tu nombre y el motivo.',
  removeRoleReason: 'Motivo de quitar el rol (obligatorio)',
  removeRoleConfirm: 'Sí, quitar el rol',
  cannotSelf: 'No puedes desactivarte a ti mismo ni quitarte el rol de administrador.',
  lastAdmin: 'Es el único administrador que puede entrar: no se puede desactivar ni degradar.',
  empty: { title: 'Todavía no hay usuarios.', hint: 'Crea el primero con «Crear usuario».' },
} as const;

/** Roles y permisos (OLEADA 3): matriz editable, con el rol de administrador bloqueado. */
export const ROLES = {
  title: 'Roles y permisos',
  help: 'Cada columna es un rol. El rol de administrador tiene todo y no se edita aquí. Un cambio vale para todos los usuarios con ese rol y se aplica en su próxima acción.',
  loadFailed: 'No se pudieron cargar los roles. Revisa la conexión y vuelve a intentarlo.',
  matrix: 'Permisos por rol',
  permission: 'Permiso',
  locked: 'Bloqueado',
  provisional: 'Sin confirmar por el dueño',
  users: (n: number) => (n === 1 ? '1 usuario' : `${n} usuarios`),
  branchOnly: 'Este rol es de sucursal: no puede dar permisos de toda la organización.',
  orgPermission: 'De toda la organización',
  branchPermission: 'Por sucursal',
  has: (role: string, permission: string) => `${role}: ${permission}`,
  edit: (role: string) => `Editar permisos de ${role}`,
  save: 'Guardar cambios',
  discard: 'Descartar',
  reason: 'Motivo del cambio (obligatorio)',
  needsReason: 'Escribe el motivo (3 letras o más).',
  changes: (added: number, removed: number) => `Se agregan ${added} y se quitan ${removed}.`,
  noChanges: 'Sin cambios todavía.',
  saveFailed: 'No se pudieron guardar los permisos.',
  saved: 'Permisos guardados.',
  confirmTitle: (role: string) => `¿Guardar los permisos de ${role}?`,
  confirmBody: (users: string, added: number, removed: number) =>
    `Afecta a ${users}. Se agregan ${added} y se quitan ${removed}. Queda en la auditoría con tu motivo.`,
  confirmLabel: 'Sí, guardar',
} as const;

/** Auditoría (OLEADA 3): quién hizo qué y cuándo. Nunca muestra costos, márgenes ni secretos. */
export const AUDIT = {
  title: 'Auditoría',
  table: 'Eventos registrados',
  help: 'Quién hizo qué y cuándo, lo más nuevo primero. Por seguridad aquí no se muestran costos, márgenes ni claves.',
  loadFailed: 'No se pudo cargar la auditoría. Revisa la conexión y vuelve a intentarlo.',
  filters: {
    actor: 'Usuario',
    anyActor: 'Todos',
    action: 'Acción',
    anyAction: 'Todas',
    entity: 'Entidad',
    anyEntity: 'Todas',
    entityId: 'Identificador de la entidad',
    from: 'Desde',
    to: 'Hasta',
    apply: 'Filtrar',
    clear: 'Quitar filtros',
    badRange: 'La fecha «Desde» no puede ser posterior a «Hasta».',
  },
  columns: {
    when: 'Fecha y hora',
    who: 'Usuario',
    action: 'Acción',
    entity: 'Entidad',
    detail: 'Detalle',
  },
  system: 'Sistema',
  security: 'Seguridad',
  more: 'Ver más eventos',
  end: 'No hay más eventos.',
  detailButton: (action: string) => `Ver detalle de ${action}`,
  detailTitle: (action: string) => `Detalle: ${action}`,
  reason: 'Motivo',
  before: 'Antes',
  after: 'Después',
  approver: 'Autorizó',
  requestId: 'Código de la petición',
  noDetail: 'Sin datos guardados.',
  /** Nombres legibles de los campos que guarda la auditoría; los que no estén aquí se escriben en palabras. */
  fields: {
    name: 'Nombre',
    username: 'Usuario',
    status: 'Estado',
    userId: 'Usuario',
    roleId: 'Rol',
    branchId: 'Sucursal',
    activeBranchId: 'Sucursal activa',
    permissions: 'Permisos',
    label: 'Nombre visible',
    key: 'Clave',
    value: 'Valor',
    location: 'Ubicación',
    acceptedLocations: 'Ubicaciones aceptadas',
    quantity: 'Cantidad',
    price: 'Precio',
    number: 'Número',
    total: 'Total',
    saleId: 'Venta',
    saleNumber: 'Venta N.º',
    refundTotal: 'Total devuelto',
    refundMethod: 'Forma de devolución',
    fileName: 'Archivo',
    rowCount: 'Filas',
    failedLoginCount: 'Intentos fallidos de ingreso',
    failedCount: 'Intentos fallidos',
    confirmedAt: 'Confirmado el',
    parentId: 'Categoría superior',
    categoryId: 'Categoría',
    attributes: 'Atributos',
    productId: 'Producto',
    validFrom: 'Vigente desde',
    cancelledMovements: 'Movimientos anulados',
    discontinuedProducts: 'Productos dados de baja',
    revokedReason: 'Motivo del cierre de sesión',
    sessionRevoked: 'Sesión cerrada',
    purpose: 'Para qué',
    kind: 'Tipo',
  } as Readonly<Record<string, string>>,
  /** Valores guardados como código que se muestran en palabras. */
  values: {
    PENDING_PASSWORD_CHANGE: 'Debe cambiar la contraseña',
    ACTIVE: 'Activo',
    DISABLED: 'Desactivado',
    APPLIED: 'Aplicado',
    REVERTED: 'Revertido',
    VOIDED: 'Anulada',
    REFRESH_REUSE: 'Se reutilizó una sesión ya renovada',
    true: 'Sí',
    false: 'No',
  } as Readonly<Record<string, string>>,
  close: 'Cerrar',
  empty: {
    title: 'No hay eventos con esos filtros.',
    hint: 'Prueba con otro usuario, otra acción o un rango de fechas más amplio.',
  },
} as const;

/** Atributos de producto (OLEADA 3): las características que define el admin sin tocar código. */
export const ATTRIBUTES = {
  title: 'Atributos',
  table: 'Atributos definidos',
  help: 'Características que se piden al cargar un repuesto (material, largo, lado…). La clave y el tipo no se cambian después de crear. Lo que un producto ya usa no se puede quitar.',
  loadFailed: 'No se pudieron cargar los atributos. Revisa la conexión y vuelve a intentarlo.',
  newButton: 'Crear atributo',
  columns: {
    label: 'Nombre',
    type: 'Tipo',
    rules: 'Reglas',
    products: 'Productos',
    actions: 'Acciones',
  },
  types: { TEXT: 'Texto', NUMBER: 'Número', BOOLEAN: 'Sí o no', LIST: 'Lista de valores' },
  required: 'Obligatorio',
  filterable: 'Filtra en el buscador',
  allCategories: 'Todas las categorías',
  onlyCategories: (n: number) => (n === 1 ? 'Solo 1 categoría' : `Solo ${n} categorías`),
  edit: (label: string) => `Editar ${label}`,
  remove: (label: string) => `Quitar ${label}`,
  empty: { title: 'Todavía no hay atributos.', hint: 'Crea el primero con «Crear atributo».' },
  createTitle: 'Crear atributo',
  editTitle: (label: string) => `Editar el atributo ${label}`,
  key: 'Clave (minúsculas, números y guion bajo)',
  label: 'Nombre que ve el vendedor',
  type: 'Tipo',
  unit: 'Unidad (opcional, ej. mm)',
  options: 'Valores permitidos (uno por línea)',
  categories: 'Categorías donde aplica (ninguna marcada = todas)',
  reason: 'Motivo (obligatorio)',
  missing: 'Para guardar falta:',
  missingKey: 'La clave (minúsculas, números y guion bajo; empieza con letra).',
  missingLabel: 'El nombre.',
  missingOptions: 'Al menos un valor permitido, sin repetir.',
  missingReason: 'El motivo (3 letras o más).',
  save: 'Guardar',
  saveFailed: 'No se pudo guardar el atributo.',
  removeTitle: (label: string) => `¿Quitar el atributo ${label}?`,
  removeBody: 'Ningún producto lo usa. Queda en la auditoría con tu motivo y no se puede deshacer.',
  removeBlocked: (n: number) =>
    n === 1
      ? 'Lo usa 1 producto: no se puede quitar.'
      : `Lo usan ${n} productos: no se pueden quitar.`,
  removeConfirm: 'Sí, quitar',
  removeFailed: 'No se pudo quitar el atributo.',
  saved: 'Atributo guardado.',
  removed: 'Atributo quitado.',
} as const;

/** Zona de plataforma (ADR-039): quien alquila el sistema administra las tiendas. */
export const PLATFORM = {
  brand: 'Sistema de repuestos · Plataforma',
  nav: { stores: 'Tiendas', audit: 'Auditoría de plataforma', system: 'Estado del sistema' },
  meFailed: 'No se pudieron cargar los datos de la sesión.',
  signOutFailed: 'No se pudo cerrar la sesión. Vuelve a intentarlo.',
  status: { ACTIVE: 'Activa', SUSPENDED: 'Suspendida' },
  reason: 'Motivo (obligatorio)',
  stores: {
    table: 'Tiendas de la plataforma',
    columns: ['Tienda', 'Código', 'Estado', 'Sucursales', 'Usuarios'],
    loadFailed: 'No se pudieron cargar las tiendas.',
    create: 'Crear tienda',
    createConfirm: 'Crear',
    createFailed: 'No se pudo crear la tienda.',
    name: 'Nombre de la tienda',
    slug: 'Código de tienda',
    central: 'Nombre de la central (opcional)',
    adminUsername: 'Usuario del administrador',
    adminName: 'Nombre completo del administrador',
    empty: 'Todavía no hay tiendas.',
    emptyHint: 'Crea la primera con «Crear tienda».',
  },
  store: {
    notFound: 'No existe esa tienda.',
    suspendedNotice:
      'Tienda suspendida: nadie de la tienda puede entrar ni operar, y no se puede entrar como soporte. Reactívala para volver.',
    edit: 'Editar tienda',
    editConfirm: 'Guardar',
    businessType: 'Tipo de negocio',
    suspend: 'Suspender tienda',
    suspendHelp: 'Nadie de la tienda podrá entrar ni operar hasta que la reactives.',
    suspendConfirm: 'Sí, suspender',
    reactivate: 'Reactivar tienda',
    reactivateConfirm: 'Sí, reactivar',
    support: 'Entrar como soporte',
    supportHelp:
      'Entras a la aplicación de esta tienda por 30 minutos. Todo lo que hagas queda en la auditoría con tu nombre.',
    supportConfirm: 'Entrar',
    failed: 'No se pudo completar la operación.',
    branches: 'Sucursales',
    branchColumns: ['Código', 'Nombre', 'Estado', 'Acciones'],
    newBranch: 'Crear sucursal',
    editBranch: (name: string) => `Editar ${name}`,
    branchCode: 'Código de sucursal',
    branchName: 'Nombre de la sucursal',
    central: '(central)',
    branchActive: 'Activa',
    branchInactive: 'Desactivada',
    deactivate: (name: string) => `Desactivar ${name}`,
    reactivateBranch: (name: string) => `Reactivar ${name}`,
    deactivateConfirm: 'Sí, desactivar',
    users: 'Usuarios',
  },
  support: {
    region: 'Modo soporte',
    banner: (store: string) => `Estás en soporte de ${store}`,
    leave: 'Salir del soporte',
    leaveFailed: 'No se pudo salir del soporte. Vuelve a intentarlo.',
  },
  audit: {
    table: 'Eventos de la plataforma',
    columns: ['Fecha y hora', 'Quién', 'Acción', 'Tienda', 'Motivo'],
    loadFailed: 'No se pudo cargar la auditoría.',
    server: 'Servidor',
    noStore: '—',
    more: 'Ver más eventos',
    empty: 'Todavía no hay eventos.',
  },
} as const;
