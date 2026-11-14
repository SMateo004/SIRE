import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import config from '../playwright.config';

const ci = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');
const e2eJob = ci.slice(ci.indexOf('\n  e2e:'), ci.indexOf('\n  search-performance:'));
const uploadAt = e2eJob.indexOf('actions/upload-artifact@');
const uploadStep = uploadAt < 0 ? '' : e2eJob.slice(e2eJob.lastIndexOf('\n      - ', uploadAt));

test.describe('informe y trazas de los E2E (W-39)', () => {
  test('Playwright escribe el informe HTML y guarda la traza solo de los tests que fallan', () => {
    expect(config.reporter).toContainEqual(['html', expect.objectContaining({ open: 'never' })]);
    expect(config.use?.trace).toBe('retain-on-failure');
  });

  test('el job de E2E los sube solo si falla, con la acción fijada por SHA', () => {
    expect(uploadStep).toMatch(/uses: actions\/upload-artifact@[0-9a-f]{40} # v\d+\.\d+\.\d+\n/);
    expect(uploadStep).toMatch(/\n\s+(- )?if: failure\(\)\n/);
    expect(uploadStep).toContain('apps/web/playwright-report/');
    expect(uploadStep).toContain('apps/web/test-results/');
  });

  // Las trazas guardan lo que se escribió en los campos: temporal, clave y códigos ficticios.
  test('la retención es corta', () => {
    const days = Number(/\n\s+retention-days: (\d+)\n/.exec(uploadStep)?.[1]);
    expect(days).toBeGreaterThanOrEqual(1);
    expect(days).toBeLessThanOrEqual(7);
  });
});
