import { LOGIN_FAILED_MESSAGE, LOGIN_THROTTLED_MESSAGE, TOKEN_SCOPES } from '@sisrep/shared';
import { useState } from 'react';
import { z } from 'zod';
import { ApiError } from '../../api/errors';
import { Card } from '../../design/Card';
import { Countdown } from '../../design/Countdown';
import { Field } from '../../design/Field';
import { Form } from '../../design/Form';
import { Notice } from '../../design/Notice';
import { setAccessToken } from '../../session/access-token';
import { authedRequest } from '../../session/authed-request';
import { announceRenewal } from '../../session/tab-sync';
import { authPath } from '../../session/auth-path';
import styles from './ChangePasswordScreen.module.css';

// El mínimo y el máximo de la política (ADR-024 §2). El resto lo decide la API.
const passwords = z
  .object({
    currentPassword: z.string().min(1, 'Escribe tu contraseña actual.'),
    newPassword: z
      .string()
      .min(12, 'Debe tener al menos 12 caracteres.')
      .max(128, 'Debe tener como máximo 128 caracteres.'),
    confirmation: z.string(),
  })
  .refine((value) => value.confirmation === value.newPassword, {
    path: ['confirmation'],
    message: 'No coincide con la contraseña nueva.',
  });

const tokenResponse = z.object({ accessToken: z.string(), scope: z.enum(TOKEN_SCOPES) });

type FieldName = 'currentPassword' | 'newPassword' | 'confirmation';
type FieldErrors = Partial<Record<FieldName, string | undefined>>;

function describeError(error: unknown): string {
  if (!(error instanceof ApiError)) return 'No se pudo cambiar la contraseña. Vuelve a intentarlo.';
  // La API responde a una contraseña actual incorrecta con el mismo mensaje que el login (ADR-024 §4).
  if (error.status === 401) return LOGIN_FAILED_MESSAGE;
  if (error.status === 429) return LOGIN_THROTTLED_MESSAGE;
  return error.message;
}

// Solo los motivos de la política sobre la contraseña nueva vienen pensados para mostrarse, en
// español. Los de otros campos son validación de forma (zod, en inglés) y nunca se muestran.
function policyReasons(error: unknown): string[] | null {
  if (!(error instanceof ApiError) || error.status !== 422) return null;
  return error.issues.filter((issue) => issue.path === 'newPassword').map((issue) => issue.message);
}

function waitUntil(error: unknown): number | null {
  if (!(error instanceof ApiError) || error.status !== 429) return null;
  return error.retryAfterSeconds === undefined ? null : Date.now() + error.retryAfterSeconds * 1000;
}

export function ChangePasswordScreen() {
  const [values, setValues] = useState<Record<FieldName, string>>({
    currentPassword: '',
    newPassword: '',
    confirmation: '',
  });
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [notice, setNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [retryAt, setRetryAt] = useState<number | null>(null);

  function update(name: FieldName, value: string) {
    setValues((current) => ({ ...current, [name]: value }));
  }

  async function submit() {
    const parsed = passwords.safeParse(values);
    if (!parsed.success) {
      const errors = z.flattenError(parsed.error).fieldErrors;
      setFieldErrors({
        currentPassword: errors.currentPassword?.[0],
        newPassword: errors.newPassword?.[0],
        confirmation: errors.confirmation?.[0],
      });
      return;
    }
    setFieldErrors({});
    setNotice('');
    setSubmitting(true);
    try {
      const { accessToken, scope } = await authedRequest(authPath('/password'), {
        method: 'POST',
        schema: tokenResponse,
        body: {
          currentPassword: parsed.data.currentPassword,
          newPassword: parsed.data.newPassword,
        },
      });
      // La API revocó todas las sesiones y abrió una nueva: las demás pestañas adoptan su token.
      setAccessToken(accessToken, scope);
      announceRenewal(accessToken, scope);
    } catch (error) {
      setValues({ currentPassword: '', newPassword: '', confirmation: '' });
      const reasons = policyReasons(error);
      if (reasons !== null && reasons.length > 0) {
        setFieldErrors({ newPassword: reasons.join(' ') });
      } else {
        setNotice(
          reasons === null ? describeError(error) : 'Revisa los datos y vuelve a intentarlo.',
        );
      }
      setRetryAt(waitUntil(error));
    } finally {
      setSubmitting(false);
    }
  }

  const field = (name: FieldName, label: string, autoComplete: string) => (
    <Field
      label={label}
      name={name}
      type="password"
      autoComplete={autoComplete}
      value={values[name]}
      error={fieldErrors[name]}
      onChange={(event) => update(name, event.target.value)}
    />
  );

  return (
    <main className={styles.screen}>
      <Card className={styles.card}>
        <h1 className={styles.title}>Cambiar contraseña</h1>
        <p className={styles.hint}>
          Antes de seguir, reemplaza la contraseña temporal por una propia de al menos 12
          caracteres. Una frase larga es más fácil de recordar y más difícil de adivinar.
        </p>
        <Form
          submitLabel="Cambiar contraseña"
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
          {field('currentPassword', 'Contraseña actual', 'current-password')}
          {field('newPassword', 'Contraseña nueva', 'new-password')}
          {field('confirmation', 'Repite la contraseña nueva', 'new-password')}
        </Form>
      </Card>
    </main>
  );
}
