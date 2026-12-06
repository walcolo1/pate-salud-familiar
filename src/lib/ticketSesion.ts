/**
 * Tickets de sesión persistentes particionados (`pate:sesion:v2`)
 * ════════════════════════════════════════════════════════════════════════════
 *
 * Almacena únicamente tokens opacos firmados por cada backend (`pt1.<carga>.<firma>`)
 * bajo un mapa indexado por `${huellaCuenta}:${huellaBackend}`:
 *
 *   · Cero contraseñas, cero correos, cero `sub`, cero URLs `/exec` en claro y
 *     cero datos clínicos en `pate:sesion:v2` (Ley 1581 de 2012).
 *   · Alternar entre Familia A y Familia B con la misma cuenta, o entre dos
 *     cuentas de Google en el mismo navegador, conserva cada ticket en su
 *     propia ranura y recuerda la ranura `activa` (solo huellas hexadecimales)
 *     para reanudar la sesión al recargar (`F5`) o volver a abrir la app.
 *   · Valida siempre el token contra el servidor (`validarSesion`) en el
 *     arranque y lo revoca en el servidor (`cerrarSesion`) al salir.
 */

import { cargaDeTicket, esTicketSesion } from './autenticacion';
import { subActivo, urlBackendActual } from './hojaActual';
import { esUrlBackendValida, leerBackend, urlBackendPorDefecto } from './invitacionEntrante';
import { purgarCacheClinicaEnBloqueo } from './purgaLocal';
import type { AlmacenLike } from './preferencias';
import {
  claveParticionSincrona,
  esClaveParticionValida,
  huellaDeBackendSincrona,
  leerRegistroGrupos,
  salDeGrupos,
} from './registroGrupos';
import type { PuertoTicket } from './sesionGoogle';
import { ErrorBackend, pedir } from './transporteBackend';

export const CLAVE_TICKET = 'pate:sesion:v2';
export const CLAVE_TICKET_LEGADO = 'pate:sesion:v1';
export const CLAVE_AVISO_SESION = 'pate:aviso-sesion';

export interface AlmacenTicketLike {
  getItem(clave: string): string | null;
  setItem(clave: string, valor: string): void;
  removeItem(clave: string): void;
  readonly length?: number;
  key?(indice: number): string | null;
}

export interface MapaTicketsV2 {
  v: 2;
  tickets: Record<string, string>;
  /** Ranura `${huellaCuenta}:${huellaBackend}` activa (solo huellas, sin PII). */
  activa?: string;
}

const RECHAZOS_DEFINITIVOS = [
  'ACCION_DESCONOCIDA',
  'TOKEN_INVALIDO',
  'ACCESO_DENEGADO',
  'PERMISO_INSUFICIENTE',
];

export interface OpcionesPuerto {
  almacen?: () => AlmacenTicketLike | null;
  url?: () => string | null;
  sub?: () => string | null;
  fetch?: typeof globalThis.fetch;
}

function almacenDelNavegador(): AlmacenTicketLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function ticketValido(candidato: unknown): string | null {
  if (typeof candidato !== 'string' || !esTicketSesion(candidato)) return null;
  return cargaDeTicket(candidato) ? candidato : null;
}

function leerMapaV2(almacen: AlmacenTicketLike): MapaTicketsV2 {
  try {
    const crudo = almacen.getItem(CLAVE_TICKET);
    if (!crudo) return { v: 2, tickets: {} };
    const parsed = JSON.parse(crudo) as Partial<MapaTicketsV2> | null;
    if (
      !parsed ||
      parsed.v !== 2 ||
      !parsed.tickets ||
      typeof parsed.tickets !== 'object' ||
      Array.isArray(parsed.tickets)
    ) {
      return { v: 2, tickets: {} };
    }
    const limpios: Record<string, string> = {};
    for (const [clave, t] of Object.entries(parsed.tickets)) {
      const validado = ticketValido(t);
      if (esClaveParticionValida(clave) && validado) {
        limpios[clave] = validado;
      }
    }
    const claves = Object.keys(limpios);
    const activa =
      esClaveParticionValida(parsed.activa) && parsed.activa in limpios
        ? parsed.activa
        : claves[0];
    return {
      v: 2,
      tickets: limpios,
      ...(activa ? { activa } : {}),
    };
  } catch {
    return { v: 2, tickets: {} };
  }
}

