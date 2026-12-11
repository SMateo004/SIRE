import { describe, expect, it } from 'vitest';
import { usePlatformFixture } from '../../testing/platform-fixture.js';

const URL = '/plataforma/sistema/estado';

describe('GET /plataforma/sistema/estado', () => {
  const f = usePlatformFixture();

  it('lo ve el admin de plataforma y ningún usuario de tienda; sin carpetas dice «sin configurar»', async () => {
    const boss = await f.platform();
    const res = await f.request('GET', URL, boss.token);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({
      staleAfterHours: 36,
      verificationStaleAfterDays: 8,
      backup: { state: 'unconfigured' },
      verification: { state: 'unconfigured' },
      errors: { state: 'unconfigured', count24h: 0 },
    });

    // Los respaldos y errores son de toda la instalación: ni el ADMIN de una tienda los ve (ADR-039).
    const admin = await f.storeAdmin(await f.createStore(boss.token, 'estado'));
    expect((await f.request('GET', URL, admin.token)).statusCode).toBe(401);
    expect((await f.request('GET', URL)).statusCode).toBe(401);
    expect((await f.request('GET', '/sistema/estado', admin.token)).statusCode).toBe(404);
  });
});
