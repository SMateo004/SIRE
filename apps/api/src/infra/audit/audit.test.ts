import 'reflect-metadata';
import type { Transaction } from '@sisrep/db';
import { AUDIT_ACTIONS } from '@sisrep/shared';
import { describe, expect, it } from 'vitest';
import { requestContext } from '../http/index.js';
import { AUDIT_ALLOWLISTS, defineAuditAllowlists, isForbiddenAuditField } from './allowlists.js';
import { AuditService, MissingAuditContextError } from './audit.service.js';
import type { AuditEventInput } from './record.js';
import { serializeAuditSnapshot } from './serialize.js';

// ADR-021: lista permitida, catálogo de acciones y contexto obligatorio, sin base de datos.
describe('auditoría', () => {
  describe('lista permitida', () => {
    it('descarta campos fuera de la lista, también los secretos que vengan en el objeto', () => {
      const user = {
        id: 'u1',
        username: 'dueno',
        fullName: 'Dueño',
        status: 'ACTIVE',
        passwordHash: '$argon2id$v=19$m=19456,t=2,p=1$abc$def',
        permVersion: 3,
      };
      expect(serializeAuditSnapshot('app_user', user)).toEqual({
        username: 'dueno',
        fullName: 'Dueño',
        status: 'ACTIVE',
      });
    });

    it('null y undefined quedan como null', () => {
      expect(serializeAuditSnapshot('role', null)).toBeNull();
      expect(serializeAuditSnapshot('role', undefined)).toBeNull();
    });

    it('fechas en ISO, bigint como texto y anidados recorridos', () => {
      const lockedUntil = new Date('2026-10-31T12:00:00.000Z');
      expect(serializeAuditSnapshot('user_pin', { failedCount: 5, lockedUntil })).toEqual({
        failedCount: 5,
        lockedUntil: '2026-10-31T12:00:00.000Z',
      });
      expect(
        serializeAuditSnapshot('organization_setting', {
          key: 'x',
          value: { since: lockedUntil, n: 10n },
        }),
      ).toEqual({ key: 'x', value: { since: '2026-10-31T12:00:00.000Z', n: '10' } });
    });

    it('un valor binario es un error, no se serializa', () => {
      expect(() =>
        serializeAuditSnapshot('organization_setting', { key: 'k', value: Buffer.from('x') }),
      ).toThrow(/binario/);
    });

    it('una lista que incluye un campo con forma de secreto no se puede definir', () => {
      expect(() => defineAuditAllowlists({ app_user: ['username', 'passwordHash'] })).toThrow(
        /passwordHash/,
      );
      for (const field of ['pinHash', 'totpSecretEncrypted', 'codeHash', 'tokenHash', 'pin']) {
        expect(isForbiddenAuditField(field)).toBe(true);
      }
      expect(isForbiddenAuditField('branchCode')).toBe(false);
    });

    it('ninguna lista vigente tiene campos prohibidos', () => {
      for (const fields of Object.values(AUDIT_ALLOWLISTS)) {
        expect(fields.filter(isForbiddenAuditField)).toEqual([]);
      }
    });
  });

  describe('catálogo de acciones', () => {
    it('tiene las 28 acciones de ADR-021, las 2 del 2FA de R-04, user.admin_created, las 2 de inventario y compras, las 6 de ventas, la de precios, las 5 del catálogo, las 2 de impuestos la del cierre de caja las 4 del importador y las 4 de transferencias, las 3 de su diferencia las 3 de los atributos y las 9 de la plataforma (ADR-039)', () => {
      const categories = Object.values(AUDIT_ACTIONS);
      expect(categories).toHaveLength(73);
      expect(categories.filter((c) => c === 'security')).toHaveLength(24);
    });

    it('una acción o entidad fuera del catálogo no compila', () => {
      const event = (e: AuditEventInput) => e;
      // @ts-expect-error acción fuera del catálogo
      event({ action: 'user.hacked', entityType: 'app_user', entityId: '1' });
      // @ts-expect-error entidad sin lista permitida
      event({ action: 'user.created', entityType: 'vehicle', entityId: '1' });
      expect(true).toBe(true);
    });
  });

  describe('AuditService', () => {
    const service = new AuditService();
    const tx = {} as Transaction;
    const event: AuditEventInput = {
      action: 'user.created',
      entityType: 'app_user',
      entityId: '1',
    };

    it('fuera de una petición lanza: no inventa contexto', async () => {
      await expect(service.record(tx, event)).rejects.toThrow(MissingAuditContextError);
    });

    it('dentro de una petición sin organización también lanza', async () => {
      await expect(
        requestContext.run({ requestId: 'r1', ip: null, userAgent: null }, () =>
          service.record(tx, event),
        ),
      ).rejects.toThrow(/organización/);
    });
  });
});
