import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { emitirTicket } from './autenticacion';
import {
  ejecutarEntradaInvitacion,
  leerEntradaInvitacion,
  type PerfilOidcMinimo,
} from './flujoInvitacion';
import { componerToken } from './invitaciones';
import { grupoActivoDeCuenta } from './registroGrupos';
import { SesionGoogle, tokenFalsoParaPruebas } from './sesionGoogle';
import { CLAVE_TICKET, leerTicketGuardado, puertoTicket } from './ticketSesion';
import { VERSION_AVISO_DATOS } from './router';

const BACKEND = 'https://script.google.com/macros/s/AKfycbFAMILIAFICTICIA0123456789/exec';
const TOKEN = componerToken([
  '3f2504e0-4f89-11d3-9a0c-0305e82c3301',
  'a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
]);
const AHORA = Date.UTC(2026, 10, 20, 12, 0, 0);
const FIRMAR = (texto: string) =>
  createHmac('sha256', 'clave-pruebas-fase4').update(texto, 'utf8').digest('base64url');
const PERFIL: PerfilOidcMinimo = {
  sub: 'sub-invitada-ficticia-001',
  email: 'invitada.ficticia@example.invalid',
  name: 'Invitada Ficticia',
  picture: null,
};

function crearAlmacen() {
  const mapa = new Map<string, string>();
  return {
    mapa,
    getItem: (k: string) => mapa.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mapa.set(k, v);
    },
    removeItem: (k: string) => {
      mapa.delete(k);
    },
  };
}

function crearFetchSecuencial(respuestas: unknown[]) {
  const cola = [...respuestas];
  const llamadas: { url: string; cuerpo: Record<string, unknown> }[] = [];
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    llamadas.push({ url, cuerpo: JSON.parse(String(init?.body ?? '{}')) });
    const resp = cola.length > 0 ? cola.shift() : { ok: false, error: 'ERROR_DESCONOCIDO' };
    return {
      ok: true,
      status: 200,
      json: async () => resp,
    };
  }) as unknown as typeof globalThis.fetch;
  return { fn, llamadas };
}

describe('Fase 4 · leerEntradaInvitacion', () => {
  it('distingue invitación (?t=&backend=), reconexión (?hoja=) y rechaza destinos no permitidos', () => {
    const pInv = new URLSearchParams({ t: TOKEN, backend: BACKEND });
    expect(leerEntradaInvitacion(pInv)).toEqual({
      ok: true,
      modo: 'INVITACION',
      token: TOKEN,
      backend: BACKEND,
    });

    const pHoja = new URLSearchParams({ hoja: BACKEND });
    expect(leerEntradaInvitacion(pHoja)).toEqual({
      ok: true,
      modo: 'RECONEXION',
      backend: BACKEND,
    });

    const pMalo = new URLSearchParams({ hoja: 'https://malo.example/exec' });
    expect(leerEntradaInvitacion(pMalo)).toEqual({
      ok: false,
      motivo: 'BACKEND_NO_PERMITIDO',
    });
  });
});

