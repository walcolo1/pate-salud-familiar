/**
 * Resolución en memoria de la cuenta y del grupo familiar activo (Fase 3).
 *
 * Unifica quién está dentro (`subActivo`, derivado exclusivamente en RAM desde
 * `persistence` o desde el `id_token` en memoria) y con qué despliegue `/exec`
 * habla ahora este navegador (`urlBackendActual`).
 */

import { getActiveUser } from '../data/persistence';
import { urlBackendPorDefecto } from './invitacionEntrante';
import {
  grupoActivoDeCuenta,
  listarGruposDeCuenta,
  resolverHoja,
  type GrupoRegistrado,
  type HojaResuelta,
} from './registroGrupos';

let proveedorSubRespaldo: (() => string | null) | null = null;

/** Permite que `identidad.ts` aporte el `sub` del `id_token` en memoria sin ciclos de importación. */
export function registrarProveedorSub(fn: (() => string | null) | null): void {
  proveedorSubRespaldo = fn;
}

/** El `sub` de Google de la cuenta activa en memoria, o `null` (demostración o sin sesión). */
export function subActivo(): string | null {
  const u = getActiveUser();
  if (u === 'demo') return null;
  if (u && u.provider === 'google' && u.googleId) return u.googleId;
  return proveedorSubRespaldo ? proveedorSubRespaldo() : null;
}

export function gruposActivosDelNavegador(): GrupoRegistrado[] {
  if (typeof window === 'undefined') return [];
  try {
    return listarGruposDeCuenta(window.localStorage, subActivo());
  } catch {
    return [];
  }
}

export function grupoActual(): GrupoRegistrado | null {
  if (typeof window === 'undefined') return null;
  try {
    return grupoActivoDeCuenta(window.localStorage, subActivo());
  } catch {
    return null;
  }
}

export function hojaActual(): HojaResuelta {
  if (typeof window === 'undefined') return { url: null, origen: null };
  try {
    return resolverHoja(window.localStorage, subActivo(), urlBackendPorDefecto());
  } catch {
    return { url: null, origen: null };
  }
}

export function urlBackendActual(): string | null {
  return hojaActual().url;
}
