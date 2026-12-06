import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { bloquearGoogle } from './apoyo';
import { encabezadosDe } from '../src/lib/planInstalacion';
import { agregarOActivarGrupo } from '../src/lib/registroGrupos';

/**
 * E2E · Persistencia de sesión ante F5, cierre/reapertura de pestaña,
 * expiración/revocación, fallo de red con reintento y cierre de sesión explícito.
 *
 * 100 % cuentas y datos ficticios (`*.example.invalid`, `/macros/s/AKfycbSINTETICO…`),
 * cero tráfico real hacia Google.
 */

const BACKEND_SESION = 'https://script.google.com/macros/s/AKfycbSINTETICOSESIONPERSIST01/exec';
const SUB_TITULAR = 'sub-titular-persistencia-01';
const EMAIL_TITULAR = 'titular.sesion@example.invalid';
const NOMBRE_TITULAR = 'Titular Ficticio';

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

function crearTicketOpaco(sid: string, expMs: number): string {
  const iat = Math.min(Date.now() - 1_000, expMs - 60_000);
  return `pt1.${b64u({
    v: 1,
    h: `s1_${sid}`,
    iat,
    exp: expMs,
  })}.firma-opaca-${sid}`;
}

function filaTabla(
  pestana: string,
  valores: Record<string, string | number | boolean>,
): Array<string | number | boolean> {
  const encabezados = encabezadosDe(pestana) ?? [];
  return encabezados.map((col) => (col in valores ? valores[col] : ''));
}

async function exigirCeroViolacionesAxe(page: Page, contexto: string) {
  const resultado = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const resumen = resultado.violations.map(
    (v) =>
      `${v.impact ?? 'unknown'}:${v.id}(${v.nodes.length}) -> ${v.nodes.map((n) => n.target.join(' ')).join('; ')}`,
  );
  expect(
    resultado.violations,
    `Violaciones WCAG 2.1 AA en ${contexto}:\n${resumen.join('\n')}`,
  ).toEqual([]);
}