function escribirMapaV2(almacen: AlmacenTicketLike, mapa: MapaTicketsV2): void {
  try {
    const claves = Object.keys(mapa.tickets);
    if (claves.length === 0) {
      almacen.removeItem(CLAVE_TICKET);
    } else {
      const activa =
        mapa.activa && mapa.activa in mapa.tickets ? mapa.activa : claves[0];
      almacen.setItem(
        CLAVE_TICKET,
        JSON.stringify({ v: 2, tickets: mapa.tickets, activa }),
      );
    }
  } catch {
    /* modo privado o cuota llena */
  }
}

/**
 * Si sobrevive un `pate:sesion:v1` de una versión previa, lo migra una sola vez
 * a la partición activa (solo si `v2` aún no tenía entradas) y borra siempre
 * `pate:sesion:v1`.
 */
function migrarYLImpiarV1(almacen: AlmacenTicketLike, particionActiva: string | null): void {
  let crudoV1: string | null = null;
  try {
    crudoV1 = almacen.getItem(CLAVE_TICKET_LEGADO);
  } catch {
    return;
  }
  if (crudoV1 === null) return;

  try {
    const leg = JSON.parse(crudoV1) as { v?: unknown; t?: unknown } | null;
    const tValido = leg && leg.v === 1 ? ticketValido(leg.t) : null;
    if (tValido && particionActiva) {
      const actual = leerMapaV2(almacen);
      if (Object.keys(actual.tickets).length === 0) {
        actual.tickets[particionActiva] = tValido;
        actual.activa = particionActiva;
        escribirMapaV2(almacen, actual);
      }
    }
  } catch {
    /* v1 corrupto: igual se elimina */
  }

  try {
    almacen.removeItem(CLAVE_TICKET_LEGADO);
  } catch {
    /* sin efecto */
  }
}

function resolverParticion(
  almacen: AlmacenTicketLike | null,
  sub: string | null,
  url: string | null,
): string | null {
  if (!almacen || !sub || !url) return null;
  const sal = salDeGrupos(almacen);
  return claveParticionSincrona(sal, sub, url);
}

/** Lee el ticket de una partición concreta `(sub, url)` (o migra `v1` si procede). */
export function leerTicketGuardado(
  almacen: AlmacenTicketLike | null,
  sub: string | null = subActivo(),
  url: string | null = urlBackendActual(),
): string | null {
  if (!almacen) return null;
  const particion = resolverParticion(almacen, sub, url);
  migrarYLImpiarV1(almacen, particion);
  if (!particion) return null;
  const mapa = leerMapaV2(almacen);
  const encontrado = mapa.tickets[particion] ?? null;
  if (encontrado && mapa.activa !== particion) {
    mapa.activa = particion;
    escribirMapaV2(almacen, mapa);
  }
  return encontrado;
}

// ─────────────────────────────────────────────────────────────────────────────
// Arranque y validación contra el servidor (F5 / reapertura de la app)
// ─────────────────────────────────────────────────────────────────────────────

export type InspeccionSesionArranque =
  | { estado: 'SIN_SESION' }
  | { estado: 'INVALIDA_LOCAL'; particion?: string; mensaje: string }
  | {
      estado: 'LISTA';
      particion: string | null;
      hCuenta: string | null;
      ticket: string;
      urlBackend: string;
      aliasFamilia?: string;
    };

