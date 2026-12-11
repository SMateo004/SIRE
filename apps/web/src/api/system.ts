import { z } from 'zod';
import { authedRequest } from '../session/authed-request';

// Estado del sistema, solo para la plataforma (ADR-039): GET /plataforma/sistema/estado. Sin rutas ni claves.
const systemStatus = z.object({
  generatedAt: z.string(),
  staleAfterHours: z.number(),
  verificationStaleAfterDays: z.number(),
  backup: z.object({
    state: z.enum(['ok', 'stale', 'missing', 'unconfigured']),
    lastAt: z.string().nullable(),
    ageHours: z.number().nullable(),
  }),
  verification: z.object({
    state: z.enum(['ok', 'failed', 'stale', 'missing', 'unconfigured']),
    at: z.string().nullable(),
  }),
  errors: z.object({
    state: z.enum(['ok', 'attention', 'unconfigured']),
    count24h: z.number(),
    lastAt: z.string().nullable(),
  }),
});
export type SystemStatus = z.infer<typeof systemStatus>;

export const fetchSystemStatus = () =>
  authedRequest('/plataforma/sistema/estado', { schema: systemStatus });
