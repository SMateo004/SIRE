import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ZxcvbnFactory } from '@zxcvbn-ts/core';
import * as zxcvbnCommon from '@zxcvbn-ts/language-common';
import * as zxcvbnEn from '@zxcvbn-ts/language-en';
import * as zxcvbnEs from '@zxcvbn-ts/language-es-es';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// ADR-024 §2. Toda contraseña se normaliza a NFKC antes de validarla, hashearla o verificarla.
export function normalizePassword(value: string): string {
  return value.normalize('NFKC');
}

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;
export const PASSWORD_MIN_SCORE = 3;
// La regla "contiene el nombre de usuario" solo desde 4 caracteres: con 3 rechazaría demasiado.
export const USERNAME_RULE_MIN_LENGTH = 4;

export const COMMON_PASSWORDS_FILE = fileURLToPath(
  new URL('./common-passwords.txt', import.meta.url),
);

export type PasswordIssue =
  'TOO_SHORT' | 'TOO_LONG' | 'SAME_AS_CURRENT' | 'CONTAINS_USERNAME' | 'COMMON' | 'TOO_WEAK';

export interface PasswordContext {
  username: string;
  fullName?: string | undefined;
  organizationName?: string | undefined;
  // Ya normalizada; null cuando no hay contraseña actual (reset o alta).
  currentPassword?: string | null | undefined;
}

// Longitud contada en puntos de código, no en unidades UTF-16: un emoji cuenta como uno.
const length = (value: string) => [...value].length;

@Injectable()
export class PasswordPolicy implements OnModuleInit {
  private common = new Set<string>();
  private localWords: string[] = [];
  private zxcvbn!: ZxcvbnFactory;

  // `scorer` solo existe para las pruebas: permite fijar el puntaje y probar el borde (PASSWORD_MIN_SCORE) sin
  // depender de qué puntaje da una contraseña concreta en cada versión del estimador.
  constructor(
    private readonly listFile: string = COMMON_PASSWORDS_FILE,
    private readonly scorer?: (password: string, inputs: string[]) => number,
  ) {}

  // Sin la lista, la API no arranca: es un control de seguridad, no un adorno.
  onModuleInit(): void {
    const lines = readFileSync(this.listFile, 'utf8')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== '' && !line.startsWith('#'));
    if (lines.length === 0) throw new Error('La lista de contraseñas comunes está vacía');
    this.common = new Set(lines.map((line) => normalizePassword(line).toLowerCase()));
    this.localWords = ['repuestos', 'santacruz', 'bolivia', 'mostrador', 'autopartes', 'sisrep'];
    this.zxcvbn = new ZxcvbnFactory({
      dictionary: { ...zxcvbnCommon.dictionary, ...zxcvbnEs.dictionary, ...zxcvbnEn.dictionary },
      graphs: zxcvbnCommon.adjacencyGraphs,
      translations: zxcvbnEs.translations,
    });
  }

  // Recibe la contraseña ya normalizada. Devuelve los motivos de rechazo (vacío si es válida); nunca
  // repite la contraseña.
  validate(password: string, context: PasswordContext): PasswordIssue[] {
    const issues: PasswordIssue[] = [];
    const size = length(password);
    if (size < PASSWORD_MIN_LENGTH) issues.push('TOO_SHORT');
    if (size > PASSWORD_MAX_LENGTH) issues.push('TOO_LONG');
    if (context.currentPassword != null && password === context.currentPassword) {
      issues.push('SAME_AS_CURRENT');
    }
    const lower = password.toLowerCase();
    const username = context.username.toLowerCase();
    if (length(username) >= USERNAME_RULE_MIN_LENGTH && lower.includes(username)) {
      issues.push('CONTAINS_USERNAME');
    }
    if (this.common.has(lower)) issues.push('COMMON');
    // El estimador solo corre si lo demás pasó: no vale la pena puntuar algo ya rechazado.
    if (issues.length === 0) {
      const inputs = [
        context.username,
        context.fullName,
        context.organizationName,
        ...this.localWords,
      ].filter((v): v is string => Boolean(v));
      const score = this.scorer
        ? this.scorer(password, inputs)
        : this.zxcvbn.check(password, inputs).score;
      if (score < PASSWORD_MIN_SCORE) issues.push('TOO_WEAK');
    }
    return issues;
  }
}
