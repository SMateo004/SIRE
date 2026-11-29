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
import { StockScreen } from '../screens/stock/StockScreen';
import { HomeScreen } from '../screens/home/HomeScreen';
import { EnrollMfaScreen } from '../screens/enroll-mfa/EnrollMfaScreen';
import { LoginScreen } from '../screens/login/LoginScreen';
import { VerifyMfaScreen } from '../screens/verify-mfa/VerifyMfaScreen';
import { getTokenScope } from '../session/access-token';
import {
  isAllowedPath,
  LOGIN_PATH,
  type ScreenPath,
  screenForScope,
} from '../session/scope-screen';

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
  '/productos': ProductScreen,
  '/stock': StockScreen,
  '/caja': CashScreen,
  '/ventas': ReversalScreen,
  '/importacion': ImportScreen,
  '/configuracion': ConfigScreen,
};

export const COUNTER_PATHS = Object.keys(COUNTER_TITLES) as CounterPath[];

function redirectToAllowedScreen(): void {
  redirect({ to: screenForScope(getTokenScope()), replace: true, throw: true });
}

export function createAppRouter(history?: RouterHistory) {
  const rootRoute = createRootRoute();

  // La guardia solo ordena la navegación: quien hace cumplir el alcance es la API (ADR-005).
  const screens = (Object.keys(SCREEN_TITLES) as AppPath[]).map((path) =>
    createRoute({
      getParentRoute: () => rootRoute,
      path,
      beforeLoad: () => {
        if (!isAllowedPath(getTokenScope(), path, COUNTER_PATHS)) redirectToAllowedScreen();
      },
      component: SCREENS[path],
    }),
  );
  const unknownPath = createRoute({
    getParentRoute: () => rootRoute,
    path: '$',
    beforeLoad: redirectToAllowedScreen,
  });

  return createRouter({
    routeTree: rootRoute.addChildren([...screens, unknownPath]),
    ...(history && { history }),
  });
}
