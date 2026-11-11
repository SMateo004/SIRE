import { QRCodeSVG } from 'qrcode.react';
import { useState } from 'react';
import { z } from 'zod';
import { ApiError } from '../../api/errors';
import { Button } from '../../design/Button';
import { Card } from '../../design/Card';
import { Dialog } from '../../design/Dialog';
import { Notice } from '../../design/Notice';
import { authedRequest } from '../../session/authed-request';
import styles from './EnrollMfaScreen.module.css';

const enrollResponse = z.object({ otpauthUri: z.string().startsWith('otpauth://') });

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

  // Con un botón y no al montar: pedirlo dos veces emitiría otro secreto y dejaría el QR inválido.
  async function start() {
    setNotice('');
    setStarting(true);
    try {
      const { otpauthUri: uri } = await authedRequest('/auth/mfa/enroll', {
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
        {otpauthUri === null ? (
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
          </>
        )}
      </Card>
    </main>
  );
}
