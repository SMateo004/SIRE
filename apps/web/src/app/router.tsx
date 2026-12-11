import {
  createRootRoute,
  createRoute,
  createRouter,
  redirect,
  type RouterHistory,
} from '@tanstack/react-router';
import { COUNTER_TITLES, type CounterPath } from '../counter/rules';
import { CashScreen } from '../screens/cash/CashScreen';
import { ReversalScreen } from '../screens/reversal/ReversalScreen';
import { ImportScreen } from '../screens/import/ImportScreen';
import { ChangePasswordScreen } from '../screens/change-password/ChangePasswordScreen';
import { ConfigScreen } from '../screens/config/ConfigScreen';
import { ProductScreen } from '../screens/product/ProductScreen';
import { PurchaseScreen } from '../screens/purchase/PurchaseScreen';
import { QuoteScreen } from '../screens/quote/QuoteScreen';
import { SaleScreen } from '../screens/sale/SaleScreen';
import { SearchScreen } from '../screens/search/SearchScreen';
import { UsersScreen } from '../screens/users/UsersScreen';
import { AttributesScreen } from '../screens/attributes/AttributesScreen';
import { AuditScreen } from '../screens/audit/AuditScreen';
import { RolesScreen } from '../screens/users/RolesScreen';
import { TransfersScreen } from '../screens/transfer/TransfersScreen';
import { StockScreen } from '../screens/stock/StockScreen';
import { PlatformAuditScreen } from '../screens/platform/PlatformAuditScreen';
import { StoreScreen } from '../screens/platform/StoreScreen';
import { StoresScreen } from '../screens/platform/StoresScreen';
import { SystemScreen } from '../screens/platform/SystemScreen';
import { HomeScreen } from '../screens/home/HomeScreen';
import { EnrollMfaScreen } from '../screens/enroll-mfa/EnrollMfaScreen';
import { LoginScreen } from '../screens/login/LoginScreen';
import { VerifyMfaScreen } from '../screens/verify-mfa/VerifyMfaScreen';
import { getSessionKind, getTokenScope } from '../session/access-token';
import { isAllowedPath, LOGIN_PATH, type ScreenPath, homeFor } from '../session/scope-screen';

export type AppPath = ScreenPath | CounterPath;

export const SCREEN_TITLES: Record<AppPath, string> = {
  [LOGIN_PATH]: 'Entrar',
  '/': 'Inicio',
  '/cambiar-contrasena': 'Cambiar contraseña',
  '/enrolar-2fa': 'Activar verificación en dos pasos',
  '/verificar-2fa': 'Verificación en dos pasos',
  ...COUNTER_TITLES,
};

const SCREENS: Record<AppPath, () => React.JSX.Element> = {
  [LOGIN_PATH]: LoginScreen,
  '/': HomeScreen,
  '/cambiar-contrasena': ChangePasswordScreen,
  '/enrolar-2fa': EnrollMfaScreen,
  '/verificar-2fa': VerifyMfaScreen,
  '/buscar': SearchScreen,
  '/venta': SaleScreen,
  '/cotizacion': QuoteScreen,
  '/compra': PurchaseScreen,
  '/transferencias': TransfersScreen,
  '/productos': ProductScreen,
  '/stock': StockScreen,
  '/caja': CashScreen,
  '/ventas': ReversalScreen,
  '/importacion': ImportScreen,
  '/configuracion': ConfigScreen,
  '/usuarios': UsersScreen,
  '/roles': RolesScreen,
  '/auditoria': AuditScreen,
  '/atributos': AttributesScreen,
};

export const COUNTER_PATHS = Object.keys(COUNTER_TITLES) as CounterPath[];

// La zona de plataforma (ADR-039): aparte de las pantallas de tienda.
const PLATFORM_SCREENS = {
  '/plataforma': StoresScreen,
  '/plataforma/tiendas/$storeId': StoreScreen,
  '/plataforma/auditoria': PlatformAuditScreen,
  '/plataforma/sistema': SystemScreen,
} as const;

function redirectToAllowedScreen(): void {
  redirect({
    to: homeFor(getTokenScope(), getSessionKind()),
    replace: true,
    throw: true,
  });
}

function guard(path: string): void {
  if (!isAllowedPath(getTokenScope(), path, COUNTER_PATHS, getSessionKind())) {
    redirectToAllowedScreen();
  }
}

export function createAppRouter(history?: RouterHistory) {
  const rootRoute = createRootRoute();

  // La guardia solo ordena la navegación: quien hace cumplir el alcance es la API (ADR-005).
  const screens = (Object.keys(SCREEN_TITLES) as AppPath[]).map((path) =>
    createRoute({
      getParentRoute: () => rootRoute,
      path,
      beforeLoad: () => guard(path),
      component: SCREENS[path],
    }),
  );
  const platformScreens = (Object.keys(PLATFORM_SCREENS) as (keyof typeof PLATFORM_SCREENS)[]).map(
    (path) =>
      createRoute({
        getParentRoute: () => rootRoute,
        path,
        beforeLoad: () => guard(path),
        component: PLATFORM_SCREENS[path],
      }),
  );
  const unknownPath = createRoute({
    getParentRoute: () => rootRoute,
    path: '$',
    beforeLoad: redirectToAllowedScreen,
  });

  return createRouter({
    routeTree: rootRoute.addChildren([...screens, ...platformScreens, unknownPath]),
    ...(history && { history }),
  });
}