describe('Fase 4 · /invitacion en un solo clic sin envenenar canjeDescartadoPara', () => {
  it('aplaza el canje en SesionGoogle, acepta con Ley 1581, registra grupo en v2 y persiste ticket de 30 días', async () => {
    const almacen = crearAlmacen();
    const { ticket } = emitirTicket(PERFIL.email, FIRMAR, AHORA);
    const idToken = tokenFalsoParaPruebas(AHORA + 3600_000, PERFIL.sub);

    const canjesPrematuros = vi.fn(async () => null);
    const puerto = puertoTicket({
      almacen: () => almacen,
      sub: () => PERFIL.sub,
      url: () => BACKEND,
    });
    const sesion = new SesionGoogle({
      renovar: async () => null,
      ahora: () => AHORA,
      pedirEntrarDeNuevo: () => {},
      registrarFallo: () => {},
      ticket: {
        ...puerto,
        canjear: canjesPrematuros,
      },
    });

    // 1 · En `/invitacion`, GIS entrega credencial con `sinCanjeAutomatico: true`
    sesion.recibir(idToken, { sinCanjeAutomatico: true });
    expect(canjesPrematuros).not.toHaveBeenCalled();

    // 2 · Se ejecuta `aceptarInvitacion` (con versión aviso Ley 1581) y luego `abrirSesion`
    const { fn, llamadas } = crearFetchSecuencial([
      { ok: true, data: { aceptada: true } },
      { ok: true, data: { ticket, expira: AHORA + 30 * 86_400_000 } },
    ]);

    const resultado = await ejecutarEntradaInvitacion(
      { ok: true, modo: 'INVITACION', token: TOKEN, backend: BACKEND },
      idToken,
      PERFIL,
      {
        almacen,
        fetch: fn,
        onTicketPersistido: (t) => {
          if (t) sesion.fijarTicketExterno(t);
        },
      },
    );

    expect(resultado).toEqual({
      estado: 'CONECTADO',
      recuperado: false,
      backend: BACKEND,
      ticket,
      aliasFamilia: undefined,
      rol: null,
    });
    expect(llamadas.map((l) => l.cuerpo.accion)).toEqual(['aceptarInvitacion', 'abrirSesion']);
    expect((llamadas[0].cuerpo.payload as Record<string, unknown>).versionAviso).toBe(
      VERSION_AVISO_DATOS,
    );
    expect(grupoActivoDeCuenta(almacen, PERFIL.sub)?.urlBackend).toBe(BACKEND);
    expect(leerTicketGuardado(almacen, PERFIL.sub, BACKEND)).toBe(ticket);
    expect(almacen.getItem(CLAVE_TICKET)).toBeTruthy();
    expect(sesion.conTicket).toBe(true);
    expect(await sesion.idToken()).toBe(ticket);
  });

  it('recuperación multidispositivo: un enlace ya usado (INVITACION_DESCONOCIDA / INVITACION_YA_USADA) entra directo si la cuenta es ACTIVO', async () => {
    for (const codigoUsado of ['INVITACION_DESCONOCIDA', 'INVITACION_YA_USADA'] as const) {
      const almacen = crearAlmacen();
      const { ticket } = emitirTicket(PERFIL.email, FIRMAR, AHORA);
      const idToken = tokenFalsoParaPruebas(AHORA + 3600_000, PERFIL.sub);
      const { fn, llamadas } = crearFetchSecuencial([
        { ok: false, error: codigoUsado },
        { ok: true, data: { ticket, expira: AHORA + 30 * 86_400_000 } },
      ]);

      const resultado = await ejecutarEntradaInvitacion(
        { ok: true, modo: 'INVITACION', token: TOKEN, backend: BACKEND },
        idToken,
        PERFIL,
        { almacen, fetch: fn },
      );

      expect(resultado.estado, codigoUsado).toBe('CONECTADO');
      if (resultado.estado === 'CONECTADO') {
        expect(resultado.recuperado).toBe(true);
        expect(resultado.ticket).toBe(ticket);
      }
      expect(llamadas.map((l) => l.cuerpo.accion)).toEqual(['aceptarInvitacion', 'abrirSesion']);
      expect(grupoActivoDeCuenta(almacen, PERFIL.sub)?.urlBackend).toBe(BACKEND);
      expect(leerTicketGuardado(almacen, PERFIL.sub, BACKEND)).toBe(ticket);
    }
  });

  it('recuperación multidispositivo con ?hoja= verifica acceso activo (y cae a leerExpediente si la hoja no tiene abrirSesion)', async () => {
    const almacen = crearAlmacen();
    const idToken = tokenFalsoParaPruebas(AHORA + 3600_000, PERFIL.sub);
    const { fn, llamadas } = crearFetchSecuencial([
      { ok: false, error: 'ACCION_DESCONOCIDA' },
      {
        ok: true,
        data: {
          familia: { familiaId: 'fam-1', nombre: 'Familia Norte' },
          miAcceso: { rol: 'CUIDADOR', alcanceTotal: true, pacientesPermitidos: [], pacientePropio: null },
        },
      },
    ]);

    const resultado = await ejecutarEntradaInvitacion(
      { ok: true, modo: 'RECONEXION', backend: BACKEND },
      idToken,
      PERFIL,
      { almacen, fetch: fn },
    );

    expect(resultado).toEqual({
      estado: 'CONECTADO',
      recuperado: true,
      backend: BACKEND,
      ticket: null,
      aliasFamilia: 'Familia Norte',
      rol: 'CUIDADOR',
    });
    expect(llamadas.map((l) => l.cuerpo.accion)).toEqual(['abrirSesion', 'leerExpediente']);
    expect(grupoActivoDeCuenta(almacen, PERFIL.sub)).toMatchObject({
      urlBackend: BACKEND,
      aliasFamilia: 'Familia Norte',
      rolUltimo: 'CUIDADOR',
    });
  });

  it('cuenta Google equivocada (INVITACION_DESTINATARIO_INVALIDO) devuelve el correo intentado y pide cambiar de cuenta sin filtrar el destino', async () => {
    const almacen = crearAlmacen();
    const idToken = tokenFalsoParaPruebas(AHORA + 3600_000, PERFIL.sub);
    const { fn } = crearFetchSecuencial([{ ok: false, error: 'INVITACION_DESTINATARIO_INVALIDO' }]);

    const resultado = await ejecutarEntradaInvitacion(
      { ok: true, modo: 'INVITACION', token: TOKEN, backend: BACKEND },
      idToken,
      PERFIL,
      { almacen, fetch: fn },
    );

    expect(resultado.estado).toBe('RECHAZADA');
    if (resultado.estado === 'RECHAZADA') {
      expect(resultado.codigo).toBe('INVITACION_DESTINATARIO_INVALIDO');
      expect(resultado.requiereCambiarCuenta).toBe(true);
      expect(resultado.emailIntentado).toBe(PERFIL.email);
      expect(resultado.mensaje.reintentable).toBe(true);
    }
    expect(grupoActivoDeCuenta(almacen, PERFIL.sub)).toBeNull();
  });
});
