import { describe, expect, it } from 'vitest';
import { createLogger } from '../../../infra/logging/index.js';
import { testAppConfig } from '../../../testing/app-config.js';
import { MfaKeys } from './mfa.service.js';

const logger = createLogger({ logLevel: 'silent' });

describe('MfaKeys (ADR-020 §3, ADR-025 §1)', () => {
  it('sin MFA_RECOVERY_HMAC_KEY ni llave efímera permitida, la API no arranca', () => {
    const base = testAppConfig();
    const config = {
      ...base,
      auth: { ...base.auth, allowEphemeralKey: false },
      mfa: { encryption: { current: { id: 'e1', key: Buffer.alloc(32, 1) } }, recoveryHmac: null },
    };
    expect(() => new MfaKeys(config, logger).onModuleInit()).toThrow(/MFA_RECOVERY_HMAC_KEY/);
  });

  it('sin MFA_ENCRYPTION_KEY ni llave efímera permitida, tampoco', () => {
    const base = testAppConfig();
    const config = {
      ...base,
      auth: { ...base.auth, allowEphemeralKey: false },
      mfa: { encryption: null, recoveryHmac: { current: { id: 'h1', key: Buffer.alloc(32, 2) } } },
    };
    expect(() => new MfaKeys(config, logger).onModuleInit()).toThrow(/MFA_ENCRYPTION_KEY/);
  });

  it('en development o test, sin llaves, genera efímeras distintas', () => {
    const keys = new MfaKeys(testAppConfig(), logger);
    keys.onModuleInit();
    expect(keys.encryption.current.key).toHaveLength(32);
    expect(keys.recoveryHmac.current.key).toHaveLength(32);
    expect(keys.encryption.current.key.equals(keys.recoveryHmac.current.key)).toBe(false);
  });

  it('con llaves configuradas, usa esas', () => {
    const base = testAppConfig();
    const encryption = { current: { id: 'e1', key: Buffer.alloc(32, 1) } };
    const recoveryHmac = { current: { id: 'h1', key: Buffer.alloc(32, 2) } };
    const keys = new MfaKeys({ ...base, mfa: { encryption, recoveryHmac } }, logger);
    keys.onModuleInit();
    expect(keys.encryption).toBe(encryption);
    expect(keys.recoveryHmac).toBe(recoveryHmac);
  });
});
