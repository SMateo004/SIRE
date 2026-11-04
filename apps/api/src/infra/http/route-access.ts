import { SetMetadata } from '@nestjs/common';
import type { TokenScope } from '@sisrep/shared';

// Metadatos que lee el guard de autenticación (modules/auth). Viven en infra para que la
// infraestructura (health, OpenAPI) pueda marcar sus rutas sin depender de un módulo de negocio.

export const PUBLIC_ROUTE = 'sisrep:public-route';
export const ALLOWED_SCOPES = 'sisrep:allowed-scopes';

// La ruta no exige token (health, documentación, login, refresh).
export const Public = () => SetMetadata(PUBLIC_ROUTE, true);

// Alcances del token que la ruta acepta. Sin el decorador, solo `full` (ADR-005 §1).
export const AllowScopes = (...scopes: TokenScope[]) => SetMetadata(ALLOWED_SCOPES, scopes);
