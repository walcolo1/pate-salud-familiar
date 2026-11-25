/**
 * Purga de la persistencia local — Paté · Salud Familiar (A6-F2 + Fase 3)
 * ════════════════════════════════════════════════════════════════════════════
 *
 * Dos niveles complementarios de higiene sobre `localStorage`:
 *
 *   1. `purgarPersistenciaLocal` (al cerrar sesión o superar 8 h de bloqueo):
 *      lista blanca estricta. Elimina toda clave con prefijo `pate` salvo las
 *      preservadas (preferencias, `deviceId`, `pate:familia:v1`, `pate:hojas:v1`
 *      y `pate:grupos:v2`, todas con validación de contenido) y opcionalmente
 *      la cola offline (`pate:cola:v3` / `pate:cola:v1`) si contiene lotes
 *      pendientes por enviar.
 *   2. `purgarCacheClinicaEnBloqueo` (al activarse `lockSession` por
 *      inactividad o ventana nocturna): purga de inmediato toda instantánea
 *      clínica de lectura (`pate:cache:v2:*`, `pate-salud-state:*` reales y
 *      claves heredadas) sin invocar `getItem` sobre ellas, preservando la
 *      sesión (`pate:sesion:v2`), el marcador de bloqueo (`pate:bloqueo:v1`),
 *      los grupos (`pate:grupos:v2`) y la cola offline pendiente (`pate:cola:v3`).
 */

import {
  CLAVE_PREFERENCIAS,
  CLAVE_DEVICE_ID,
  CLAVE_MIGRACION,
  type AlmacenLike,
} from './preferencias';
import { CLAVE_SESION_FAMILIAR, leerBackend } from './invitacionEntrante';
import {
  CLAVE_GRUPOS_POR_CUENTA,
  CLAVE_HOJAS_POR_CUENTA,
  esRegistroGruposSano,
} from './registroGrupos';
import { CLAVE_COLA, CLAVE_COLA_LEGADA, leerCola } from './colaDuradera';
import { CLAVE_ESTADO_DEMO } from './origenDatos';

export const PREFIJO_APP = 'pate';

export const CLAVES_PRESERVADAS: ReadonlySet<string> = new Set<string>([
  CLAVE_PREFERENCIAS,      // pate:prefs:v1
  CLAVE_DEVICE_ID,         // pate_salud_device_id
  CLAVE_MIGRACION,         // pate:prefs:migrado
  CLAVE_SESION_FAMILIAR,   // pate:familia:v1 — validada por valor (/exec)
  CLAVE_HOJAS_POR_CUENTA,  // pate:hojas:v1   — validada por valor (sin PII)
  CLAVE_GRUPOS_POR_CUENTA, // pate:grupos:v2  — validada por valor (sin PII)
]);

export interface ResultadoPurgaLocal {
  clavesEliminadas: string[];
  errores: string[];
  sinAlmacenamiento: boolean;
}

function almacenPorDefecto(): AlmacenLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function debeEliminarse(clave: string): boolean {
  if (CLAVES_PRESERVADAS.has(clave)) return false;
  return clave.startsWith(PREFIJO_APP);
}

export interface OpcionesPurga {
  conservarCola?: boolean;
}

function clavePreservadaConValorSano(s: AlmacenLike, clave: string): boolean {
  if (clave === CLAVE_SESION_FAMILIAR) return leerBackend(s) !== null;
  if (clave === CLAVE_HOJAS_POR_CUENTA || clave === CLAVE_GRUPOS_POR_CUENTA) {
    try {
      return esRegistroGruposSano(s.getItem(clave));
    } catch {
      return false;
    }
  }
  return true;
}

export function purgarPersistenciaLocal(
  store?: AlmacenLike | null,
  opciones: OpcionesPurga = {},
): ResultadoPurgaLocal {
  const s = store ?? almacenPorDefecto();
  if (!s) {
    return { clavesEliminadas: [], errores: [], sinAlmacenamiento: true };
  }

  const clavesEliminadas: string[] = [];
  const errores: string[] = [];

  const nombres: string[] = [];
  try {
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (k !== null) nombres.push(k);
    }
  } catch {
    return { clavesEliminadas: [], errores: ['enumeracion_fallida'], sinAlmacenamiento: false };
  }

  for (const clave of nombres) {
    if (!debeEliminarse(clave) && clavePreservadaConValorSano(s, clave)) continue;

    if (
      (clave === CLAVE_COLA || clave === CLAVE_COLA_LEGADA) &&
      opciones.conservarCola &&
      leerCola(s).length > 0
    ) {
      continue;
    }

    try {
      s.removeItem(clave);
      clavesEliminadas.push(clave);
    } catch {
      errores.push(`no_eliminada:${clave}`);
    }
  }

  return { clavesEliminadas, errores, sinAlmacenamiento: false };
}

export interface OpcionesPurgaBloqueo {
  /** En modo DEMO conserva `pate-salud-state:demo` (datos ficticios sin PHI). */
  conservarDemo?: boolean;
}

/**
 * Fase 3 · Purga inmediata de instantáneas clínicas de lectura al bloquearse la
 * sesión (`lockSession`), conservando la cola offline (`pate:cola:v3`) si tiene
 * mutaciones pendientes, el ticket opaco (`pate:sesion:v2`), el marcador de
 * bloqueo (`pate:bloqueo:v1`) y los grupos (`pate:grupos:v2`).
 */
export function purgarCacheClinicaEnBloqueo(
  store?: AlmacenLike | null,
  opciones: OpcionesPurgaBloqueo = {},
): ResultadoPurgaLocal {
  const s = store ?? almacenPorDefecto();
  if (!s) {
    return { clavesEliminadas: [], errores: [], sinAlmacenamiento: true };
  }

  const clavesEliminadas: string[] = [];
  const errores: string[] = [];
  const nombres: string[] = [];
  try {
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (k !== null) nombres.push(k);
    }
  } catch {
    return { clavesEliminadas: [], errores: ['enumeracion_fallida'], sinAlmacenamiento: false };
  }

  for (const clave of nombres) {
    if (clave === CLAVE_ESTADO_DEMO && opciones.conservarDemo) continue;

    // Cola offline: se preserva si contiene lotes válidos pendientes; si está corrupta o vacía, se limpia
    if (clave === CLAVE_COLA || clave === CLAVE_COLA_LEGADA) {
      if (leerCola(s).length > 0) continue;
    } else {
      const esSnapshotClinico =
        clave.startsWith('pate:cache:v2:') ||
        clave.startsWith('pate-salud-state:') ||
        clave === 'pate_salud_familiar_app_state_demo' ||
        clave === ['pate', 'salud', 'active', 'user'].join('_');
      if (!esSnapshotClinico) continue;
    }

    try {
      s.removeItem(clave);
      clavesEliminadas.push(clave);
    } catch {
      errores.push(`no_eliminada:${clave}`);
    }
  }

  return { clavesEliminadas, errores, sinAlmacenamiento: false };
}
