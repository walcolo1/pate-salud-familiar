import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { bloquearGoogle } from './apoyo';
import { encabezadosDe } from '../src/lib/planInstalacion';
import {
  claveParticionSincrona,
  huellaDeCuentaSincrona,
  type GrupoRegistrado,
  type RegistroGruposV2,
} from '../src/lib/registroGrupos';

/**
 * E2E Fase 6 · Aislamiento multi-familia, multicuenta, revocación,
 * recuperación multidispositivo y accesibilidad WCAG 2.1 AA (`axe-core`).
 *
 * 100 % datos sintéticos (`*.example.invalid`, `/macros/s/AKfycbSINTETICO…`),
 * cero tráfico externo real (`bloquearGoogle`), backends interceptados.
 */

const SAL_E2E = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const TOKEN_INV = 'a'.repeat(32) + 'c'.repeat(32);
const BACKEND_FAM1 = 'https://script.google.com/macros/s/AKfycbSINTETICOFAMILIAUNO0001/exec';
const BACKEND_FAM2 = 'https://script.google.com/macros/s/AKfycbSINTETICOFAMILIADOS0002/exec';

function b64u(obj: unknown): string {
  return Buffer.from(JSON.stringify(obj), 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function crearJwtSintetico(sub: string, email: string, name: string): string {
  const exp = Math.floor((Date.now() + 3_600_000) / 1000);
  return `${b64u({ alg: 'none', typ: 'JWT' })}.${b64u({ sub, email, name, exp })}.firma-sintetica`;
}

function crearTicketSintetico(etiqueta: string): string {
  const ahora = Date.now();
  return `pt1.${b64u({
    v: 1,
    h: `huella-${etiqueta}-0123456789abcdef`,
    iat: ahora,
    exp: ahora + 29 * 86_400_000,
  })}.firma-${etiqueta}`;
}

function filaTabla(
  pestana: string,
  valores: Record<string, string | number | boolean>,
): Array<string | number | boolean> {
  const encabezados = encabezadosDe(pestana) ?? [];
  return encabezados.map((col) => (col in valores ? valores[col] : ''));
}

async function inyectarGisSintetico(page: Page, jwt: string) {
  await page.addInitScript((token) => {
    (window as unknown as { google: unknown }).google = {
      accounts: {
        id: {
          initialize(opciones: { callback: (r: { credential: string }) => void }) {
            (window as unknown as { __alGoogle: unknown }).__alGoogle = opciones.callback;
          },
          disableAutoSelect() {},
          renderButton(destino: HTMLElement) {
            destino.innerHTML = '';
            const boton = document.createElement('button');
            boton.type = 'button';
            boton.textContent = 'Acceder con Google';
            boton.onclick = () => {
              const cb = (window as unknown as { __alGoogle?: (r: { credential: string }) => void })
                .__alGoogle;
              if (cb) cb({ credential: token });
            };
            destino.appendChild(boton);
          },
        },
      },
    };
  }, jwt);
}

interface SemillaCuenta {
  sub: string;
  email: string;
  displayName: string;
  grupos: Array<{
    idGrupo: string;
    urlBackend: string;
    aliasFamilia: string;
    rolUltimo: GrupoRegistrado['rolUltimo'];
    activo: boolean;
    ticket: string;
  }>;
  extraCuentas?: Array<{
    sub: string;
    grupos: Array<{
      idGrupo: string;
      urlBackend: string;
      aliasFamilia: string;
      rolUltimo: GrupoRegistrado['rolUltimo'];
      activo: boolean;
      ticket: string;
    }>;
  }>;
}

async function sembrarSesionParticionada(page: Page, semilla: SemillaCuenta) {
  const ahoraIso = new Date().toISOString();
  const cuentas: RegistroGruposV2['cuentas'] = {};
  const tickets: Record<string, string> = {};

  const cargarCuenta = (
    sub: string,
    lista: SemillaCuenta['grupos'],
  ) => {
    const hCuenta = huellaDeCuentaSincrona(SAL_E2E, sub);
    cuentas[hCuenta] = lista.map((g) => ({
      idGrupo: g.idGrupo,
      urlBackend: g.urlBackend,
      aliasFamilia: g.aliasFamilia,
      rolUltimo: g.rolUltimo,
      activo: g.activo,
      estado: 'ACTIVO',
      agregadoEn: ahoraIso,
    }));
    for (const g of lista) {
      const particion = claveParticionSincrona(SAL_E2E, sub, g.urlBackend);
      if (particion) tickets[particion] = g.ticket;
    }
  };

  cargarCuenta(semilla.sub, semilla.grupos);
  for (const extra of semilla.extraCuentas ?? []) {
    cargarCuenta(extra.sub, extra.grupos);
  }

  const activo = semilla.grupos.find((g) => g.activo) ?? semilla.grupos[0];
  const registro: RegistroGruposV2 = {
    v: 2,
    sal: SAL_E2E,
    cuentas,
    legadoAdoptadoPor: huellaDeCuentaSincrona(SAL_E2E, semilla.sub),
  };

  await page.goto('/manifest.json');
  await page.evaluate(
    ({ reg, mapaTickets, usuario, urlActiva }) => {
      localStorage.clear();
      localStorage.setItem('pate:grupos:v2', JSON.stringify(reg));
      localStorage.setItem('pate:sesion:v2', JSON.stringify({ v: 2, tickets: mapaTickets }));
      if (urlActiva) localStorage.setItem('pate:familia:v1', urlActiva);
      localStorage.setItem('pate_salud_active_user', JSON.stringify(usuario));
    },
    {
      reg: registro,
      mapaTickets: tickets,
      urlActiva: activo?.urlBackend ?? null,
      usuario: {
        id: `user-${semilla.sub}`,
        googleId: semilla.sub,
        email: semilla.email,
        displayName: semilla.displayName,
        photoUrl: null,
        provider: 'google',
        createdAt: ahoraIso,
        loggedAt: ahoraIso,
      },
    },
  );
}

async function exigirCeroViolacionesAxe(page: Page, contexto: string) {
  const resultado = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const resumen = resultado.violations.map(
    (v) => `${v.impact ?? 'unknown'}:${v.id}(${v.nodes.length}) -> ${v.nodes.map((n) => n.target.join(' ')).join('; ')}`,
  );
  expect(resultado.violations, `Violaciones WCAG 2.1 AA en ${contexto}:\n${resumen.join('\n')}`).toEqual([]);
}

test.describe('Fase 6 · Aislamiento multi-familia, multicuenta, revocación y accesibilidad', () => {
  test('E2E-1 · navegador compartido multicuenta: Cuenta B entra por /invitacion en 1 clic sin pisar a Cuenta A', async ({ page }) => {
    await bloquearGoogle(page);

    const subA = 'sub-cuenta-a-e2e';
    const subB = 'sub-cuenta-b-e2e';
    const ticketA = crearTicketSintetico('cuenta-a-fam1');
    const ticketB = crearTicketSintetico('cuenta-b-fam2');
    const jwtB = crearJwtSintetico(subB, 'cuenta-b@example.invalid', 'Cuenta B');

    await sembrarSesionParticionada(page, {
      sub: subA,
      email: 'cuenta-a@example.invalid',
      displayName: 'Cuenta A',
      grupos: [
        {
          idGrupo: 'grp-aaaaaaaa0001',
          urlBackend: BACKEND_FAM1,
          aliasFamilia: 'Familia Uno',
          rolUltimo: 'TITULAR',
          activo: true,
          ticket: ticketA,
        },
      ],
    });

    await inyectarGisSintetico(page, jwtB);

    let llamadasFam1ConCuentaB = 0;
    await page.route(BACKEND_FAM1, async (ruta) => {
      const cuerpo = ruta.request().postData() || '';
      if (cuerpo.includes(jwtB) || cuerpo.includes(ticketB)) {
        llamadasFam1ConCuentaB += 1;
      }
      await ruta.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: false, error: 'ACCESO_DENEGADO' }),
      });
    });

    const accionesFam2: string[] = [];
    await page.route(BACKEND_FAM2, async (ruta) => {
      const cuerpo = JSON.parse(ruta.request().postData() || '{}') as { accion?: string };
      const accion = String(cuerpo.accion ?? '');
      accionesFam2.push(accion);

      if (accion === 'aceptarInvitacion') {
        await ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { aceptada: true } }) });
        return;
      }
      if (accion === 'abrirSesion') {
        await ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { ticket: ticketB } }) });
        return;
      }
      if (accion === 'leerExpediente') {
        await ruta.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            data: {
              esquema: 6,
              revision: 1,
              familia: { familiaId: 'fam-2', nombre: 'Familia Dos' },
              miAcceso: {
                email: 'cuenta-b@example.invalid',
                rol: 'CUIDADOR',
                alcanceTotal: true,
                pacientesPermitidos: [],
                pacientePropio: null,
              },
              tablas: {
                PACIENTES: [
                  filaTabla('PACIENTES', {
                    id: 'p-f2-1',
                    tipo: 'HUMANO',
                    nombre: 'Camila FamiliaDos',
                    relacion: 'SELF',
                    activo: 'ACTIVE',
                  }),
                ],
              },
            },
          }),
        });
        return;
      }
      await ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { revision: 1 } }) });
    });

    await page.goto(`/invitacion?t=${TOKEN_INV}&backend=${encodeURIComponent(BACKEND_FAM2)}`);
    await expect(page.getByRole('heading', { name: 'Te han dado acceso al expediente' })).toBeVisible();
    await page.getByRole('checkbox', { name: /Entiendo y acepto el tratamiento confidencial/i }).check();
    await page.getByRole('button', { name: 'Acceder con Google' }).click();

    // Entra en 1 clic directo al expediente sin segundo login y sin caer en ACCESO_DENEGADO.
    await page.waitForURL('**/dashboard', { timeout: 20_000 });
    await expect(page.getByText('Camila')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('heading', { name: /Acceso retirado|no tiene acceso/i })).toHaveCount(0);

    expect(accionesFam2).toContain('aceptarInvitacion');
    expect(accionesFam2).toContain('abrirSesion');
    expect(llamadasFam1ConCuentaB, 'Cuenta B nunca debe enviar su credencial a la hoja de Cuenta A').toBe(0);

    // Verificar partición estricta en pate:grupos:v2 y pate:sesion:v2
    const almacen = await page.evaluate(() => ({
      gruposCrudo: localStorage.getItem('pate:grupos:v2') ?? '',
      sesionCrudo: localStorage.getItem('pate:sesion:v2') ?? '',
    }));

    expect(almacen.gruposCrudo).not.toContain('@');
    expect(almacen.sesionCrudo).not.toContain('@');

    const grupos = JSON.parse(almacen.gruposCrudo) as RegistroGruposV2;
    const sesion = JSON.parse(almacen.sesionCrudo) as { v: number; tickets: Record<string, string> };

    const hA = huellaDeCuentaSincrona(SAL_E2E, subA);
    const hB = huellaDeCuentaSincrona(SAL_E2E, subB);
    expect(grupos.cuentas[hA]?.map((g) => g.urlBackend)).toEqual([BACKEND_FAM1]);
    expect(grupos.cuentas[hB]?.map((g) => g.urlBackend)).toEqual([BACKEND_FAM2]);

    const partA = claveParticionSincrona(SAL_E2E, subA, BACKEND_FAM1)!;
    const partB = claveParticionSincrona(SAL_E2E, subB, BACKEND_FAM2)!;
    expect(sesion.tickets[partA]).toBe(ticketA);
    expect(sesion.tickets[partB]).toBe(ticketB);
  });

  test('E2E-2 · mismo Gmail en 2 familias (CUIDADOR vs LECTOR): cambio en Navbar destruye datos salientes y aplica modo solo lectura', async ({ page }) => {
    await bloquearGoogle(page);

    const subC = 'sub-cuenta-c-e2e';
    const ticketF1 = crearTicketSintetico('c-fam1');
    const ticketF2 = crearTicketSintetico('c-fam2');

    await sembrarSesionParticionada(page, {
      sub: subC,
      email: 'cuenta-c@example.invalid',
      displayName: 'Cuenta C',
      grupos: [
        {
          idGrupo: 'grp-cccccccc0001',
          urlBackend: BACKEND_FAM1,
          aliasFamilia: 'Familia Uno',
          rolUltimo: 'CUIDADOR',
          activo: true,
          ticket: ticketF1,
        },
        {
          idGrupo: 'grp-cccccccc0002',
          urlBackend: BACKEND_FAM2,
          aliasFamilia: 'Familia Dos',
          rolUltimo: 'LECTOR',
          activo: false,
          ticket: ticketF2,
        },
      ],
    });

    await page.route(BACKEND_FAM1, async (ruta) => {
      const cuerpo = JSON.parse(ruta.request().postData() || '{}') as { accion?: string };
      if (cuerpo.accion === 'leerExpediente') {
        await ruta.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            data: {
              esquema: 6,
              revision: 2,
              familia: { familiaId: 'fam-1', nombre: 'Familia Uno' },
              miAcceso: {
                email: 'cuenta-c@example.invalid',
                rol: 'CUIDADOR',
                alcanceTotal: true,
                pacientesPermitidos: [],
                pacientePropio: null,
              },
              tablas: {
                PACIENTES: [
                  filaTabla('PACIENTES', {
                    id: 'p-f1',
                    tipo: 'HUMANO',
                    nombre: 'Elena Cuidador',
                    relacion: 'PARENT',
                    activo: 'ACTIVE',
                  }),
                ],
                CITAS: [
                  filaTabla('CITAS', {
                    id: 'c-f1',
                    paciente_id: 'p-f1',
                    titulo: 'Control Cardiologia F1',
                    especialidad: 'Cardiología',
                    profesional: 'Dra. Uno',
                    institucion: 'Clinica Uno',
                    fecha: '2026-12-10',
                    hora: '09:00',
                    estado: 'SCHEDULED',
                  }),
                ],
              },
            },
          }),
        });
        return;
      }
      await ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { revision: 2 } }) });
    });

    await page.route(BACKEND_FAM2, async (ruta) => {
      const cuerpo = JSON.parse(ruta.request().postData() || '{}') as { accion?: string };
      if (cuerpo.accion === 'leerExpediente') {
        await ruta.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            data: {
              esquema: 6,
              revision: 3,
              familia: { familiaId: 'fam-2', nombre: 'Familia Dos' },
              miAcceso: {
                email: 'cuenta-c@example.invalid',
                rol: 'LECTOR',
                alcanceTotal: true,
                pacientesPermitidos: [],
                pacientePropio: null,
              },
              tablas: {
                PACIENTES: [
                  filaTabla('PACIENTES', {
                    id: 'p-f2',
                    tipo: 'HUMANO',
                    nombre: 'Mateo Lector',
                    relacion: 'CHILD',
                    activo: 'ACTIVE',
                  }),
                ],
                CITAS: [
                  filaTabla('CITAS', {
                    id: 'c-f2',
                    paciente_id: 'p-f2',
                    titulo: 'Control Pediatria F2',
                    especialidad: 'Pediatría',
                    profesional: 'Dr. Dos',
                    institucion: 'Clinica Dos',
                    fecha: '2026-12-15',
                    hora: '10:30',
                    estado: 'SCHEDULED',
                  }),
                ],
                ORDENES: [
                  filaTabla('ORDENES', {
                    id: 'o-f2',
                    paciente_id: 'p-f2',
                    titulo: 'Orden Laboratorio F2',
                    tipo: 'EXAM',
                    profesional: 'Dr. Dos',
                    emitida_en: '2026-11-20',
                    requiere_autorizacion: 'NO',
                    estado: 'AUTHORIZED',
                    autorizacion_estado: 'AUTHORIZED',
                  }),
                ],
              },
            },
          }),
        });
        return;
      }
      await ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { revision: 3 } }) });
    });

    // 1 · En Familia Uno (CUIDADOR): se muestran los datos de F1 y controles de escritura
    await page.goto('/dashboard');
    await expect(page.locator('a[href="/members/p-f1"]').getByText('Elena')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('Modo consulta (solo lectura)')).toHaveCount(0);

    await page.locator('a[href="/members/p-f1"]').first().click();
    await page.waitForURL('**/members/p-f1', { timeout: 15_000 });
    await page.locator('a[href="/members/p-f1/appts"]').first().click();
    await page.waitForURL('**/members/p-f1/appts', { timeout: 15_000 });
    await expect(page.getByText('Control Cardiologia F1')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Programar cita' })).toBeVisible();

    // 2 · Cambiar desde el selector de Navbar a Familia Dos (LECTOR)
    await page.getByRole('link', { name: 'Inicio' }).first().click();
    await page.waitForURL('**/dashboard', { timeout: 15_000 });
    await expect(page.locator('a[href="/members/p-f1"]').getByText('Elena')).toBeVisible({ timeout: 15_000 });
    const selector = page.locator('#selector-familia-escritorio');
    await expect(selector).toBeVisible();
    await selector.selectOption('grp-cccccccc0002');

    // Los datos de Familia Uno desaparecen y aparecen los de Familia Dos con la insignia de solo lectura
    await expect(page.locator('a[href="/members/p-f2"]').getByText('Mateo')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('a[href="/members/p-f1"]')).toHaveCount(0);
    await expect(page.getByRole('complementary').getByText('Modo consulta (solo lectura)')).toBeVisible();

    // 3 · Vistas secundarias en LECTOR: sin botones de edición pero manteniendo Google Calendar sin OAuth
    await page.locator('a[href="/members/p-f2"]').first().click();
    await page.waitForURL('**/members/p-f2', { timeout: 15_000 });
    await page.locator('a[href="/members/p-f2/appts"]').first().click();
    await page.waitForURL('**/members/p-f2/appts', { timeout: 15_000 });
    await expect(page.getByText('Control Pediatria F2')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Programar cita' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Marcar Completada/i })).toHaveCount(0);
    await expect(page.getByRole('link', { name: /Añadir a mi Google Calendar/i })).toBeVisible();

    await page.locator('a[href="/members/p-f2/orders"]').first().click();
    await page.waitForURL('**/members/p-f2/orders', { timeout: 15_000 });
    await expect(page.getByText('Orden Laboratorio F2')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Nueva Orden' })).toHaveCount(0);
  });

  test('E2E-3 · revocación inmediata: ACCESO_DENEGADO marca «Acceso retirado» y permite cambiar a otra familia o retirarla', async ({ page }) => {
    await bloquearGoogle(page);

    const subD = 'sub-cuenta-d-e2e';
    await sembrarSesionParticionada(page, {
      sub: subD,
      email: 'cuenta-d@example.invalid',
      displayName: 'Cuenta D',
      grupos: [
        {
          idGrupo: 'grp-dddddddd0001',
          urlBackend: BACKEND_FAM1,
          aliasFamilia: 'Familia Revocada',
          rolUltimo: 'CUIDADOR',
          activo: true,
          ticket: crearTicketSintetico('d-fam1'),
        },
        {
          idGrupo: 'grp-dddddddd0002',
          urlBackend: BACKEND_FAM2,
          aliasFamilia: 'Familia Activa',
          rolUltimo: 'TITULAR',
          activo: false,
          ticket: crearTicketSintetico('d-fam2'),
        },
      ],
    });

    await page.route(BACKEND_FAM1, async (ruta) => {
      await ruta.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: false, error: 'ACCESO_DENEGADO' }),
      });
    });

    await page.route(BACKEND_FAM2, async (ruta) => {
      const cuerpo = JSON.parse(ruta.request().postData() || '{}') as { accion?: string };
      if (cuerpo.accion === 'leerExpediente') {
        await ruta.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            data: {
              esquema: 6,
              revision: 1,
              familia: { familiaId: 'fam-ok', nombre: 'Familia Activa' },
              miAcceso: {
                email: 'cuenta-d@example.invalid',
                rol: 'TITULAR',
                alcanceTotal: true,
                pacientesPermitidos: [],
                pacientePropio: null,
              },
              tablas: {
                PACIENTES: [
                  filaTabla('PACIENTES', {
                    id: 'p-ok',
                    tipo: 'HUMANO',
                    nombre: 'Sofia Activa',
                    relacion: 'SELF',
                    activo: 'ACTIVE',
                  }),
                ],
              },
            },
          }),
        });
        return;
      }
      await ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { revision: 1 } }) });
    });

    await page.goto('/dashboard');
    await expect(page.getByRole('heading', { name: 'Acceso retirado' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('button', { name: 'Quitar «Familia Revocada» de mi lista' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cambiar a Familia Activa' })).toBeVisible();

    // Escapa limpiamente a la otra familia activa sin quedar atrapado
    await page.getByRole('button', { name: 'Cambiar a Familia Activa' }).click();
    await expect(page.getByText('Sofia')).toBeVisible({ timeout: 15_000 });

    // Volver al grupo revocado y quitarlo de la lista
    await page.locator('#selector-familia-escritorio').selectOption('grp-dddddddd0001');
    await expect(page.getByRole('heading', { name: 'Acceso retirado' })).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Quitar «Familia Revocada» de mi lista' }).click();
    await expect(page.getByText('Sofia')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('#selector-familia-escritorio')).toHaveCount(0);
  });

  test('E2E-4 · recuperación multidispositivo en contexto limpio: enlace ya usado y enlace permanente ?hoja=', async ({ browser, baseURL }) => {
    const subE = 'sub-cuenta-e-e2e';
    const jwtE = crearJwtSintetico(subE, 'cuenta-e@example.invalid', 'Cuenta E');
    const ticketE = crearTicketSintetico('cuenta-e-rec');

    // ── Subcaso 4a: enlace /invitacion ya consumido (INVITACION_YA_USADA) ──
    const ctx1 = await browser.newContext({ baseURL });
    try {
      const page1 = await ctx1.newPage();
      await bloquearGoogle(page1);
      await inyectarGisSintetico(page1, jwtE);

      await page1.route(BACKEND_FAM1, async (ruta) => {
        const cuerpo = JSON.parse(ruta.request().postData() || '{}') as { accion?: string };
        if (cuerpo.accion === 'aceptarInvitacion') {
          await ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'INVITACION_YA_USADA' }) });
          return;
        }
        if (cuerpo.accion === 'abrirSesion') {
          await ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { ticket: ticketE } }) });
          return;
        }
        if (cuerpo.accion === 'leerExpediente') {
          await ruta.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              ok: true,
              data: {
                esquema: 6,
                revision: 1,
                familia: { familiaId: 'fam-rec', nombre: 'Familia Recuperada' },
                miAcceso: {
                  email: 'cuenta-e@example.invalid',
                  rol: 'CUIDADOR',
                  alcanceTotal: true,
                  pacientesPermitidos: [],
                  pacientePropio: null,
                },
                tablas: {
                  PACIENTES: [
                    filaTabla('PACIENTES', {
                      id: 'p-rec-a',
                      tipo: 'HUMANO',
                      nombre: 'Lucia EnlaceUsado',
                      relacion: 'SELF',
                      activo: 'ACTIVE',
                    }),
                  ],
                },
              },
            }),
          });
          return;
        }
        await ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { revision: 1 } }) });
      });

      await page1.goto(`/invitacion?t=${TOKEN_INV}&backend=${encodeURIComponent(BACKEND_FAM1)}`);
      await page1.getByRole('checkbox', { name: /Entiendo y acepto el tratamiento confidencial/i }).check();
      await page1.getByRole('button', { name: 'Acceder con Google' }).click();

      await page1.waitForURL('**/dashboard', { timeout: 20_000 });
      await expect(page1.getByText('Lucia')).toBeVisible({ timeout: 15_000 });

      const grupos1 = await page1.evaluate(() => localStorage.getItem('pate:grupos:v2') ?? '');
      expect(grupos1).toContain(BACKEND_FAM1);
    } finally {
      await ctx1.close();
    }

    // ── Subcaso 4b: enlace permanente /?hoja=… en otro dispositivo limpio ──
    const ctx2 = await browser.newContext({ baseURL });
    try {
      const page2 = await ctx2.newPage();
      await bloquearGoogle(page2);
      await inyectarGisSintetico(page2, jwtE);

      await page2.route(BACKEND_FAM1, async (ruta) => {
        const cuerpo = JSON.parse(ruta.request().postData() || '{}') as { accion?: string };
        if (cuerpo.accion === 'abrirSesion') {
          await ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { ticket: ticketE } }) });
          return;
        }
        if (cuerpo.accion === 'leerExpediente') {
          await ruta.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              ok: true,
              data: {
                esquema: 6,
                revision: 1,
                familia: { familiaId: 'fam-rec', nombre: 'Familia Recuperada' },
                miAcceso: {
                  email: 'cuenta-e@example.invalid',
                  rol: 'TITULAR',
                  alcanceTotal: true,
                  pacientesPermitidos: [],
                  pacientePropio: null,
                },
                tablas: {
                  PACIENTES: [
                    filaTabla('PACIENTES', {
                      id: 'p-rec-b',
                      tipo: 'HUMANO',
                      nombre: 'Andres HojaPermanente',
                      relacion: 'SELF',
                      activo: 'ACTIVE',
                    }),
                  ],
                },
              },
            }),
          });
          return;
        }
        await ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { revision: 1 } }) });
      });

      await page2.goto(`/?hoja=${encodeURIComponent(BACKEND_FAM1)}`);
      await page2.waitForURL('**/invitacion?hoja=**', { timeout: 15_000 });
      await expect(page2.getByRole('heading', { name: 'Conectar este dispositivo' })).toBeVisible();
      await page2.getByRole('button', { name: 'Acceder con Google' }).click();

      await page2.waitForURL('**/dashboard', { timeout: 20_000 });
      await expect(page2.getByText('Andres')).toBeVisible({ timeout: 15_000 });

      const almacen2 = await page2.evaluate(() => ({
        grupos: localStorage.getItem('pate:grupos:v2') ?? '',
        sesion: localStorage.getItem('pate:sesion:v2') ?? '',
      }));
      expect(almacen2.grupos).toContain(BACKEND_FAM1);
      expect(almacen2.sesion).toContain('pt1.');
    } finally {
      await ctx2.close();
    }
  });

  test('E2E-A11Y · cero violaciones WCAG 2.1 AA en /invitacion, /crear-expediente, selector Navbar y PanelAccesosFamiliares', async ({ page }) => {
    await bloquearGoogle(page);
    const jwtA11y = crearJwtSintetico('sub-a11y', 'titular-a11y@example.invalid', 'Titular A11Y');
    await inyectarGisSintetico(page, jwtA11y);

    // 1 · /invitacion (antes y después de aceptar Ley 1581)
    await page.goto(`/invitacion?t=${TOKEN_INV}&backend=${encodeURIComponent(BACKEND_FAM1)}`);
    await expect(page.getByRole('heading', { name: 'Te han dado acceso al expediente' })).toBeVisible();
    await exigirCeroViolacionesAxe(page, '/invitacion (inicial)');
    await page.getByRole('checkbox', { name: /Entiendo y acepto el tratamiento confidencial/i }).check();
    await expect(page.getByRole('button', { name: 'Acceder con Google' })).toBeVisible();
    await exigirCeroViolacionesAxe(page, '/invitacion (con botón Google)');

    // 2 · /crear-expediente (con autorización marcada y guías Errata E-1 / ANYONE_ANONYMOUS)
    await page.goto('/crear-expediente');
    await page.getByRole('checkbox', { name: /Autorizo el tratamiento/i }).check();
    await expect(page.getByRole('link', { name: /Hacer mi copia de la plantilla/i })).toBeVisible();
    await exigirCeroViolacionesAxe(page, '/crear-expediente');

    // 3 · Selector de familia en Navbar + 4 · PanelAccesosFamiliares en Ajustes como TITULAR
    await sembrarSesionParticionada(page, {
      sub: 'sub-a11y',
      email: 'titular-a11y@example.invalid',
      displayName: 'Titular A11Y',
      grupos: [
        {
          idGrupo: 'grp-aaaaaaaa1111',
          urlBackend: BACKEND_FAM1,
          aliasFamilia: 'Familia Titular',
          rolUltimo: 'TITULAR',
          activo: true,
          ticket: crearTicketSintetico('a11y-1'),
        },
        {
          idGrupo: 'grp-aaaaaaaa2222',
          urlBackend: BACKEND_FAM2,
          aliasFamilia: 'Familia Padres',
          rolUltimo: 'CUIDADOR',
          activo: false,
          ticket: crearTicketSintetico('a11y-2'),
        },
      ],
    });

    await page.route(BACKEND_FAM1, async (ruta) => {
      const cuerpo = JSON.parse(ruta.request().postData() || '{}') as { accion?: string };
      if (cuerpo.accion === 'leerExpediente') {
        await ruta.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            data: {
              esquema: 6,
              revision: 1,
              familia: { familiaId: 'fam-a11y', nombre: 'Familia Titular' },
              miAcceso: {
                email: 'titular-a11y@example.invalid',
                rol: 'TITULAR',
                alcanceTotal: true,
                pacientesPermitidos: [],
                pacientePropio: null,
              },
              tablas: {
                PACIENTES: [
                  filaTabla('PACIENTES', {
                    id: 'p-a11y',
                    tipo: 'HUMANO',
                    nombre: 'Valentina Accesible',
                    relacion: 'CHILD',
                    activo: 'ACTIVE',
                  }),
                ],
              },
            },
          }),
        });
        return;
      }
      if (cuerpo.accion === 'listarAccesos') {
        await ruta.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            data: {
              accesos: [
                { email: 'titular-a11y@example.invalid', rol: 'TITULAR', pacientes: '*', estado: 'ACTIVO' },
                { email: 'familiar-a11y@example.invalid', rol: 'LECTOR', pacientes: '*', estado: 'ACTIVO' },
              ],
            },
          }),
        });
        return;
      }
      await ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { revision: 1 } }) });
    });

    await page.goto('/dashboard');
    await expect(page.locator('#selector-familia-escritorio')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('Valentina')).toBeVisible({ timeout: 15_000 });
    await exigirCeroViolacionesAxe(page, '/dashboard con selector de familia en Navbar');

    await page.getByRole('link', { name: 'Ajustes' }).first().click();
    await page.waitForURL('**/settings**', { timeout: 15_000 });
    const panel = page.locator('#invitaciones');
    await expect(panel.getByText('familiar-a11y@example.invalid')).toBeVisible({ timeout: 20_000 });
    await exigirCeroViolacionesAxe(page, '/settings#invitaciones (PanelAccesosFamiliares)');
  });
});
