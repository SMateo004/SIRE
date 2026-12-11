// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAccessToken } from '../../session/access-token';
import {
  apiError,
  installDialogPolyfill,
  json,
  meBody,
  openScreen,
  SC1,
  SC2,
  stubApi,
} from '../../testing/api-stub';
import { item, searchBody } from '../../testing/catalog-fixtures';
import { installFakeLocks, removeFakeLocks } from '../../testing/fake-locks';

beforeEach(() => {
  installFakeLocks();
  installDialogPolyfill();
});
afterEach(() => {
  cleanup();
  removeFakeLocks();
  clearAccessToken();
  vi.unstubAllGlobals();
});

const bujia = item({ name: 'Bujía iridio Kalmar' });
const VIEW = ['producto.ver', 'transferencia.ver'];
const NO_RESOLVE = { resolve: false, replenish: false, writeOff: false };
const ME_OPTIONS = { branches: [SC1, SC2] };

const line = (over: Record<string, unknown> = {}) => ({
  id: crypto.randomUUID(),
  lineNumber: 1,
  productId: bujia.id,
  sku: 'BUJ-1',
  name: bujia.name,
  quantityRequested: '6',
  quantitySent: null,
  quantityReceived: null,
  difference: null,
  differenceReason: null,
  pendingDifference: null,
  resolutions: [],
  destinationLocation: null,
  ...over,
});
const transfer = (over: Record<string, unknown> = {}, items = [line()]) => ({
  id: crypto.randomUUID(),
  number: 7,
  status: 'REQUESTED',
  originBranchId: SC2.id,
  originBranchName: SC2.name,
  destinationBranchId: SC1.id,
  destinationBranchName: SC1.name,
  note: null,
  requestedAt: '2026-12-04T14:00:00.000Z',
  requestedByName: 'Ana Pérez',
  sentAt: null,
  sentByName: null,
  receivedAt: null,
  receivedByName: null,
  cancelledAt: null,
  cancelledByName: null,
  cancelReason: null,
  hasPendingDifference: false,
  can: {
    send: false,
    receive: false,
    cancel: false,
    resolve: false,
    replenish: false,
    writeOff: false,
  },
  items,
  ...over,
});
const listing = (rows: ReturnType<typeof transfer>[]) =>
  json({
    items: rows.map(({ items, ...rest }) => ({ ...rest, itemCount: items.length })),
    nextBefore: null,
  });