async function inyectarGisEnContexto(context: BrowserContext, jwt: string) {
  await context.addInitScript((token) => {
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

function armarExpedienteSintetico() {
  return {
    esquema: 6,
    revision: 7,
    familia: { familiaId: 'fam-persist-1', nombre: 'Familia Ficticia' },
    miAcceso: {
      email: EMAIL_TITULAR,
      rol: 'TITULAR',
      alcanceTotal: true,
      pacientesPermitidos: [],
      pacientePropio: 'pac-persist-1',
    },
    tablas: {
      PACIENTES: [
        filaTabla('PACIENTES', {
          id: 'pac-persist-1',
          tipo: 'HUMANO',
          nombre: 'Elena Ficticia',
          relacion: 'SELF',
          activo: 'ACTIVE',
        }),
      ],
    },
  };
}

test.describe('Persistencia quirúrgica de sesión (F5, reapertura, expiración, red y cierre)', () => {
  test('P1 + P2 · Login con Google persiste solo token opaco, sobrevive F5 y cierre/reapertura de pestaña sin volver a pedir correo', async ({
    context,
    page,
  }) => {
    const jwt = crearJwtSintetico(SUB_TITULAR, EMAIL_TITULAR, NOMBRE_TITULAR);
    const ticketEmitido = crearTicketOpaco('uuidficticio0001aabbccddeeff0011', Date.now() + 30 * 86_400_000);
    const sesionesActivas = new Set<string>([ticketEmitido]);
    const accionesRecibidas: string[] = [];

    await inyectarGisEnContexto(context, jwt);
    await context.route('https://accounts.google.com/**', (r) => r.abort());
    await context.route(BACKEND_SESION, async (route) => {
      const cuerpo = JSON.parse(route.request().postData() ?? '{}') as {
        accion?: string;
        idToken?: string;
      };
      accionesRecibidas.push(String(cuerpo.accion));

      if (cuerpo.accion === 'abrirSesion') {
        expect(cuerpo.idToken).toBe(jwt);
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            data: { ticket: ticketEmitido, expira: Date.now() + 30 * 86_400_000 },
          }),
        });
      }

      if (cuerpo.accion === 'validarSesion') {
        if (!cuerpo.idToken || !sesionesActivas.has(cuerpo.idToken)) {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ ok: false, error: 'TOKEN_INVALIDO' }),
          });
        }
        // Pausa breve para observar «Verificando sesión...»
        await new Promise((r) => setTimeout(r, 150));
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            data: {
              valida: true,
              email: EMAIL_TITULAR,
              sub: SUB_TITULAR,
              nombre: NOMBRE_TITULAR,
              rol: 'TITULAR',
              alcanceTotal: true,
              pacientePropio: 'pac-persist-1',
              expira: Date.now() + 30 * 86_400_000,
            },
          }),
        });
      }

      if (cuerpo.accion === 'leerExpediente') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, data: armarExpedienteSintetico() }),
        });
      }

      if (cuerpo.accion === 'obtenerRevision') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, data: { revision: 7 } }),
        });
      }

      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, data: {} }),
      });
    });

    // Sembrar solo el vínculo del grupo familiar (sin sesión ni usuario activo)
    const semillaGrupo = (() => {
      const mem: Record<string, string> = {};
      const store = {
        getItem: (k: string) => mem[k] ?? null,
        setItem: (k: string, v: string) => {
          mem[k] = v;
        },
        removeItem: (k: string) => {
          delete mem[k];
        },
      };
      agregarOActivarGrupo(store, SUB_TITULAR, {
        urlBackend: BACKEND_SESION,
        aliasFamilia: 'Familia Ficticia',
        rolUltimo: 'TITULAR',
      });
      return mem;
    })();

    await page.goto('/manifest.json');
    await page.evaluate((datos) => {
      localStorage.clear();
      for (const [k, v] of Object.entries(datos)) {
        localStorage.setItem(k, v);
      }
    }, semillaGrupo);

    // 1) Inicio de sesión inicial en /login
    await page.goto('/login');
    await page.getByRole('button', { name: 'Acceder con Google' }).click();
    await expect(page).toHaveURL(/\/dashboard/);
    await expect(page.getByText('Elena', { exact: true }).first()).toBeVisible();

    // Esperar a que `abrirSesion` persista `pate:sesion:v2` y verificar 0 PII en localStorage
    await expect
      .poll(async () => page.evaluate(() => localStorage.getItem('pate:sesion:v2')))
      .not.toBeNull();

    const volcadoStorage = await page.evaluate(() => {
      const entries: Record<string, string> = {};
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k) entries[k] = localStorage.getItem(k) ?? '';
      }
      return entries;
    });
    expect(volcadoStorage['pate:sesion:v2']).toContain(ticketEmitido);
    expect(volcadoStorage['pate:sesion:v2']).not.toMatch(/titular\.sesion|example\.invalid|sub-titular|@/i);
    expect(volcadoStorage['pate_salud_active_user']).toBeUndefined();

    // 2) Recarga completa F5 (`page.reload()`): muestra «Verificando sesión...» y entra directo sin pasar por /login
    const recarga = page.reload();
    await expect(page.getByText('Verificando sesión...')).toBeVisible();
    await recarga;
    await expect(page).toHaveURL(/\/dashboard/);
    await expect(page.getByText('Elena', { exact: true }).first()).toBeVisible();
    expect(accionesRecibidas).toContain('validarSesion');

    // 3) Cerrar pestaña y abrir una pestaña nueva en `/` dentro del mismo contexto de navegador
    await page.close();
    const nuevaPestana = await context.newPage();
    await nuevaPestana.goto('/');
    await expect(nuevaPestana).toHaveURL(/\/dashboard/);
    await expect(nuevaPestana.getByText('Elena', { exact: true }).first()).toBeVisible();
  });

  test('P3 · Token revocado o expirado al recargar limpia el almacenamiento y redirige a /login con aviso claro y 0 violaciones axe', async ({
    page,
  }) => {
    await bloquearGoogle(page);
    const ticketRevocado = crearTicketOpaco('uuidrevocado0002aabbccddeeff0022', Date.now() + 5 * 86_400_000);

    await page.route(BACKEND_SESION, async (route) => {
      const cuerpo = JSON.parse(route.request().postData() ?? '{}') as { accion?: string };
      if (cuerpo.accion === 'validarSesion') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: false, error: 'TOKEN_INVALIDO' }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: false, error: 'TOKEN_INVALIDO' }),
      });
    });

    const mem: Record<string, string> = {};
    const store = {
      getItem: (k: string) => mem[k] ?? null,
      setItem: (k: string, v: string) => {
        mem[k] = v;
      },
      removeItem: (k: string) => {
        delete mem[k];
      },
    };
    agregarOActivarGrupo(store, SUB_TITULAR, {
      urlBackend: BACKEND_SESION,
      aliasFamilia: 'Familia Ficticia',
      rolUltimo: 'TITULAR',
    });

    // Calcular partición usando el mismo registro generado
    const reg = JSON.parse(mem['pate:grupos:v2']) as {
      sal: string;
      cuentas: Record<string, Array<{ urlBackend: string }>>;
    };
    const hCuenta = Object.keys(reg.cuentas)[0];
    const { huellaDeBackendSincrona } = await import('../src/lib/registroGrupos');
    const particion = `${hCuenta}:${huellaDeBackendSincrona(reg.sal, BACKEND_SESION)}`;
    mem['pate:sesion:v2'] = JSON.stringify({
      v: 2,
      tickets: { [particion]: ticketRevocado },
      activa: particion,
    });
    mem[`pate:cache:v2:${particion}`] = JSON.stringify({ datosClinicosEnCache: true });

    await page.goto('/manifest.json');
    await page.evaluate((datos) => {
      localStorage.clear();
      for (const [k, v] of Object.entries(datos)) {
        localStorage.setItem(k, v);
      }
    }, mem);

    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/login/);
    await expect(
      page.getByRole('alert').filter({ hasText: /sesión expiró o fue cerrada/i }),
    ).toBeVisible();

    const estadoTrasPurga = await page.evaluate((claveCache) => {
      return {
        sesion: localStorage.getItem('pate:sesion:v2'),
        cache: localStorage.getItem(claveCache),
      };
    }, `pate:cache:v2:${particion}`);
    expect(estadoTrasPurga.sesion).toBeNull();
    expect(estadoTrasPurga.cache).toBeNull();

    await exigirCeroViolacionesAxe(page, 'login con aviso de sesión expirada');
  });

  test('P4 · Fallo de red al recargar NO borra el token ni cierra sesión, permite reintentar y cumple WCAG 2.1 AA', async ({
    page,
  }) => {
    await bloquearGoogle(page);
    const ticketValido = crearTicketOpaco('uuidredfallo0003aabbccddeeff0033', Date.now() + 20 * 86_400_000);
    let sinRed = true;

    await page.route(BACKEND_SESION, async (route) => {
      if (sinRed) {
        return route.abort('failed');
      }
      const cuerpo = JSON.parse(route.request().postData() ?? '{}') as { accion?: string };
      if (cuerpo.accion === 'validarSesion') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            data: {
              valida: true,
              email: EMAIL_TITULAR,
              sub: SUB_TITULAR,
              nombre: NOMBRE_TITULAR,
              rol: 'TITULAR',
              alcanceTotal: true,
              pacientePropio: 'pac-persist-1',
              expira: Date.now() + 20 * 86_400_000,
            },
          }),
        });
      }
      if (cuerpo.accion === 'leerExpediente') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, data: armarExpedienteSintetico() }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, data: { revision: 7 } }),
      });
    });

    const mem: Record<string, string> = {};
    const store = {
      getItem: (k: string) => mem[k] ?? null,
      setItem: (k: string, v: string) => {
        mem[k] = v;
      },
      removeItem: (k: string) => {
        delete mem[k];
      },
    };
    agregarOActivarGrupo(store, SUB_TITULAR, {
      urlBackend: BACKEND_SESION,
      aliasFamilia: 'Familia Ficticia',
      rolUltimo: 'TITULAR',
    });
    const reg = JSON.parse(mem['pate:grupos:v2']) as {
      sal: string;
      cuentas: Record<string, Array<{ urlBackend: string }>>;
    };
    const hCuenta = Object.keys(reg.cuentas)[0];
    const { huellaDeBackendSincrona } = await import('../src/lib/registroGrupos');
    const particion = `${hCuenta}:${huellaDeBackendSincrona(reg.sal, BACKEND_SESION)}`;
    mem['pate:sesion:v2'] = JSON.stringify({
      v: 2,
      tickets: { [particion]: ticketValido },
      activa: particion,
    });

    await page.goto('/manifest.json');
    await page.evaluate((datos) => {
      localStorage.clear();
      for (const [k, v] of Object.entries(datos)) {
        localStorage.setItem(k, v);
      }
    }, mem);

    await page.goto('/dashboard');
    await expect(page.getByRole('heading', { name: 'No pudimos verificar tu sesión' })).toBeVisible();
    await exigirCeroViolacionesAxe(page, 'pantalla de error de red al verificar sesión');

    // El token sigue intacto en localStorage
    const sesionConservada = await page.evaluate(() => localStorage.getItem('pate:sesion:v2'));
    expect(sesionConservada).toContain(ticketValido);

    // Vuelve la red y el usuario pulsa «Reintentar conexión»
    sinRed = false;
    await page.getByRole('button', { name: 'Reintentar conexión' }).click();
    await expect(page).toHaveURL(/\/dashboard/);
    await expect(page.getByText('Elena', { exact: true }).first()).toBeVisible();
  });

  test('P5 · Botón «Cerrar Sesión» invoca cerrarSesion en el servidor, borra el token local y vuelve a /login', async ({
    page,
  }) => {
    await bloquearGoogle(page);
    const ticketCerrar = crearTicketOpaco('uuidcerrar0004aabbccddeeff0044', Date.now() + 25 * 86_400_000);
    const revocadosEnServidor: string[] = [];

    await page.route(BACKEND_SESION, async (route) => {
      const cuerpo = JSON.parse(route.request().postData() ?? '{}') as {
        accion?: string;
        idToken?: string;
      };
      if (cuerpo.accion === 'validarSesion') {
        if (!cuerpo.idToken || revocadosEnServidor.includes(cuerpo.idToken)) {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ ok: false, error: 'TOKEN_INVALIDO' }),
          });
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            data: {
              valida: true,
              email: EMAIL_TITULAR,
              sub: SUB_TITULAR,
              nombre: NOMBRE_TITULAR,
              rol: 'TITULAR',
              alcanceTotal: true,
              pacientePropio: 'pac-persist-1',
              expira: Date.now() + 25 * 86_400_000,
            },
          }),
        });
      }
      if (cuerpo.accion === 'cerrarSesion') {
        if (cuerpo.idToken) revocadosEnServidor.push(cuerpo.idToken);
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, data: { cerrada: true } }),
        });
      }
      if (cuerpo.accion === 'leerExpediente') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, data: armarExpedienteSintetico() }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, data: { revision: 7 } }),
      });
    });

    const mem: Record<string, string> = {};
    const store = {
      getItem: (k: string) => mem[k] ?? null,
      setItem: (k: string, v: string) => {
        mem[k] = v;
      },
      removeItem: (k: string) => {
        delete mem[k];
      },
    };
    agregarOActivarGrupo(store, SUB_TITULAR, {
      urlBackend: BACKEND_SESION,
      aliasFamilia: 'Familia Ficticia',
      rolUltimo: 'TITULAR',
    });
    const reg = JSON.parse(mem['pate:grupos:v2']) as {
      sal: string;
      cuentas: Record<string, Array<{ urlBackend: string }>>;
    };
    const hCuenta = Object.keys(reg.cuentas)[0];
    const { huellaDeBackendSincrona } = await import('../src/lib/registroGrupos');
    const particion = `${hCuenta}:${huellaDeBackendSincrona(reg.sal, BACKEND_SESION)}`;
    mem['pate:sesion:v2'] = JSON.stringify({
      v: 2,
      tickets: { [particion]: ticketCerrar },
      activa: particion,
    });

    await page.goto('/manifest.json');
    await page.evaluate((datos) => {
      localStorage.clear();
      for (const [k, v] of Object.entries(datos)) {
        localStorage.setItem(k, v);
      }
    }, mem);

    await page.goto('/dashboard');
    await expect(page.getByText('Elena', { exact: true }).first()).toBeVisible();

    // Clic en el botón visible «Cerrar Sesión»
    await page.getByRole('button', { name: /cerrar sesi[oó]n/i }).first().click();
    await expect(page).toHaveURL(/\/login/);

    expect(revocadosEnServidor).toContain(ticketCerrar);
    const sesionPostCierre = await page.evaluate(() => localStorage.getItem('pate:sesion:v2'));
    expect(sesionPostCierre).toBeNull();

    // Una nueva recarga F5 se queda limpiamente en /login
    await page.reload();
    await expect(page).toHaveURL(/\/login/);
  });
});
