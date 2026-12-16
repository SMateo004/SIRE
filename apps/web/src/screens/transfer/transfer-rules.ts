import { REASON_MIN_LENGTH } from '@sisrep/shared';
import { TRANSFER } from '../../copy/glossary';

// Guía de las pantallas de transferencias. Solo ordena lo que se muestra: la API valida otra vez
// cada regla (SENT_EXCEEDS_REQUESTED, RECEIVED_EXCEEDS_SENT, DIFFERENCE_REASON_REQUIRED…).

const WHOLE = /^\d{1,11}$/;
const isZero = (text: string) => /^0+$/.test(text);

/** Entero 1..max (como texto) o null. */
export function sendQuantityError(name: string, quantity: string, max: string): string | null {
  const text = quantity.trim();
  if (!WHOLE.test(text) || isZero(text) || Number(text) > Number(max)) {
    return TRANSFER.sendInvalid(name, max);
  }
  return null;
}

/** Lo que falta para solicitar, a la vista junto al botón. */
export function requestMissing(
  originBranchId: string,
  lines: readonly { name: string; quantity: string }[],
): string[] {
  const missing: string[] = [];
  if (originBranchId === '') missing.push(TRANSFER.missingOrigin);
  if (lines.length === 0) missing.push(TRANSFER.missingLines);
  for (const line of lines) {
    const text = line.quantity.trim();
    if (!WHOLE.test(text) || isZero(text)) missing.push(TRANSFER.missingQuantity(line.name));
  }
  return missing;
}

export interface ReceiveDraft {
  name: string;
  sent: string;
  quantity: string;
  reason: string;
}

/** Lo que impide recibir: cantidades fuera de rango o diferencia sin motivo. */
export function receiveProblems(lines: readonly ReceiveDraft[]): string[] {
  return lines.flatMap((line) => {
    const text = line.quantity.trim();
    if (!WHOLE.test(text) || Number(text) > Number(line.sent)) {
      return [TRANSFER.receiveInvalid(line.name, line.sent)];
    }
    if (Number(text) < Number(line.sent) && line.reason.trim().length < REASON_MIN_LENGTH) {
      return [TRANSFER.receiveNeedsReason(line.name)];
    }
    return [];
  });
}

/** Fecha y hora de Bolivia para el historial. */
export function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString('es-BO', {
    timeZone: 'America/La_Paz',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Lo que impide registrar una resolución: unidades fuera de 1..pendiente o motivo corto. */
export function resolveProblems(quantity: string, pending: string, reason: string): string[] {
  const problems: string[] = [];
  const text = quantity.trim();
  if (!WHOLE.test(text) || isZero(text) || Number(text) > Number(pending)) {
    problems.push(TRANSFER.resolveInvalid(pending));
  }
  if (reason.trim().length < REASON_MIN_LENGTH) problems.push(TRANSFER.resolveNeedsReason);
  return problems;
}
