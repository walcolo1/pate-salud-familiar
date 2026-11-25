import { test, expect, type Page } from '@playwright/test';
import { bloquearGoogle } from './apoyo';

/**
 * E2E · `/invitacion` (Bloque E, E9).
 *
 * Es la única ruta pública que recibe una URL de un desconocido y luego le
 * habla, así que la mitad de estas pruebas son sobre lo que **no** hace.
 *
 * Ningún token, correo ni identificador de aquí corresponde a nada real, y
 * ninguna prueba sale a la red: el backend está interceptado.
 */

/** Un token con la forma exacta que exige el backend. Inventado. */
const TOKEN = 'a'.repeat(32) + 'b'.repeat(32);

/** Un `/exec` con la forma correcta, apuntando a ninguna parte. */
const BACKEND = 'https://script.google.com/macros/s/AKfycbFALSO0123456789abcdefgh/exec';

const enlace = (t = TOKEN, backend = BACKEND) =>
  `/invitacion?t=${t}&backend=${encodeURIComponent(backend)}`;

/** Un JWT sintético sin firma con la forma que espera `decodeGoogleToken`. */
function crearJwtSintetico(sub = 'sub-invitacion-e2e', email = 'invitada@example.invalid', name = 'Invitada E2E') {
  const b64u = (obj: unknown) =>
    Buffer.from(JSON.stringify(obj), 'utf8')
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  const exp = Math.floor((Date.now() + 3_600_000) / 1000);
  return `${b64u({ alg: 'none', typ: 'JWT' })}.${b64u({ sub, email, name, exp })}.firma-sintetica`;
}

/** Un ticket sintético válido para `pate:sesion:v2`. */
function crearTicketSintetico() {
  const b64u = (obj: unknown) =>
    Buffer.from(JSON.stringify(obj), 'utf8')
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  const ahora = Date.now();
  return `pt1.${b64u({ v: 1, h: 'huella-sintetica-invitacion-0123456789', iat: ahora, exp: ahora + 29 * 86_400_000 })}.firma`;
}

/**
 * Un Google Identity Services de mentira.
 *
 * Pinta un botón de verdad para que se pueda pulsar y, al pulsarlo, entrega la
 * credencial igual que haría Google. Lo que se prueba es lo que la aplicación
 * hace con ella, no el inicio de sesión de Google.
 */
async function googleDeMentira(page: Page, credencial = crearJwtSintetico()) {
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
  }, credencial);
}

/** Contesta al backend con lo que se le diga, sin salir a la red. */
async function backendResponde(page: Page, cuerpo: unknown, tipo = 'application/json') {
  await page.route(BACKEND, (ruta) =>
    ruta.fulfill({
      status: 200,
      contentType: tipo,
      body: typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo),
    }),
  );
}

async function aceptarAvisoYEntrar(page: Page) {
  await page.getByRole('checkbox', { name: /Entiendo y acepto el tratamiento confidencial/i }).check();
  await page.getByRole('button', { name: 'Acceder con Google' }).click();
}