function resolverBackendParaParticion(
  almacen: AlmacenTicketLike,
  hCuenta: string,
  hBackend: string,
): { urlBackend: string; aliasFamilia?: string } | null {
  const reg = leerRegistroGrupos(almacen);

  const propios = reg.cuentas[hCuenta] ?? [];
  for (const g of propios) {
    if (huellaDeBackendSincrona(reg.sal, g.urlBackend) === hBackend) {
      return { urlBackend: g.urlBackend, aliasFamilia: g.aliasFamilia };
    }
  }

  for (const lista of Object.values(reg.cuentas)) {
    for (const g of lista) {
      if (huellaDeBackendSincrona(reg.sal, g.urlBackend) === hBackend) {
        return { urlBackend: g.urlBackend, aliasFamilia: g.aliasFamilia };
      }
    }
  }

  const sueltas = [reg.sinDuenoUrl, leerBackend(almacen), urlBackendPorDefecto()];
  for (const cand of sueltas) {
    if (esUrlBackendValida(cand)) {
      const limpia = String(cand).trim();
      if (huellaDeBackendSincrona(reg.sal, limpia) === hBackend) {
        return { urlBackend: limpia };
      }
    }
  }

  return null;
}

/**
 * Inspecciona `localStorage` en el arranque (antes de pedir correo de nuevo):
 * distingue ausencia de sesión, token corrupto/vencido localmente y sesión
 * candidata lista para revalidarse en el servidor.
 */
