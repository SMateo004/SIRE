import { LOGIN_THROTTLED_MESSAGE, TOKEN_SCOPES } from '@sisrep/shared';
import { useState } from 'react';
import { z } from 'zod';
import { ApiError } from '../../api/errors';
import { Button } from '../../design/Button';
import { Card } from '../../design/Card';
import { Countdown } from '../../design/Countdown';
import { Field } from '../../design/Field';
import { Form } from '../../design/Form';
import { Notice } from '../../design/Notice';
import { setAccessToken } from '../../session/access-token';
import { authedRequest } from '../../session/authed-request';
import { announceRenewal } from '../../session/tab-sync';
import { authPath } from '../../session/auth-path';
import styles from './VerifyMfaScreen.module.css';

const tokenResponse = z.object({ accessToken: z.string(), scope: z.enum(TOKEN_SCOPES) });

type Mode = 'totp' | 'recovery';

const totpCode = z
  .string()
  .transform((value) => value.replace(/\s/g, ''))
  .pipe(z.string().regex(/^\d{6}$/, 'Escribe los 6 dígitos que muestra la app.'));

// La API acepta guiones o espacios y los quita (ADR-025); aquí solo se comprueba que esté completo.
const recoveryCode = z
  .string()
  .trim()
  .refine(
    (value) => value.replace(/[\s-]/g, '').length === 16,
    'Escribe los 16 caracteres del código de recuperación.',
  );

function describeError(error: unknown): string {
  // MFA_FAILED trae un mensaje pensado para mostrarse; el resto no.
  if (error instanceof ApiError && error.code === 'MFA_FAILED') return error.message;
  if (error instanceof ApiError && error.status === 429) return LOGIN_THROTTLED_MESSAGE;
  if (error instanceof ApiError && error.status === 422) {
    return 'Revisa el código y vuelve a intentarlo.';
  }
  return 'No se pudo verificar el código. Vuelve a intentarlo.';
}

function waitUntil(error: unknown): number | null {
  if (!(error instanceof ApiError) || error.status !== 429) return null;
  return error.retryAfterSeconds === undefined ? null : Date.now() + error.retryAfterSeconds * 1000;
}

export function VerifyMfaScreen() {
  const [mode, setMode] = useState<Mode>('totp');
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string | undefined>(undefined);
  const [notice, setNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [retryAt, setRetryAt] = useState<number | null>(null);

  function switchMode() {
    setMode((current) => (current === 'totp' ? 'recovery' : 'totp'));
    setCode('');
    setCodeError(undefined);
  }

  async function submit() {
    const parsed = (mode === 'totp' ? totpCode : recoveryCode).safeParse(code);
    if (!parsed.success) {
      setCodeError(parsed.error.issues[0]?.message);
      return;
    }
    setCodeError(undefined);
    setNotice('');
    setSubmitting(true);
    try {
      const { accessToken, scope } = await authedRequest(authPath('/mfa/verify'), {
        method: 'POST',
        schema: tokenResponse,
        body: mode === 'totp' ? { code: parsed.data } : { recoveryCode: parsed.data },
      });
      // MFA_ATTEMPTS_EXCEEDED ya borró la sesión en authedRequest, y la guardia lleva al login.
      setAccessToken(accessToken, scope);
      announceRenewal(accessToken, scope);
    } catch (error) {
      setCode('');
      setNotice(describeError(error));
      setRetryAt(waitUntil(error));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className={styles.screen}>
      <Card className={styles.card}>
        <h1 className={styles.title}>Verificación en dos pasos</h1>
        <p className={styles.hint}>
          {mode === 'totp'
            ? 'Escribe el código de 6 dígitos que muestra la app autenticadora del teléfono.'
            : 'Escribe uno de los códigos de recuperación que guardaste. Cada uno sirve una sola vez.'}
        </p>
        <Form
          submitLabel="Verificar"
          submitting={submitting}
          submitDisabled={retryAt !== null}
          onSubmit={() => void submit()}
        >
          <Notice tone={retryAt === null ? 'danger' : 'warning'}>
            {retryAt === null ? (
              notice
            ) : (
              <>
                Demasiados intentos. Podrás volver a intentarlo en{' '}
                <Countdown
                  until={retryAt}
                  onDone={() => {
                    setRetryAt(null);
                    setNotice('');
                  }}
                />
                .
              </>
            )}
          </Notice>
          <Field
            key={mode}
            label={mode === 'totp' ? 'Código de 6 dígitos' : 'Código de recuperación'}
            name={mode === 'totp' ? 'code' : 'recoveryCode'}
            inputMode={mode === 'totp' ? 'numeric' : 'text'}
            autoComplete={mode === 'totp' ? 'one-time-code' : 'off'}
            autoFocus
            value={code}
            error={codeError}
            onChange={(event) => setCode(event.target.value)}
          />
        </Form>
        <Button variant="secondary" onClick={switchMode}>
          {mode === 'totp' ? 'Usar un código de recuperación' : 'Usar el código de la app'}
        </Button>
      </Card>
    </main>
  );
}
