import { useState } from 'react';
import { Button } from '../../design/Button';
import { Dialog } from '../../design/Dialog';
import { Field } from '../../design/Field';
import { Notice } from '../../design/Notice';
import styles from '../users/UsersScreen.module.css';
import { errorText } from './PlatformLayout';

export type FormField = {
  name: string;
  label: string;
  initial?: string;
  /** Puede quedar vacío; los demás son obligatorios. */
  optional?: boolean;
};

type Props = {
  title: string;
  help?: string;
  fields: readonly FormField[];
  submitLabel: string;
  failed: string;
  onClose: () => void;
  /** Si lanza, el diálogo queda abierto con el mensaje del servidor. */
  onSubmit: (values: Record<string, string>) => Promise<unknown>;
};

/** Un diálogo con campos de texto. Se monta al abrirlo, así cada vez empieza limpio. */
export function FormDialog({ title, help, fields, submitLabel, failed, onClose, onSubmit }: Props) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((f) => [f.name, f.initial ?? ''])),
  );
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState(false);
  const incomplete = fields.some((f) => !f.optional && values[f.name]!.trim() === '');

  async function submit() {
    if (incomplete) return;
    setSending(true);
    setNotice('');
    try {
      await onSubmit(Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()])));
      onClose();
    } catch (error) {
      setNotice(errorText(error, failed));
      setSending(false);
    }
  }

  return (
    <Dialog open onClose={onClose} title={title}>
      {help && <p>{help}</p>}
      {fields.map((f) => (
        <Field
          key={f.name}
          label={f.label}
          autoComplete="off"
          value={values[f.name]}
          onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
        />
      ))}
      <Notice tone="danger">{notice}</Notice>
      <div className={styles.actions}>
        <Button loading={sending} disabled={incomplete} onClick={() => void submit()}>
          {submitLabel}
        </Button>
        <Button variant="secondary" onClick={onClose}>
          Cancelar
        </Button>
      </div>
    </Dialog>
  );
}