export function inspeccionarSesionParaArranque(
  almacen: AlmacenTicketLike | null | undefined,
  ahoraMs: number = Date.now(),
): InspeccionSesionArranque {
  if (!almacen) return { estado: 'SIN_SESION' };

  let crudoV2: string | null = null;
  let crudoV1: string | null = null;
  try {
    crudoV2 = almacen.getItem(CLAVE_TICKET);
    crudoV1 = almacen.getItem(CLAVE_TICKET_LEGADO);
  } catch {
    return { estado: 'SIN_SESION' };
  }

  if (crudoV2 === null && crudoV1 === null) {
    return { estado: 'SIN_SESION' };
  }

  // Migración en frío de un `pate:sesion:v1` aún no adoptado
  if (crudoV2 === null && crudoV1 !== null) {
    try {
      const leg = JSON.parse(crudoV1) as { v?: unknown; t?: unknown } | null;
      const tLegado = leg && leg.v === 1 ? ticketValido(leg.t) : null;
      const cargaLeg = tLegado ? cargaDeTicket(tLegado) : null;
      if (!tLegado || !cargaLeg || cargaLeg.exp <= ahoraMs) {
        return {
          estado: 'INVALIDA_LOCAL',
          mensaje: 'Tu sesión expiró o ya no es válida. Inicia sesión nuevamente para continuar.',
        };
      }
      const reg = leerRegistroGrupos(almacen);
      for (const lista of Object.values(reg.cuentas)) {
        const activo = lista.find((g) => g.activo) ?? lista[0];
        if (activo && esUrlBackendValida(activo.urlBackend)) {
          return {
            estado: 'LISTA',
            particion: null,
            hCuenta: null,
            ticket: tLegado,
            urlBackend: activo.urlBackend,
            aliasFamilia: activo.aliasFamilia,
          };
        }
      }
      const respaldo = reg.sinDuenoUrl ?? leerBackend(almacen) ?? urlBackendPorDefecto();
      if (esUrlBackendValida(respaldo)) {
        return {
          estado: 'LISTA',
          particion: null,
          hCuenta: null,
          ticket: tLegado,
          urlBackend: String(respaldo).trim(),
        };
      }
      return {
        estado: 'INVALIDA_LOCAL',
        mensaje: 'Tu sesión guardada ya no tiene un expediente vinculado. Inicia sesión nuevamente.',
      };
    } catch {
      return {
        estado: 'INVALIDA_LOCAL',
        mensaje: 'Tu sesión guardada estaba dañada y se cerró por seguridad. Inicia sesión nuevamente.',
      };
    }
  }

  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(crudoV2 as string) as Record<string, unknown> | null;
  } catch {
    return {
      estado: 'INVALIDA_LOCAL',
      mensaje: 'Tu sesión guardada estaba dañada y se cerró por seguridad. Inicia sesión nuevamente.',
    };
  }

  if (
    !parsed ||
    parsed.v !== 2 ||
    !parsed.tickets ||
    typeof parsed.tickets !== 'object' ||
    Array.isArray(parsed.tickets)
  ) {
    return {
      estado: 'INVALIDA_LOCAL',
      mensaje: 'Tu sesión guardada estaba dañada y se cerró por seguridad. Inicia sesión nuevamente.',
    };
  }

  const tabla = parsed.tickets as Record<string, unknown>;
  const claves = Object.keys(tabla);
  if (claves.length === 0) {
    return {
      estado: 'INVALIDA_LOCAL',
      mensaje: 'Tu sesión expiró o ya no es válida. Inicia sesión nuevamente para continuar.',
    };
  }

  const particion =
    typeof parsed.activa === 'string' && parsed.activa in tabla ? parsed.activa : claves[0];

  if (!esClaveParticionValida(particion)) {
    return {
      estado: 'INVALIDA_LOCAL',
      mensaje: 'Tu sesión guardada estaba dañada y se cerró por seguridad. Inicia sesión nuevamente.',
    };
  }

  const valorTicket = tabla[particion];
  const validado = ticketValido(valorTicket);
  const carga = validado ? cargaDeTicket(validado) : null;
  if (!validado || !carga) {
    return {
      estado: 'INVALIDA_LOCAL',
      particion,
      mensaje: 'Tu sesión guardada ya no es válida. Inicia sesión nuevamente para continuar.',
    };
  }

  if (carga.exp <= ahoraMs) {
    return {
      estado: 'INVALIDA_LOCAL',
      particion,
      mensaje: 'Tu sesión expiró. Inicia sesión nuevamente para continuar.',
    };
  }

  const [hCuenta, hBackend] = particion.split(':');
  const destino = resolverBackendParaParticion(almacen, hCuenta, hBackend);
  if (!destino) {
    return {
      estado: 'INVALIDA_LOCAL',
      particion,
      mensaje: 'Tu sesión guardada ya no tiene un expediente vinculado. Inicia sesión nuevamente.',
    };
  }

  return {
    estado: 'LISTA',
    particion,
    hCuenta,
    ticket: validado,
    urlBackend: destino.urlBackend,
    aliasFamilia: destino.aliasFamilia,
  };
}

export type ResultadoValidacionServidor =
  | {
      estado: 'VALIDA';
      email: string;
      sub: string;
      nombre: string;
      rol: string | null;
    }
  | {
      estado: 'RECHAZADA';
      codigo: string;
      mensaje: string;
    }
  | {
      estado: 'ERROR_RED';
      mensaje: string;
    };

function nombreDesdeCorreo(email: string): string {
  const base = email.split('@')[0] ?? '';
  const partes = base.replace(/[._+-]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (partes.length === 0) return 'Usuario';
  return partes.map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase()).join(' ');
}

/**
 * Revalida siempre el token contra el servidor antes de abrir el expediente:
 *   · Llama a `validarSesion` (con respaldo a `leerExpediente` si la hoja aún
 *     opera con una versión previa del script).
 *   · Si el servidor rechaza el token (`TOKEN_INVALIDO`, `ACCESO_DENEGADO`,
 *     `PERMISO_INSUFICIENTE`), responde `RECHAZADA`.
 *   · Si falla la red o el tiempo de espera, responde `ERROR_RED` sin revocar
 *     ni borrar el token local.
 */
