import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { App } from './App';

// Test de ejemplo de W-03: comprueba que Vitest transforma JSX y resuelve @sisrep/shared.
describe('App', () => {
  it('muestra el nombre del sistema y el estado inicial de la API', () => {
    const html = renderToStaticMarkup(<App />);

    expect(html).toContain('<h1>SIS REP</h1>');
    expect(html).toContain('API: verificando');
  });
});
