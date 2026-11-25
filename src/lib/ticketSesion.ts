/**
 * Tickets de sesión persistentes particionados (`pate:sesion:v2`) — Fase 3
 * ════════════════════════════════════════════════════════════════════════════
 *
 * Almacena los tickets firmados por cada backend (`pt1.<carga>.<firma>`) bajo
 * un mapa indexado por `${huellaCuenta}:${huellaBackend}`:
 *
 *   · Alternar entre Familia A y Familia B con la misma cuenta, o entre dos
 *     cuentas de Google en el mismo navegador, conserva cada ticket en su
 *     propia ranura sin mezclarlos ni invalidarlos.
 *   · Cero correos, cero `sub` y cero URLs `/exec` en claro en `pate:sesion:v2`.
 *   · Migra y elimina de inmediato cualquier `pate:sesion:v1` heredado.
 */

import { cargaDeTicket, esTicketSesion } from './autenticacion';
import { subActivo, urlBackendActual } from './hojaActual';
import {
  claveParticionSincrona,
  esClaveParticionValida,
  salDeGrupos,
} from './registroGrupos';
import type { PuertoTicket } from './sesionGoogle';
import { ErrorBackend, pedir } from './transporteBackend';

export const CLAVE_TICKET = 'pate:sesion:v2';
export const CLAVE_TICKET_LEGADO = 'pate:sesion:v1';

export interface AlmacenTicketLike {
  getItem(clave: string): string | null;
  setItem(clave: string, valor: string): void;
  removeItem(clave: string): void;
}

export interface MapaTicketsV2 {
  v: 2;
  tickets: Record<string, string>;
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
    if (!parsed || parsed.v !== 2 || !parsed.tickets || typeof parsed.tickets !== 'object' || Array.isArray(parsed.tickets)) {
      return { v: 2, tickets: {} };
    }
    const limpios: Record<string, string> = {};
    for (const [clave, t] of Object.entries(parsed.tickets)) {
      const validado = ticketValido(t);
      if (esClaveParticionValida(clave) && validado) {
        limpios[clave] = validado;
      }
    }
    return { v: 2, tickets: limpios };
  } catch {
    return { v: 2, tickets: {} };
  }
}

function escribirMapaV2(almacen: AlmacenTicketLike, mapa: MapaTicketsV2): void {
  try {
    if (Object.keys(mapa.tickets).length === 0) {
      almacen.removeItem(CLAVE_TICKET);
    } else {
      almacen.setItem(CLAVE_TICKET, JSON.stringify(mapa));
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
  return mapa.tickets[particion] ?? null;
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
        escribirMapaV2(a, mapa);
      }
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
