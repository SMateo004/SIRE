import { USERS } from '../../copy/glossary';

/** Mismo criterio que la API (users-admin.schemas): 3 a 32 letras, números, punto, guion y guion bajo. */
export const USERNAME = /^[a-zA-Z0-9._-]{3,32}$/;

/** Lo que falta para crear un usuario, en palabras de mostrador. */
export function createMissing(input: {
  username: string;
  fullName: string;
  role: { scope: 'ORGANIZATION' | 'BRANCH' } | undefined;
  branchId: string;
}): string[] {
  const missing: string[] = [];
  if (!USERNAME.test(input.username.trim())) missing.push(USERS.missingUsername);
  if (input.fullName.trim().length < 1) missing.push(USERS.missingName);
  if (!input.role) missing.push(USERS.missingRole);
  else if (input.role.scope === 'BRANCH' && input.branchId === '')
    missing.push(USERS.missingBranch);
  return missing;
}

/** Motivo obligatorio de 3 letras o más; devuelve el problema o null. */
export function reasonProblem(reason: string): string | null {
  return reason.trim().length >= 3 ? null : USERS.deactivateNeedsReason;
}
