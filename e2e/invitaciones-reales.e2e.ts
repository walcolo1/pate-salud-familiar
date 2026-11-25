import { test, expect, type Page } from '@playwright/test';
import { bloquearGoogle, entrarComoSesionRealSimulada } from './apoyo';

/**
 * Bloque L · las invitaciones salen de verdad y su lista es la de la hoja.
 *
 * El backend se simula: aquí se mira el cliente. Que `invitar` llegue al
 * /exec con el origen de la PWA (de ahí sale el enlace del correo), que la
 * lista de Ajustes sea la de `listarAccesos` y que un error se diga en
 * castellano, no como un código.
 */

const BACKEND = 'https://script.google.com/macros/s/AKfycbSINTETICO0123456789abcd/exec';

async function simularHoja(page: Page, opciones: { falloInvitar?: string } = {}) {
  const enviados: { accion: string; payload: Record<string, unknown> }[] = [];
  const accesos = [{ email: 'eva@example.com', rol: 'CUIDADOR', pacientes: '*', estado: 'ACEPTADA' }];
  await page.route(/script\.google\.com\/macros\//, async (ruta) => {
    let cuerpo: { accion?: string; payload?: Record<string, unknown> } = {};
    try {
      cuerpo = JSON.parse(ruta.request().postData() || '{}');
    } catch {
      /* sin cuerpo */
    }
    const accion = String(cuerpo.accion);
    enviados.push({ accion, payload: cuerpo.payload ?? {} });
    if (accion === 'invitar' && opciones.falloInvitar) {
      await ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, error: opciones.falloInvitar }) });
      return;
    }
    if (accion === 'invitar') {
      accesos.push({ email: String(cuerpo.payload?.email), rol: String(cuerpo.payload?.rol), pacientes: String(cuerpo.payload?.pacientes), estado: 'PENDIENTE' });
    }
    const datos: Record<string, unknown> = {
      leerExpediente: {
        esquema: 6,
        revision: 1,
        familia: { familiaId: 'fam-e2e', nombre: 'Familia Sintetica' },
        miAcceso: {
          email: 'sesion-e2e@example.invalid',
          rol: 'TITULAR',
          alcanceTotal: true,
          pacientesPermitidos: [],
          pacientePropio: null,
        },
        tablas: { PACIENTES: [['m-ana', 'HUMANO', 'Ana Prueba', 'CHILD', 'ACTIVE', '', '', '', '', '']] },
      },
      exportar: {
        esquema: 6,
        revision: 1,
        tablas: { PACIENTES: [['m-ana', 'HUMANO', 'Ana Prueba', 'CHILD', 'ACTIVE', '', '', '', '', '']] },
      },
      obtenerRevision: { revision: 1 },
      listarPacientes: { filas: [], revision: 1 },
      invitar: {
        invitada: true,
        expiraEn: 7,
        enlace: `http://127.0.0.1:3100/invitacion?t=${'f'.repeat(64)}&backend=${encodeURIComponent(BACKEND)}`,
        correoEnviado: true,
      },
      listarAccesos: { accesos },
    };
    await ruta.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, data: datos[accion] ?? {} }),
    });
  });
  return enviados;
}

async function entrarConHojaYIrAAjustes(page: Page) {
  await entrarComoSesionRealSimulada(page, { urlBackend: BACKEND, conTicket: true });
  await page.getByRole('link', { name: 'Ajustes' }).first().click();
  await page.waitForURL('**/settings**', { timeout: 15_000 });
}

test.describe('Invitaciones reales', () => {
  test('I1 · la lista de Ajustes es la de la hoja, e invitar llega al /exec con el origen', async ({ page }) => {
    await bloquearGoogle(page);
    const enviados = await simularHoja(page);
    await entrarConHojaYIrAAjustes(page);

    const tarjeta = page.locator('#invitaciones');
    await expect(tarjeta.getByText('eva@example.com')).toBeVisible({ timeout: 25_000 });

    await tarjeta.getByLabel('Correo Gmail de quien invitas').fill('nueva@example.com');
    await tarjeta.getByLabel('Qué puede hacer (rol)').selectOption('MEMBER');
    await tarjeta.getByLabel('Ficha humana de esta persona').selectOption({ label: 'Ana Prueba' });
    await tarjeta.getByRole('button', { name: 'Crear y enviar invitación' }).click();

    await expect(tarjeta.getByText('nueva@example.com', { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(tarjeta.getByRole('button', { name: 'Copiar enlace' })).toBeVisible();
    await expect(tarjeta.getByRole('link', { name: 'Enviar por WhatsApp' })).toBeVisible();
    const invitar = enviados.find((e) => e.accion === 'invitar');
    expect(invitar?.payload.email).toBe('nueva@example.com');
    expect(invitar?.payload.rol).toBe('MIEMBRO');
    expect(invitar?.payload.pacientes).toBe('m-ana');
    expect(String(invitar?.payload.origen)).toMatch(/^http:\/\/(127\.0\.0\.1|localhost):\d+$/);
  });

  test('I2 · si la hoja la rechaza, se dice en castellano y no como un código', async ({ page }) => {
    await bloquearGoogle(page);
    await simularHoja(page, { falloInvitar: 'ERROR_DESPACHO' });
    await entrarConHojaYIrAAjustes(page);

    const tarjeta = page.locator('#invitaciones');
    await expect(tarjeta.getByLabel('Correo Gmail de quien invitas')).toBeVisible({ timeout: 25_000 });
    await tarjeta.getByLabel('Correo Gmail de quien invitas').fill('nueva@example.com');
    await tarjeta.getByLabel('Qué puede hacer (rol)').selectOption('MEMBER');
    await tarjeta.getByLabel('Ficha humana de esta persona').selectOption({ label: 'Ana Prueba' });
    await tarjeta.getByRole('button', { name: 'Crear y enviar invitación' }).click();

    await expect(tarjeta.getByText(/el correo no salió/)).toBeVisible({ timeout: 15_000 });
    await expect(tarjeta).not.toContainText('ERROR_DESPACHO');
  });

  test('I3 · Ajustes ofrece copiar el enlace directo de la hoja', async ({ page }) => {
    await bloquearGoogle(page);
    await simularHoja(page);
    await entrarConHojaYIrAAjustes(page);
    await expect(
      page.locator('#hoja-familiar').getByRole('button', { name: 'Copiar enlace para otro dispositivo' }),
    ).toBeVisible({ timeout: 25_000 });
  });
});