test.describe('E9 · aceptar una invitación', () => {
  test.beforeEach(async ({ page }) => {
    await bloquearGoogle(page);
    await googleDeMentira(page);
  });

  test('I1 · un enlace sin parámetros no llega a pedir nada', async ({ page }) => {
    await page.goto('/invitacion');
    await expect(page.getByRole('heading', { name: 'Este enlace está incompleto' })).toBeVisible();
    // Ofrecer «volver a intentar» sobre un enlace roto es una promesa falsa.
    await expect(page.getByRole('button', { name: 'Cambiar de cuenta de Google' })).toHaveCount(0);
  });

  test('I2 · un backend que no es de Apps Script NO recibe ninguna petición', async ({ page }) => {
    // El ataque que esta ruta tiene que parar: con un backend arbitrario, la
    // aplicación mandaría el id_token del usuario a donde diga quien escribió
    // el enlace, con nuestra marca en la barra y la pantalla de Google de
    // verdad. Un phishing que no necesita imitar nada.
    const intentos: string[] = [];
    await page.route('**/*', (ruta) => {
      // Por el HOST de destino, no por «contiene». La propia navegación lleva
      // `malo.example` dentro de la cadena de consulta, y contarla sería dar
      // por bueno un fallo que no existe... o al revés, esconder uno que sí.
      const destino = new URL(ruta.request().url());
      if (destino.hostname === 'malo.example') intentos.push(destino.href);
      return ruta.continue();
    });

    await page.goto(`/invitacion?t=${TOKEN}&backend=${encodeURIComponent('https://malo.example/robar')}`);

    await expect(page.getByRole('heading', { name: 'Este enlace no es de fiar' })).toBeVisible();
    expect(intentos, 'se contactó con el sitio del enlace').toEqual([]);
    // Y tampoco se pinta el botón de Google: no hay nada que firmar.
    await expect(page.getByRole('button', { name: 'Acceder con Google' })).toHaveCount(0);
  });

  test('I3 · con el enlace bueno, muestra aviso Ley 1581 y habilita Google al aceptarlo', async ({ page }) => {
    await page.goto(enlace());
    await expect(page.getByRole('heading', { name: 'Te han dado acceso al expediente' })).toBeVisible();
    // La causa número uno de fallo es entrar con la cuenta que hubiera abierta.
    await expect(page.getByText('la misma cuenta Gmail')).toBeVisible();
    // Antes de aceptar el aviso de confidencialidad no se muestra el botón de Google.
    await expect(page.getByRole('button', { name: 'Acceder con Google' })).toHaveCount(0);
    await page.getByRole('checkbox', { name: /Entiendo y acepto el tratamiento confidencial/i }).check();
    await expect(page.getByRole('button', { name: 'Acceder con Google' })).toBeVisible();
  });

  test('I4 · aceptada: entra en un solo clic, guarda grupo y ticket particionado sin id_token ni token', async ({ page }) => {
    const jwt = crearJwtSintetico();
    const ticket = crearTicketSintetico();
    await googleDeMentira(page, jwt);

    await page.route(BACKEND, async (ruta) => {
      const cuerpo = JSON.parse(ruta.request().postData() || '{}') as { accion?: string };
      if (cuerpo.accion === 'aceptarInvitacion') {
        await ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { aceptada: true } }) });
        return;
      }
      if (cuerpo.accion === 'abrirSesion') {
        await ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { ticket } }) });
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
              familia: { familiaId: 'fam-i4', nombre: 'Familia Invitada' },
              miAcceso: { email: 'invitada@example.invalid', rol: 'CUIDADOR', alcanceTotal: true, pacientesPermitidos: [], pacientePropio: null },
              tablas: { PACIENTES: [['p-i4', 'HUMANO', 'Valeria Invitada', 'SELF', 'ACTIVE', '', '', '', '', '']] },
            },
          }),
        });
        return;
      }
      await ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { revision: 1 } }) });
    });

    await page.goto(enlace());
    await aceptarAvisoYEntrar(page);

    // Entra directo al dashboard en un solo clic, sin pedir un segundo login.
    await page.waitForURL('**/dashboard', { timeout: 20_000 });
    await expect(page.getByText('Valeria')).toBeVisible({ timeout: 15_000 });

    const guardado = await page.evaluate(() => ({
      familia: localStorage.getItem('pate:familia:v1') ?? '',
      grupos: localStorage.getItem('pate:grupos:v2') ?? '',
      sesion: localStorage.getItem('pate:sesion:v2') ?? '',
      todo: JSON.stringify({ ...localStorage }),
    }));
    expect(guardado.familia).toBe(BACKEND);
    expect(guardado.grupos).toContain(BACKEND);
    expect(guardado.sesion).toContain('pt1.');

    // Ni el id_token ni el token de invitación quedan en almacenamiento local;
    // y los registros pate:grupos:v2 y pate:sesion:v2 jamás guardan correos.
    expect(guardado.todo, 'se guardó el id_token').not.toContain(jwt);
    expect(guardado.todo, 'se guardó el token de la invitación').not.toContain(TOKEN);
    expect(guardado.grupos).not.toMatch(/@/);
    expect(guardado.sesion).not.toMatch(/@/);
  });

  test('I5 · cuenta equivocada: informa la cuenta usada sin revelar para quién era la invitación', async ({ page }) => {
    await backendResponde(page, { ok: false, error: 'INVITACION_DESTINATARIO_INVALIDO' });

    await page.goto(enlace());
    await aceptarAvisoYEntrar(page);

    await expect(page.getByRole('heading', { name: 'Estás en la cuenta equivocada' })).toBeVisible();
    await expect(page.getByText('Intentaste entrar con')).toBeVisible();
    await expect(page.getByText('invitada@example.invalid')).toBeVisible();
    // Reintentar aquí sí sirve: se cambia de cuenta y se vuelve a probar.
    await expect(page.getByRole('button', { name: 'Cambiar de cuenta de Google' })).toBeVisible();

    const texto = (await page.locator('main').innerText()).toLowerCase();
    const correosEnPantalla = texto.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/g) ?? [];
    expect(correosEnPantalla, 'solo puede mostrarse la cuenta con la que intentó entrar').toEqual([
      'invitada@example.invalid',
    ]);
  });

  test('I6 · caducada: no ofrece reintentar', async ({ page }) => {
    await backendResponde(page, { ok: false, error: 'INVITACION_EXPIRADA' });

    await page.goto(enlace());
    await aceptarAvisoYEntrar(page);

    await expect(page.getByRole('heading', { name: 'El enlace caducó' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cambiar de cuenta de Google' })).toHaveCount(0);
  });

  test('I7 · una respuesta que no se entiende NO es una bienvenida', async ({ page }) => {
    // El fallo clásico de estas pantallas: dar por buena cualquier respuesta
    // que no traiga un error. Un HTML de sesión caducada de Google entraría
    // como un éxito y la persona se quedaría creyendo que tiene acceso.
    await backendResponde(page, '<html><body>Iniciar sesión</body></html>', 'text/html');

    await page.goto(enlace());
    await aceptarAvisoYEntrar(page);

    await expect(page.getByRole('heading', { name: 'Ya estás dentro' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'No se pudo aceptar la invitación' })).toBeVisible();
  });

  test('I8 · un token con forma equivocada se para antes de llamar a nadie', async ({ page }) => {
    let llamadas = 0;
    await page.route(BACKEND, (ruta) => {
      llamadas++;
      return ruta.fulfill({ status: 200, body: '{"ok":true}' });
    });

    await page.goto(enlace('demasiado-corto'));

    await expect(page.getByRole('heading', { name: 'Este enlace está incompleto' })).toBeVisible();
    expect(llamadas).toBe(0);
  });
});