export async function validarSesionEnServidor(
  urlBackend: string,
  ticket: string,
  fetchFn?: typeof globalThis.fetch,
): Promise<ResultadoValidacionServidor> {
  const clasificarRechazoORed = (err: unknown): ResultadoValidacionServidor => {
    const cod = err instanceof ErrorBackend ? err.codigo : null;
    if (
      cod === 'TOKEN_INVALIDO' ||
      cod === 'ACCESO_DENEGADO' ||
      cod === 'PERMISO_INSUFICIENTE'
    ) {
      return {
        estado: 'RECHAZADA',
        codigo: cod,
        mensaje:
          cod === 'ACCESO_DENEGADO'
            ? 'Tu acceso a este expediente fue revocado. Inicia sesión con una cuenta autorizada.'
            : 'Tu sesión expiró o fue cerrada. Inicia sesión nuevamente para continuar.',
      };
    }
    return {
      estado: 'ERROR_RED',
      mensaje:
        'No pudimos verificar tu sesión por un problema de conexión. Tus datos siguen protegidos; revisa tu internet y vuelve a intentar.',
    };
  };

  try {
    const data = await pedir<{
      valida?: unknown;
      email?: unknown;
      sub?: unknown;
      nombre?: unknown;
      rol?: unknown;
    }>({ url: urlBackend, idToken: ticket, fetch: fetchFn }, 'validarSesion');

    if (data?.valida === false) {
      return {
        estado: 'RECHAZADA',
        codigo: 'TOKEN_INVALIDO',
        mensaje: 'Tu sesión expiró o fue cerrada. Inicia sesión nuevamente para continuar.',
      };
    }

    if (data?.valida === true && typeof data.email === 'string' && data.email.includes('@')) {
      const email = data.email.trim().toLowerCase();
      return {
        estado: 'VALIDA',
        email,
        sub: typeof data.sub === 'string' && data.sub.trim().length > 0 ? data.sub.trim() : '',
        nombre:
          typeof data.nombre === 'string' && data.nombre.trim().length > 0
            ? data.nombre.trim()
            : nombreDesdeCorreo(email),
        rol: typeof data.rol === 'string' ? data.rol : null,
      };
    }
  } catch (error) {
    const codigo = error instanceof ErrorBackend ? error.codigo : null;
    if (codigo !== 'ACCION_DESCONOCIDA') {
      return clasificarRechazoORed(error);
    }
  }

  // Respaldo retrocompatible para hojas con script anterior a `validarSesion`
  try {
    const respaldo = await pedir<{
      miAcceso?: { email?: unknown; rol?: unknown } | null;
    }>({ url: urlBackend, idToken: ticket, fetch: fetchFn }, 'leerExpediente');
    const emailResp = respaldo?.miAcceso?.email;
    if (typeof emailResp === 'string' && emailResp.includes('@')) {
      const email = emailResp.trim().toLowerCase();
      return {
        estado: 'VALIDA',
        email,
        sub: '',
        nombre: nombreDesdeCorreo(email),
        rol: typeof respaldo?.miAcceso?.rol === 'string' ? respaldo.miAcceso.rol : null,
      };
    }
  } catch (errRespaldo) {
    const codResp = errRespaldo instanceof ErrorBackend ? errRespaldo.codigo : null;
    if (codResp !== 'ACCION_DESCONOCIDA') {
      return clasificarRechazoORed(errRespaldo);
    }
  }

  try {
    const rev = await pedir<{ revision?: unknown }>(
      { url: urlBackend, idToken: ticket, fetch: fetchFn },
      'obtenerRevision',
    );
    if (typeof rev?.revision === 'number') {
      return {
        estado: 'VALIDA',
        email: 'sesion-activa@expediente.local',
        sub: '',
        nombre: 'Sesión activa',
        rol: null,
      };
    }
    return {
      estado: 'RECHAZADA',
      codigo: 'TOKEN_INVALIDO',
      mensaje: 'Tu sesión expiró o fue cerrada. Inicia sesión nuevamente para continuar.',
    };
  } catch (errRev) {
    return clasificarRechazoORed(errRev);
  }
}

