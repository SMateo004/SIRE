import { useEffect, useEffectEvent, useState } from 'react';
import styles from './Countdown.module.css';

const TICK_MS = 250;

type CountdownProps = {
  /** Hora límite en milisegundos desde epoch. Un valor nuevo reinicia la cuenta. */
  until: number;
  onDone: () => void;
};

function secondsLeft(until: number): number {
  return Math.max(0, Math.ceil((until - Date.now()) / 1000));
}

// Espacio sin corte: el número nunca queda en una línea y su unidad en la otra.
const NBSP = ' ';

function format(seconds: number): string {
  if (seconds < 60) return `${seconds}${NBSP}s`;
  const rest = String(seconds % 60).padStart(2, '0');
  return `${Math.floor(seconds / 60)}:${rest}${NBSP}min`;
}

export function Countdown({ until, onDone }: CountdownProps) {
  const [left, setLeft] = useState(() => secondsLeft(until));
  const done = useEffectEvent(onDone);

  useEffect(() => {
    // Se recalcula contra la hora límite: en una pestaña de fondo el navegador espacia los timers.
    const tick = () => {
      const remaining = secondsLeft(until);
      setLeft(remaining);
      if (remaining === 0) {
        clearInterval(id);
        done();
      }
    };
    const id = setInterval(tick, TICK_MS);
    tick();
    return () => clearInterval(id);
  }, [until]);

  // role="timer" no se anuncia en cada cambio: el motivo de la espera lo anuncia una sola vez el aviso.
  return (
    <span role="timer" className={styles.countdown}>
      {format(left)}
    </span>
  );
}
