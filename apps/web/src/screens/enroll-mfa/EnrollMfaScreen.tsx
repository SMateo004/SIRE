import { TOKEN_SCOPES } from '@sisrep/shared';
import { QRCodeSVG } from 'qrcode.react';
import { useState } from 'react';
import { z } from 'zod';
import { ApiError } from '../../api/errors';
import { Button } from '../../design/Button';
import { Card } from '../../design/Card';
import { Dialog } from '../../design/Dialog';
import { Field } from '../../design/Field';
import { Form } from '../../design/Form';
import { Notice } from '../../design/Notice';
import { setAccessToken } from '../../session/access-token';
import { authedRequest } from '../../session/authed-request';
import { announceRenewal } from '../../session/tab-sync';
import { authPath } from '../../session/auth-path';
import styles from './EnrollMfaScreen.module.css';

const enrollResponse = z.object({ otpauthUri: z.string().startsWith('otpauth://') });
const confirmResponse = z.object({
  accessToken: z.string(),
  scope: z.enum(TOKEN_SCOPES),
  recoveryCodes: z.array(z.string()),
});
type Confirmed = z.infer<typeof confirmResponse>;

const totpCode = z
  .string()
  .transform((value) => value.replace(/\s/g, ''))
  .pipe(z.string().regex(/^\d{6}$/, 'Escribe los 6 dígitos que muestra la app.'));

/** La clave de la URI, en grupos de 4 para escribirla a mano sin perderse. */
function manualKey(otpauthUri: string): string {
  const secret = new URL(otpauthUri).searchParams.get('secret') ?? '';
  return secret.match(/.{1,4}/g)?.join(' ') ?? '';
}

function describeError(error: unknown): string {
  return error instanceof ApiError
    ? error.message
    : 'No se pudo iniciar la activación. Vuelve a intentarlo.';
}

export function EnrollMfaScreen() {
  // Solo en el estado de este componente: nunca en almacenamiento, URL ni registros.
  const [otpauthUri, setOtpauthUri] = useState<string | null>(null);
  const [keyOpen, setKeyOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [starting, setStarting] = useState(false);
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string | undefined>(undefined);
  const [confirming, setConfirming] = useState(false);
  // Los códigos y la sesión nueva solo viven aquí hasta "Ya los guardé": al salir no se pueden ver.
  const [confirmed, setConfirmed] = useState<Confirmed | null>(null);

  async function confirm() {
    const parsed = totpCode.safeParse(code);
    if (!parsed.success) {
      setCodeError(parsed.error.issues[0]?.message);
      return;
    }
    setCodeError(undefined);
    setNotice('');
    setConfirming(true);
    try {
      setConfirmed(
        await authedRequest(authPath('/mfa/enroll/confirm'), {
          method: 'POST',
          schema: confirmResponse,
          body: { code: parsed.data },
        }),
      );
      setOtpauthUri(null);
    } catch (error) {
      setCode('');
      setNotice(describeError(error));
    } finally {
      setConfirming(false);
    }
  }

  // Recién aquí la sesión pasa a full: antes, la guardia sacaría de la pantalla sin ver los códigos.
  function finish(session: Confirmed) {
    setConfirmed(null);
    setAccessToken(session.accessToken, session.scope);
    announceRenewal(session.accessToken, session.scope);
  }

  // Con un botón y no al montar: pedirlo dos veces emitiría otro secreto y dejaría el QR inválido.
  async function start() {
    setNotice('');
    setStarting(true);
    try {
      const { otpauthUri: uri } = await authedRequest(authPath('/mfa/enroll'), {
        method: 'POST',
        schema: enrollResponse,
      });
      setOtpauthUri(uri);
    } catch (error) {
      setNotice(describeError(error));
    } finally {
      setStarting(false);
    }
  }

  return (
    <main className={styles.screen}>
      <Card className={styles.card}>
        <h1 className={styles.title}>Activar verificación en dos pasos</h1>
        <p className={styles.hint}>
          Además de la contraseña, al entrar se pedirá un código de 6 dígitos de una app
          autenticadora del teléfono.
        </p>
        <Notice tone="danger">{notice}</Notice>
        {confirmed !== null ? (
          <>
            <p>
              <strong>Guarda estos códigos de recuperación ahora.</strong> Sirven para entrar si
              pierdes el teléfono, cada uno una sola vez, y no se volverán a mostrar.
            </p>
            <ol className={styles.codes}>
              {confirmed.recoveryCodes.map((recoveryCode) => (
                <li key={recoveryCode}>{recoveryCode}</li>
              ))}
            </ol>
            <Button onClick={() => finish(confirmed)}>Ya los guardé</Button>
          </>
        ) : otpauthUri === null ? (
          <Button loading={starting} onClick={() => void start()}>
            Empezar
          </Button>
        ) : (
          <>
            <p>Escanea este código con la app autenticadora.</p>
            <QRCodeSVG
              className={styles.qr}
              value={otpauthUri}
              size={208}
              marginSize={2}
              title="Código QR para la app autenticadora"
            />
            <Button variant="secondary" onClick={() => setKeyOpen(true)}>
              No puedo escanear el código
            </Button>
            <Dialog
              open={keyOpen}
              onClose={() => setKeyOpen(false)}
              title="Clave para escribir a mano"
            >
              <div className={styles.dialogBody}>
                <p>En la app autenticadora, elige agregar una cuenta con clave y escribe:</p>
                <p className={styles.key}>{manualKey(otpauthUri)}</p>
                <Button onClick={() => setKeyOpen(false)}>Listo</Button>
              </div>
            </Dialog>
            <Form submitLabel="Activar" submitting={confirming} onSubmit={() => void confirm()}>
              <Field
                label="Código de 6 dígitos"
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                error={codeError}
                onChange={(event) => setCode(event.target.value)}
              />
            </Form>
          </>
        )}
      </Card>
    </main>
  );
}
