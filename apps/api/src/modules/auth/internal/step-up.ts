import { PublicHttpError } from '../../../infra/http/index.js';

export const stepUpRequired = () =>
  new PublicHttpError(403, 'STEP_UP_REQUIRED', 'Confirma con tu código de autenticación.');
