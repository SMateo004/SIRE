// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Card } from './Card';

afterEach(cleanup);

describe('Card', () => {
  it('muestra su contenido y conserva la clase recibida', () => {
    render(<Card className="propia">Contenido</Card>);

    expect(screen.getByText('Contenido').classList.contains('propia')).toBe(true);
  });
});
