import { LOGIN_FAILED_MESSAGE, LOGIN_THROTTLED_MESSAGE, TOKEN_SCOPES } from '@sisrep/shared';
import { useState } from 'react';
import { z } from 'zod';
import { apiRequest } from '../../api/client';
import { ApiError } from '../../api/errors';
import { Card } from '../../design/Card';
import { Countdown } from '../../design/Countdown';
import { Field } from '../../design/Field';
import { Form } from '../../design/Form';
import { Notice } from '../../design/Notice';
import { setAccessToken } from '../../session/access-token';
import { canCoordinateRefresh } from '../../session/tab-sync';
import styles from './LoginScreen.module.css';

// Los mismos topes que la API (ADR-005 §6), con mensajes propios en español.
const credentials = z.object({
  username: z.string().trim().min(1, 'Escribe tu usuario.').max(64, 'Máximo 64 caracteres.'),
  password: z.string().min(1, 'Escribe tu contraseña.').max(128, 'Máximo 128 caracteres.'),
});

const tokenResponse = z.object({ accessToken: z.string(), scope: z.enum(TOKEN_SCOPES) });

type FieldErrors = { username?: string | undefined; password?: string | undefined };

function describeError(error: unknown): string {
  if (!(error instanceof ApiError)) return 'No se pudo entrar. Vuelve a intentarlo.';
  // Mensaje único, nunca el de la respuesta: no revela si la cuenta existe (ADR-005 §1).
  if (error.status === 401) return LOGIN_FAILED_MESSAGE;
  if (error.status === 429) return LOGIN_THROTTLED_MESSAGE;
  return error.message;
}

function waitUntil(error: unknown): number | null {
  if (!(error instanceof ApiError) || error.status !== 429) return null;
  return error.retryAfterSeconds === undefined ? null : Date.now() + error.retryAfterSeconds * 1000;
}

export function LoginScreen() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [notice, setNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [retryAt, setRetryAt] = useState<number | null>(null);

  async function submit() {
    const parsed = credentials.safeParse({ username, password });
    if (!parsed.success) {
      const errors = z.flattenError(parsed.error).fieldErrors;
      setFieldErrors({ username: errors.username?.[0], password: errors.password?.[0] });
      return;
    }
    setFieldErrors({});
    setNotice('');
    setSubmitting(true);
    try {
      const { accessToken, scope } = await apiRequest('/auth/login', {
        method: 'POST',
        schema: tokenResponse,
        body: parsed.data,
      });
      // Las guardias llevan a la pantalla del alcance (W-14).
      setAccessToken(accessToken, scope);
    } catch (error) {
      setPassword('');
      setNotice(describeError(error));
      setRetryAt(waitUntil(error));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className={styles.screen}>
      <Card className={styles.card}>
        <h1 className={styles.title}>Entrar</h1>
        {!canCoordinateRefresh() && (
          <p className={styles.hint}>
            Este navegador no permite mantener la sesión de forma segura entre pestañas. Por eso vas
            a tener que entrar cada vez que abras o recargues la página, o cuando venza la sesión.
          </p>
        )}
        <Form
          submitLabel="Entrar"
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
            label="Usuario"
            name="username"
            autoComplete="username"
            autoFocus
            value={username}
            error={fieldErrors.username}
            onChange={(event) => setUsername(event.target.value)}
          />
          <Field
            label="Contraseña"
            name="password"
            type="password"
            autoComplete="current-password"
            value={password}
            error={fieldErrors.password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </Form>
      </Card>
    </main>
  );
}
