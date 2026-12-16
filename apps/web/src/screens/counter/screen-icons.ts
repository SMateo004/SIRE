import type { CounterPath } from '../../counter/rules';
import type { IconName } from '../../design/Icon';

/** El icono de cada pantalla del menú; el texto sigue al lado (nunca solo el icono). */
export const SCREEN_ICONS: Record<CounterPath, IconName> = {
  '/buscar': 'search',
  '/venta': 'cart',
  '/cotizacion': 'quote',
  '/compra': 'truck',
  '/transferencias': 'swap',
  '/productos': 'tag',
  '/stock': 'boxes',
  '/caja': 'cash',
  '/ventas': 'undo',
  '/configuracion': 'settings',
  '/importacion': 'upload',
  '/usuarios': 'users',
  '/roles': 'shield',
  '/auditoria': 'list',
  '/atributos': 'tag',
};