/**
 * Limpia un token vencido, corrupto o revocado y purga cualquier instantánea
 * clínica en caché antes de redirigir a `/login`.
 */
export function descartarSesionInvalida(
  almacen: AlmacenTicketLike | null | undefined,
  particion?: string | null,
): void {
  if (!almacen) return;
  try {
    almacen.removeItem(CLAVE_TICKET_LEGADO);
  } catch {
    /* sin efecto */
  }

  if (particion) {
    const mapa = leerMapaV2(almacen);
    if (particion in mapa.tickets) {
      delete mapa.tickets[particion];
      if (mapa.activa === particion) {
        mapa.activa = Object.keys(mapa.tickets)[0];
      }
      escribirMapaV2(almacen, mapa);
    } else if (Object.keys(mapa.tickets).length === 0) {
      try {
        almacen.removeItem(CLAVE_TICKET);
      } catch {
        /* sin efecto */
      }
    }
  } else {
    try {
      almacen.removeItem(CLAVE_TICKET);
    } catch {
      /* sin efecto */
    }
  }

  if (typeof almacen.length === 'number' && typeof almacen.key === 'function') {
    purgarCacheClinicaEnBloqueo(almacen as AlmacenLike);
  }
}

export function puertoTicket(opciones: OpcionesPuerto = {}): PuertoTicket {
  const obtenerAlmacen = opciones.almacen ?? almacenDelNavegador;
  const obtenerUrl = opciones.url ?? urlBackendActual;
  const obtenerSub = opciones.sub ?? subActivo;

  return {
    leer: () => leerTicketGuardado(obtenerAlmacen(), obtenerSub(), obtenerUrl()),

    guardar: (ticket) => {
      const a = obtenerAlmacen();
      const validado = ticketValido(ticket);
      if (!a || !validado) return;
      const particion = resolverParticion(a, obtenerSub(), obtenerUrl());
      migrarYLImpiarV1(a, null);
      if (!particion) return;
      const mapa = leerMapaV2(a);
      mapa.tickets[particion] = validado;
      mapa.activa = particion;
      escribirMapaV2(a, mapa);
    },

    borrar: () => {
      const a = obtenerAlmacen();
      if (!a) return;
      migrarYLImpiarV1(a, null);
      const particion = resolverParticion(a, obtenerSub(), obtenerUrl());
      if (!particion) return;
      const mapa = leerMapaV2(a);
      if (particion in mapa.tickets) {
        delete mapa.tickets[particion];
        if (mapa.activa === particion) {
          mapa.activa = Object.keys(mapa.tickets)[0];
        }
        escribirMapaV2(a, mapa);
      }
    },

    revocar: (ticket) => {
      const direccion = obtenerUrl();
      if (!direccion || !esTicketSesion(ticket)) return;
      const fetchBase = opciones.fetch ?? globalThis.fetch;
      const fetchConKeepalive: typeof globalThis.fetch = (input, init) =>
        fetchBase(input, { ...init, keepalive: true });
      void pedir(
        { url: direccion, idToken: ticket, fetch: fetchConKeepalive },
        'cerrarSesion',
      ).catch(() => {
        /* si no hay red al salir, el borrado local ya cerró la sesión en este navegador */
      });
    },

    canjear: async (credencial) => {
      const direccion = obtenerUrl();
      if (!direccion) throw new ErrorBackend('SIN_BACKEND', 'sin hoja registrada');

      try {
        const data = await pedir<{ ticket?: unknown }>(
          { url: direccion, idToken: credencial, fetch: opciones.fetch },
          'abrirSesion',
        );
        return ticketValido(data?.ticket);
      } catch (error) {
        const codigo = (error as ErrorBackend | null)?.codigo;
        if (typeof codigo === 'string' && RECHAZOS_DEFINITIVOS.indexOf(codigo) !== -1) return null;
        throw error;
      }
    },
  };
}
