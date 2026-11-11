import {
  createRootRoute,
  createRoute,
  createRouter,
  redirect,
  type RouterHistory,
} from '@tanstack/react-router';
import { Card } from '../design/Card';
import { ChangePasswordScreen } from '../screens/change-password/ChangePasswordScreen';
import { EnrollMfaScreen } from '../screens/enroll-mfa/EnrollMfaScreen';
import { LoginScreen } from '../screens/login/LoginScreen';
import { VerifyMfaScreen } from '../screens/verify-mfa/VerifyMfaScreen';
import { getTokenScope } from '../session/access-token';
import { LOGIN_PATH, type ScreenPath, screenForScope } from '../session/scope-screen';

export const SCREEN_TITLES: Record<ScreenPath, string> = {
  [LOGIN_PATH]: 'Entrar',
  '/': 'Inicio',
  '/cambiar-contrasena': 'Cambiar contraseña',
  '/enrolar-2fa': 'Activar verificación en dos pasos',
  '/verificar-2fa': 'Verificación en dos pasos',
};

// Pantallas que todavía no existen.
function Placeholder({ title }: { title: string }) {
  return (
    <main>
      <Card>
        <h1>{title}</h1>
        <p>Pantalla de relleno.</p>
      </Card>
    </main>
  );
}

const SCREENS: Partial<Record<ScreenPath, () => React.JSX.Element>> = {
  [LOGIN_PATH]: LoginScreen,
  '/cambiar-contrasena': ChangePasswordScreen,
  '/enrolar-2fa': EnrollMfaScreen,
  '/verificar-2fa': VerifyMfaScreen,
};

function redirectToAllowedScreen(): void {
  redirect({ to: screenForScope(getTokenScope()), replace: true, throw: true });
}

export function createAppRouter(history?: RouterHistory) {
  const rootRoute = createRootRoute();

  // La guardia solo ordena la navegación: quien hace cumplir el alcance es la API (ADR-005).
  const screens = (Object.keys(SCREEN_TITLES) as ScreenPath[]).map((path) =>
    createRoute({
      getParentRoute: () => rootRoute,
      path,
      beforeLoad: () => {
        if (screenForScope(getTokenScope()) !== path) redirectToAllowedScreen();
      },
      component: SCREENS[path] ?? (() => <Placeholder title={SCREEN_TITLES[path]} />),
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