describe('transferencias entre sucursales', () => {
  it('sin transferencias guía qué hacer; sin solicitar no hay botón de pedir', async () => {
    stubApi({
      'GET /auth/me': () => json(meBody(VIEW, ME_OPTIONS)),
      'GET /transferencias': () => listing([]),
    });
    await openScreen('/transferencias', 'Transferencias');
    expect(await screen.findByText('Todavía no hay transferencias.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Solicitar transferencia' })).toBeNull();
  });

  it('el menú muestra Transferencias solo con transferencia.ver', async () => {
    stubApi({
      'GET /auth/me': () => json(meBody(['producto.ver'], ME_OPTIONS)),
      'GET /catalog/search': () => json(searchBody([bujia])),
    });
    await openScreen('/buscar', 'Buscar repuestos');
    expect(screen.queryByRole('link', { name: /Transferencias/ })).toBeNull();
  });

  it('la lista muestra estados y filtra en el servidor', async () => {
    const api = stubApi({
      'GET /auth/me': () => json(meBody(VIEW, ME_OPTIONS)),
      'GET /transferencias': ({ path }) =>
        listing(path.includes('status=SENT') ? [transfer({ status: 'SENT' })] : [transfer()]),
    });
    await openScreen('/transferencias', 'Transferencias');
    const table = await screen.findByRole('table', { name: 'Transferencias entre sucursales' });
    expect(within(table).getByText('Solicitada')).toBeTruthy();
    expect(within(table).getByText('Sucursal 2 → Sucursal 1')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Estado'), { target: { value: 'SENT' } });
    expect(
      await within(await screen.findByRole('table')).findByText('Enviada, en tránsito'),
    ).toBeTruthy();
    expect(
      api.requests('GET', '/transferencias?').some((r) => r.path.includes('status=SENT')),
    ).toBe(true);
  });

  it('solicitar: lo que falta se ve, la confirmación explica y el pedido va a la API', async () => {
    const created = transfer();
    const api = stubApi({
      'GET /auth/me': () => json(meBody([...VIEW, 'transferencia.solicitar'], ME_OPTIONS)),
      'GET /transferencias': () => listing([]),
      'GET /catalog/search': () => json(searchBody([bujia])),
      'POST /transferencias': () => json(created, 201),
      [`GET /transferencias/${created.id}`]: () => json(created),
    });
    await openScreen('/transferencias', 'Transferencias');
    fireEvent.click(await screen.findByRole('button', { name: 'Solicitar transferencia' }));
    expect(screen.getByText('Pides mercadería para Sucursal 1 (la sucursal activa).')).toBeTruthy();
    const missing = () =>
      within(screen.getByRole('list', { name: 'Falta completar' }))
        .getAllByRole('listitem')
        .map((li) => li.textContent);
    expect(missing()).toEqual(['La sucursal de origen', 'Al menos un repuesto']);
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Solicitar transferencia' }).disabled,
    ).toBe(true);

    fireEvent.change(screen.getByLabelText('Se la pides a'), { target: { value: SC2.id } });
    const box = screen.getByRole('combobox', { name: 'Agregar repuesto al pedido' });
    fireEvent.change(box, { target: { value: 'bujia' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await screen.findByRole('listbox');
    fireEvent.keyDown(box, { key: 'Enter' });
    fireEvent.change(await screen.findByLabelText(`Cantidad de ${bujia.name}`), {
      target: { value: '6' },
    });
    expect(screen.queryByRole('list', { name: 'Falta completar' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Solicitar transferencia' }));
    const dialog = await screen.findByRole('dialog', { name: '¿Solicitar la transferencia?' });
    expect(dialog.textContent).toContain(
      'Pides 6 unidades de 1 repuesto a Sucursal 2 para Sucursal 1',
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sí, solicitar' }));
    expect(await screen.findByRole('heading', { name: 'T-0007 · Solicitada' })).toBeTruthy();
    expect(api.requests('POST', '/transferencias')[0]!.body).toEqual({
      originBranchId: SC2.id,
      destinationBranchId: SC1.id,
      items: [{ productId: bujia.id, quantity: '6' }],
    });
  });

  it('enviar: no deja pasar de lo pedido y avisa que queda en tránsito', async () => {
    const t = transfer({ can: { ...NO_RESOLVE, send: true, receive: false, cancel: true } });
    const sent = transfer(
      {
        status: 'SENT',
        sentAt: '2026-12-04T15:00:00.000Z',
        sentByName: 'Luis',
        id: t.id,
      },
      [line({ ...t.items[0], quantitySent: '4' })],
    );
    const api = stubApi({
      'GET /auth/me': () => json(meBody(VIEW, ME_OPTIONS)),
      'GET /transferencias': () => listing([t]),
      [`GET /transferencias/${t.id}`]: () => json(t),
      [`POST /transferencias/${t.id}/enviar`]: () => json(sent),
    });
    await openScreen('/transferencias', 'Transferencias');
    fireEvent.click(await screen.findByRole('button', { name: /^Abrir/ }));
    const quantity = await screen.findByLabelText(`Cantidad que envías de ${bujia.name}`);
    fireEvent.change(quantity, { target: { value: '7' } });
    expect(screen.getByText(/entre 1 y 6/)).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Enviar mercadería' }).disabled,
    ).toBe(true);
    fireEvent.change(quantity, { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar mercadería' }));
    const dialog = await screen.findByRole('dialog', { name: '¿Enviar la transferencia T-0007?' });
    expect(dialog.textContent).toContain('quedan en tránsito hacia Sucursal 1');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sí, enviar' }));
    expect(
      await screen.findByRole('heading', { name: 'T-0007 · Enviada, en tránsito' }),
    ).toBeTruthy();
    expect(api.requests('POST', `/transferencias/${t.id}/enviar`)[0]!.body).toEqual({
      items: [{ itemId: t.items[0]!.id, quantity: '4' }],
    });
    expect(
      screen.getByText(/no se puede vender ni cuenta en el stock de ninguna sucursal/),
    ).toBeTruthy();
  });

  it('recibir con diferencia: pide el motivo, manda la ubicación nueva y muestra el faltante pendiente', async () => {
    const sentLine = line({ quantitySent: '6' });
    const t = transfer(
      { status: 'SENT', can: { ...NO_RESOLVE, send: false, receive: true, cancel: false } },
      [sentLine],
    );
    const done = transfer({ id: t.id, status: 'PARTIALLY_RECEIVED', hasPendingDifference: true }, [
      line({
        ...sentLine,
        quantityReceived: '4',
        difference: '2',
        pendingDifference: '2',
        differenceReason: 'Caja rota',
        destinationLocation: 'C-9',
      }),
    ]);
    const api = stubApi({
      'GET /auth/me': () => json(meBody(VIEW, ME_OPTIONS)),
      'GET /transferencias': () => listing([t]),
      [`GET /transferencias/${t.id}`]: () => json(t),
      'GET /stock/ubicaciones': () => json({ items: [{ code: 'A-1', products: 3 }] }),
      [`POST /transferencias/${t.id}/recibir`]: () => json(done),
    });
    await openScreen('/transferencias', 'Transferencias');
    fireEvent.click(await screen.findByRole('button', { name: /^Abrir/ }));
    const quantity = await screen.findByLabelText(`Cantidad recibida de ${bujia.name}`);
    fireEvent.change(quantity, { target: { value: '4' } });
    expect(screen.getByText(`Escribe por qué llegó menos de ${bujia.name}.`)).toBeTruthy();
    const button = () =>
      screen.getByRole<HTMLButtonElement>('button', { name: 'Recibir mercadería' });
    expect(button().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(`Motivo de la diferencia de ${bujia.name}`), {
      target: { value: 'Caja rota' },
    });
    expect(button().disabled).toBe(false);
    fireEvent.change(await screen.findByLabelText(`Ubicación de ${bujia.name}`), {
      target: { value: '__nueva__' },
    });
    fireEvent.change(screen.getByLabelText(`Código de la ubicación nueva de ${bujia.name}`), {
      target: { value: 'c-9' },
    });
    fireEvent.click(button());
    const dialog = await screen.findByRole('dialog', { name: '¿Recibir la transferencia T-0007?' });
    expect(dialog.textContent).toContain('Faltan 2: quedan en tránsito como diferencia pendiente');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sí, recibir' }));
    expect(
      await screen.findByRole('heading', { name: 'T-0007 · Recibida con diferencia' }),
    ).toBeTruthy();
    expect(api.requests('POST', `/transferencias/${t.id}/recibir`)[0]!.body).toEqual({
      items: [
        {
          itemId: sentLine.id,
          quantity: '4',
          location: 'c-9',
          newLocation: true,
          differenceReason: 'Caja rota',
        },
      ],
    });
    expect(
      screen.getByText(
        /Faltan 2 unidades de Bujía iridio Kalmar: siguen en tránsito hacia Sucursal 1\. Motivo: Caja rota/,
      ),
    ).toBeTruthy();
  });

  it('un error de la API se muestra con su mensaje, sin cerrar el formulario', async () => {
    const sentLine = line({ quantitySent: '6' });
    const t = transfer(
      { status: 'SENT', can: { ...NO_RESOLVE, send: false, receive: true, cancel: false } },
      [sentLine],
    );
    stubApi({
      'GET /auth/me': () => json(meBody(VIEW, ME_OPTIONS)),
      'GET /transferencias': () => listing([t]),
      [`GET /transferencias/${t.id}`]: () => json(t),
      'GET /stock/ubicaciones': () => json({ items: [] }),
      [`POST /transferencias/${t.id}/recibir`]: () =>
        apiError(
          422,
          'LOCATION_REQUIRED',
          'El producto no tiene ubicación en esta sucursal: elíjala o cree una nueva.',
        ),
    });
    await openScreen('/transferencias', 'Transferencias');
    fireEvent.click(await screen.findByRole('button', { name: /^Abrir/ }));
    await screen.findByLabelText(`Cantidad recibida de ${bujia.name}`);
    fireEvent.click(screen.getByRole('button', { name: 'Recibir mercadería' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sí, recibir' }));
    expect(await screen.findByText(/elíjala o cree una nueva/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Recibir mercadería' })).toBeTruthy();
  });

  it('los costos se ven solo si la API los manda', async () => {
    const withCost = transfer({ status: 'SENT', totalCost: '60.00' }, [
      line({ quantitySent: '6', unitCost: '10.0000', lineCost: '60.0000' }),
    ]);
    const without = transfer({ status: 'SENT' }, [line({ quantitySent: '6' })]);
    let current = withCost;
    stubApi({
      'GET /auth/me': () => json(meBody(VIEW, ME_OPTIONS)),
      'GET /transferencias': () => listing([current]),
      'GET /transferencias/': () => json(current),
    });
    await openScreen('/transferencias', 'Transferencias');
    fireEvent.click(await screen.findByRole('button', { name: /^Abrir/ }));
    expect(await screen.findByText('Costo unitario')).toBeTruthy();
    expect(screen.getByText('Costo total enviado: 60.00')).toBeTruthy();
    cleanup();
    current = without;
    stubApi({
      'GET /auth/me': () => json(meBody(VIEW, ME_OPTIONS)),
      'GET /transferencias': () => listing([without]),
      'GET /transferencias/': () => json(without),
    });
    await openScreen('/transferencias', 'Transferencias');
    fireEvent.click(await screen.findByRole('button', { name: /^Abrir/ }));
    await screen.findByText('Enviado');
    expect(screen.queryByText('Costo unitario')).toBeNull();
  });

  describe('resolver la diferencia', () => {
    const received = (over: Record<string, unknown> = {}, lineOver: Record<string, unknown> = {}) =>
      transfer(
        {
          status: 'PARTIALLY_RECEIVED',
          hasPendingDifference: true,
          can: {
            send: false,
            receive: false,
            cancel: false,
            resolve: true,
            replenish: true,
            writeOff: true,
          },
          ...over,
        },
        [
          line({
            quantitySent: '6',
            quantityReceived: '2',
            difference: '4',
            pendingDifference: '4',
            differenceReason: 'Caja rota',
            ...lineOver,
          }),
        ],
      );
    const open = async (
      t: ReturnType<typeof transfer>,
      extra: Record<string, () => Response> = {},
    ) => {
      const api = stubApi({
        'GET /auth/me': () => json(meBody(VIEW, ME_OPTIONS)),
        'GET /transferencias': () => listing([t]),
        [`GET /transferencias/${t.id}`]: () => json(t),
        ...extra,
      });
      await openScreen('/transferencias', 'Transferencias');
      fireEvent.click(await screen.findByRole('button', { name: /^Abrir/ }));
      await screen.findByRole('heading', { name: 'Resolver la diferencia' });
      return api;
    };

    it('ofrece solo las acciones que la API permitirá: sin ellas, solo reclamar', async () => {
      const t = received({
        can: {
          send: false,
          receive: false,
          cancel: false,
          resolve: true,
          replenish: false,
          writeOff: false,
        },
      });
      await open(t);
      const options = within(screen.getByLabelText('Qué se hace')).getAllByRole('option');
      expect(options.map((o) => o.textContent)).toEqual(['Reclamar (queda pendiente)']);
    });

    it('no deja registrar con unidades de más ni sin motivo y manda la acción elegida', async () => {
      const t = received();
      const done = received(
        {},
        {
          pendingDifference: '1',
          resolutions: [
            {
              id: crypto.randomUUID(),
              action: 'WRITE_OFF',
              quantity: '3',
              reason: 'Cajas dañadas',
              byName: 'Ana Pérez',
              at: '2026-12-05T10:00:00.000Z',
              lossValue: '30.00',
            },
          ],
        },
      );
      const api = await open(t, {
        [`POST /transferencias/${t.id}/diferencia`]: () => json({ ...done, id: t.id }),
      });
      const button = () =>
        screen.getByRole<HTMLButtonElement>('button', { name: 'Registrar resolución' });
      expect(
        within(screen.getByRole('region', { name: 'Resolver la diferencia' }))
          .getAllByRole('option')
          .map((o) => o.textContent),
      ).toEqual([
        `${bujia.name} · pendientes 4`,
        'Reponer al origen',
        'Dar de baja (pérdida)',
        'Reclamar (queda pendiente)',
      ]);
      fireEvent.change(screen.getByLabelText('Qué se hace'), { target: { value: 'WRITE_OFF' } });
      fireEvent.change(screen.getByLabelText('Unidades'), { target: { value: '5' } });
      fireEvent.change(screen.getByLabelText('Motivo o nota (obligatorio)'), {
        target: { value: 'Cajas dañadas' },
      });
      expect(screen.getByText('Las unidades tienen que ser un entero entre 1 y 4.')).toBeTruthy();
      expect(button().disabled).toBe(true);
      fireEvent.change(screen.getByLabelText('Unidades'), { target: { value: '3' } });
      fireEvent.change(screen.getByLabelText('Motivo o nota (obligatorio)'), {
        target: { value: 'ab' },
      });
      expect(screen.getByText('Escribe el motivo o la nota (3 letras o más).')).toBeTruthy();
      expect(button().disabled).toBe(true);
      fireEvent.change(screen.getByLabelText('Motivo o nota (obligatorio)'), {
        target: { value: 'Cajas dañadas' },
      });
      expect(button().disabled).toBe(false);
      fireEvent.click(button());
      const dialog = await screen.findByRole('dialog', {
        name: 'Resolver la diferencia de T-0007',
      });
      expect(dialog.textContent).toContain('Dar de baja (pérdida): 3 de');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Registrar' }));
      expect(await screen.findByText(/Pérdida al costo: Bs 30\.00/)).toBeTruthy();
      expect(api.requests('POST', `/transferencias/${t.id}/diferencia`)[0]!.body).toEqual({
        itemId: t.items[0]!.id,
        action: 'WRITE_OFF',
        quantity: '3',
        reason: 'Cajas dañadas',
      });
      expect(screen.getByRole('heading', { name: 'Resoluciones de la diferencia' })).toBeTruthy();
    });

    it('sin nada pendiente muestra «Diferencia resuelta» y ya no hay formulario', async () => {
      const t = received(
        {
          hasPendingDifference: false,
          can: {
            send: false,
            receive: false,
            cancel: false,
            resolve: false,
            replenish: false,
            writeOff: false,
          },
        },
        {
          pendingDifference: '0',
          resolutions: [
            {
              id: crypto.randomUUID(),
              action: 'REPLENISH',
              quantity: '4',
              reason: 'Apareció en origen',
              byName: 'Ana Pérez',
              at: '2026-12-05T10:00:00.000Z',
            },
          ],
        },
      );
      stubApi({
        'GET /auth/me': () => json(meBody(VIEW, ME_OPTIONS)),
        'GET /transferencias': () => listing([t]),
        [`GET /transferencias/${t.id}`]: () => json(t),
      });
      await openScreen('/transferencias', 'Transferencias');
      fireEvent.click(await screen.findByRole('button', { name: /^Abrir/ }));
      expect(await screen.findByText('Diferencia resuelta')).toBeTruthy();
      expect(screen.queryByRole('heading', { name: 'Resolver la diferencia' })).toBeNull();
      expect(screen.queryByText(/Pérdida al costo/)).toBeNull();
    });

    it('un error de la API se muestra y el formulario sigue abierto', async () => {
      const t = received();
      await open(t, {
        [`POST /transferencias/${t.id}/diferencia`]: () =>
          apiError(409, 'NO_PENDING_DIFFERENCE', 'Esa línea no tiene diferencia pendiente.'),
      });
      fireEvent.change(screen.getByLabelText('Motivo o nota (obligatorio)'), {
        target: { value: 'Reclamado' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Registrar resolución' }));
      const dialog = await screen.findByRole('dialog', {
        name: 'Resolver la diferencia de T-0007',
      });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Registrar' }));
      expect(await screen.findByText('Esa línea no tiene diferencia pendiente.')).toBeTruthy();
      expect(screen.getByRole('heading', { name: 'Resolver la diferencia' })).toBeTruthy();
    });
  });
});
