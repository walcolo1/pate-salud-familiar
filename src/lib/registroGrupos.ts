/**
 * Registro multi-familia por cuenta (`pate:grupos:v2`) — Fase 3
 * ════════════════════════════════════════════════════════════════════════════
 *
 * Cada cuenta de Google identificada en este navegador puede pertenecer a N
 * grupos familiares (p. ej. su familia nuclear como `TITULAR` y la de sus
 * padres como `CUIDADOR`), manteniendo aislamiento estricto entre cuentas y
 * entre familias:
 *
 *   · Las cuentas se indexan por `huellaDeCuentaSincrona(sal, sub)` (nunca se
 *     guarda el correo ni el `sub` en claro).
 *   · Cada grupo guarda únicamente `{ idGrupo, urlBackend, aliasFamilia,
 *     rolUltimo, activo, estado, agregadoEn }` (cero datos clínicos y cero
 *     correos).
 *   · Migra de forma automática e idempotente las claves previas `pate:hojas:v1`
 *     y `pate:familia:v1` sin desconectar a ningún usuario actual.
 */

import {
  CLAVE_SESION_FAMILIAR,
  esUrlBackendValida,
  type AlmacenSimple,
} from './invitacionEntrante';

export const CLAVE_HOJAS_POR_CUENTA = 'pate:hojas:v1';
export const CLAVE_GRUPOS_POR_CUENTA = 'pate:grupos:v2';

export type OrigenHoja = 'cuenta' | 'sin-dueno' | 'defecto';

export interface HojaResuelta {
  url: string | null;
  origen: OrigenHoja | null;
}

export type RolGrupoRegistrado = 'TITULAR' | 'CUIDADOR' | 'MIEMBRO' | 'LECTOR';
export type EstadoGrupoRegistrado = 'ACTIVO' | 'SIN_ACCESO' | 'REVOCADO';

export interface GrupoRegistrado {
  idGrupo: string;
  urlBackend: string;
  aliasFamilia: string;
  rolUltimo: RolGrupoRegistrado | null;
  activo: boolean;
  estado?: EstadoGrupoRegistrado;
  /** Fase 5 · versión de contrato reportada por el despliegue (p. ej. `e7`, `e8`). */
  versionBackend?: string | null;
  /** Fase 5 · `true` cuando es compatible pero anterior a la versión actual. */
  requiereActualizacion?: boolean;
  agregadoEn: string;
}

interface RegistroLegadoV1 {
  v: 1;
  sal: string;
  cuentas: Record<string, string>;
  legadoDe?: string;
}

export interface RegistroGruposV2 {
  v: 2;
  /** Sal aleatoria por navegador (32 hex). */
  sal: string;
  /** huellaDeCuentaSincrona(sal, sub) → lista de grupos de esa cuenta. */
  cuentas: Record<string, GrupoRegistrado[]>;
  /** URL `/exec` abierta mediante `?hoja=` antes de iniciar sesión. */
  sinDuenoUrl?: string | null;
  /** Huella de la cuenta que adoptó `pate:familia:v1`. */
  legadoAdoptadoPor?: string;
}

const ROLES_VALIDOS: readonly RolGrupoRegistrado[] = ['TITULAR', 'CUIDADOR', 'MIEMBRO', 'LECTOR'];
const ESTADOS_VALIDOS: readonly EstadoGrupoRegistrado[] = ['ACTIVO', 'SIN_ACCESO', 'REVOCADO'];

// ─────────────────────────────────────────────────────────────────────────────
// Huellas síncronas (cuenta, backend y clave compuesta de partición)
// ─────────────────────────────────────────────────────────────────────────────

function cyrb53(texto: string, semilla: number): string {
  let h1 = 0xdeadbeef ^ semilla;
  let h2 = 0x41c6ce57 ^ semilla;
  for (let i = 0; i < texto.length; i++) {
    const c = texto.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 >>> 13, 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 >>> 13, 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

export function huellaDeCuentaSincrona(sal: string, sub: string): string {
  const base = `${sal}:${sub}`;
  return cyrb53(base, 1) + cyrb53(base, 7919);
}

export function huellaDeBackendSincrona(sal: string, urlBackend: string): string {
  const base = `${sal}:backend:${urlBackend.trim()}`;
  return cyrb53(base, 31) + cyrb53(base, 104729);
}

export function claveParticionSincrona(
  sal: string,
  sub: string | null | undefined,
  urlBackend: string | null | undefined,
): string | null {
  if (!sub || !sub.trim() || !esUrlBackendValida(urlBackend)) return null;
  const hCuenta = huellaDeCuentaSincrona(sal, sub.trim());
  const hBackend = huellaDeBackendSincrona(sal, String(urlBackend).trim());
  return `${hCuenta}:${hBackend}`;
}

export function esClaveParticionValida(clave: unknown): clave is string {
  return typeof clave === 'string' && /^[0-9a-f]{28}:[0-9a-f]{28}$/.test(clave);
}

function salNueva(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.getRandomValues) {
    return Array.from(c.getRandomValues(new Uint8Array(16)), (b) =>
      b.toString(16).padStart(2, '0'),
    ).join('');
  }
  return (cyrb53(String(Date.now()), 17) + cyrb53(String(Math.random()), 97)).slice(0, 32);
}

function idGrupoDeterminista(sal: string, urlBackend: string): string {
  return `grp-${huellaDeBackendSincrona(sal, urlBackend).slice(0, 12)}`;
}

/**
 * Limpia el alias visible del grupo y rechaza cualquier cadena con `@` para
 * impedir que se guarde un correo electrónico como nombre de familia.
 */
export function sanitizarAliasFamilia(alias: unknown, indice = 1): string {
  const respaldo = indice <= 1 ? 'Mi familia' : `Familia ${indice}`;
  if (typeof alias !== 'string') return respaldo;
  const limpio = alias.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 60);
  if (!limpio || limpio.includes('@')) return respaldo;
  return limpio;
}

function normalizarGrupo(
  crudo: unknown,
  sal: string,
  indice: number,
  ahoraIso: string,
): GrupoRegistrado | null {
  if (!crudo || typeof crudo !== 'object' || Array.isArray(crudo)) return null;
  const g = crudo as Record<string, unknown>;
  if (!esUrlBackendValida(g.urlBackend)) return null;
  const url = String(g.urlBackend).trim();
  const rol =
    typeof g.rolUltimo === 'string' && (ROLES_VALIDOS as readonly string[]).includes(g.rolUltimo)
      ? (g.rolUltimo as RolGrupoRegistrado)
      : null;
  const estado =
    typeof g.estado === 'string' && (ESTADOS_VALIDOS as readonly string[]).includes(g.estado)
      ? (g.estado as EstadoGrupoRegistrado)
      : 'ACTIVO';
  const agregadoEn =
    typeof g.agregadoEn === 'string' && !Number.isNaN(Date.parse(g.agregadoEn))
      ? g.agregadoEn
      : ahoraIso;
  const idGrupo =
    typeof g.idGrupo === 'string' && /^grp-[0-9a-f]{8,28}$/.test(g.idGrupo)
      ? g.idGrupo
      : idGrupoDeterminista(sal, url);

  const versionBackend =
    typeof g.versionBackend === 'string' && /^[a-z0-9._-]{1,16}$/i.test(g.versionBackend.trim())
      ? g.versionBackend.trim()
      : null;
  const requiereActualizacion = Boolean(g.requiereActualizacion);

  return {
    idGrupo,
    urlBackend: url,
    aliasFamilia: sanitizarAliasFamilia(g.aliasFamilia, indice),
    rolUltimo: rol,
    activo: Boolean(g.activo),
    estado,
    ...(versionBackend ? { versionBackend } : {}),
    ...(requiereActualizacion ? { requiereActualizacion: true } : {}),
    agregadoEn,
  };
}

function normalizarListaGrupos(
  listaCruda: unknown,
  sal: string,
  ahoraIso: string,
): GrupoRegistrado[] {
  if (!Array.isArray(listaCruda)) return [];
  const porUrl = new Map<string, GrupoRegistrado>();
  for (const item of listaCruda) {
    const g = normalizarGrupo(item, sal, porUrl.size + 1, ahoraIso);
    if (!g) continue;
    porUrl.set(g.urlBackend, g);
  }
  const lista = Array.from(porUrl.values());
  if (lista.length === 0) return [];

  // Garantizar exactamente un grupo activo por cuenta
  const indiceActivo = lista.findIndex((g) => g.activo);
  const elegido = indiceActivo >= 0 ? indiceActivo : 0;
  return lista.map((g, i) => ({ ...g, activo: i === elegido }));
}

// ─────────────────────────────────────────────────────────────────────────────
// Lectura, validación para purga y migración idempotente v1 → v2
// ─────────────────────────────────────────────────────────────────────────────

function leerLegadoFamiliaV1(almacen: AlmacenSimple): string | null {
  try {
    const v = almacen.getItem(CLAVE_SESION_FAMILIAR);
    return esUrlBackendValida(v) ? String(v).trim() : null;
  } catch {
    return null;
  }
}

function leerLegadoHojasV1(almacen: AlmacenSimple): RegistroLegadoV1 | null {
  try {
    const crudo = almacen.getItem(CLAVE_HOJAS_POR_CUENTA);
    if (!crudo) return null;
    const r = JSON.parse(crudo) as RegistroLegadoV1 | null;
    if (
      r &&
      r.v === 1 &&
      typeof r.sal === 'string' &&
      r.sal.length >= 8 &&
      r.cuentas &&
      typeof r.cuentas === 'object' &&
      !Array.isArray(r.cuentas)
    ) {
      return r;
    }
  } catch {
    /* corrupto */
  }
  return null;
}

function escribirRegistroV2(almacen: AlmacenSimple, r: RegistroGruposV2): boolean {
  try {
    almacen.setItem(CLAVE_GRUPOS_POR_CUENTA, JSON.stringify(r));
    return true;
  } catch {
    return false;
  }
}

/**
 * Comprueba que el valor almacenado en `pate:grupos:v2` o `pate:hojas:v1` sea
 * un registro legítimo (solo huellas hexadecimales y URLs `/exec` válidas, sin
 * correos ni datos clínicos infiltrados). Lo usa `purgaLocal.ts`.
 */
export function esRegistroGruposSano(crudo: string | null | undefined): boolean {
  if (!crudo || typeof crudo !== 'string') return false;
  if (crudo.includes('@')) return false;
  try {
    const parsed = JSON.parse(crudo) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
    if (parsed.v === 1) {
      if (typeof parsed.sal !== 'string' || !parsed.cuentas || typeof parsed.cuentas !== 'object') {
        return false;
      }
      for (const [k, url] of Object.entries(parsed.cuentas as Record<string, unknown>)) {
        if (!/^[0-9a-f]{28}$/.test(k) || !esUrlBackendValida(url)) return false;
      }
      return true;
    }
    if (parsed.v === 2) {
      if (typeof parsed.sal !== 'string' || !parsed.cuentas || typeof parsed.cuentas !== 'object') {
        return false;
      }
      if (
        parsed.sinDuenoUrl !== undefined &&
        parsed.sinDuenoUrl !== null &&
        !esUrlBackendValida(parsed.sinDuenoUrl)
      ) {
        return false;
      }
      for (const [k, lista] of Object.entries(parsed.cuentas as Record<string, unknown>)) {
        if (!/^[0-9a-f]{28}$/.test(k) || !Array.isArray(lista)) return false;
        for (const item of lista) {
          if (!item || typeof item !== 'object' || !esUrlBackendValida((item as { urlBackend?: unknown }).urlBackend)) {
            return false;
          }
        }
      }
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Lee `pate:grupos:v2`. Si no existe (o convive con `pate:hojas:v1`), migra de
 * manera automática e idempotente conservando la `sal` original para no romper
 * las huellas ya calculadas.
 */
export function leerRegistroGrupos(
  almacen: AlmacenSimple,
  ahoraIso = new Date().toISOString(),
): RegistroGruposV2 {
  let v2: RegistroGruposV2 | null = null;
  try {
    const crudo = almacen.getItem(CLAVE_GRUPOS_POR_CUENTA);
    if (crudo) {
      const p = JSON.parse(crudo) as Partial<RegistroGruposV2> | null;
      if (
        p &&
        p.v === 2 &&
        typeof p.sal === 'string' &&
        p.sal.length >= 8 &&
        p.cuentas &&
        typeof p.cuentas === 'object' &&
        !Array.isArray(p.cuentas)
      ) {
        const cuentasLimpias: Record<string, GrupoRegistrado[]> = {};
        for (const [huella, lista] of Object.entries(p.cuentas)) {
          if (!/^[0-9a-f]{28}$/.test(huella)) continue;
          const normalizada = normalizarListaGrupos(lista, p.sal, ahoraIso);
          if (normalizada.length > 0) cuentasLimpias[huella] = normalizada;
        }
        v2 = {
          v: 2,
          sal: p.sal,
          cuentas: cuentasLimpias,
          ...(esUrlBackendValida(p.sinDuenoUrl) ? { sinDuenoUrl: String(p.sinDuenoUrl).trim() } : {}),
          ...(typeof p.legadoAdoptadoPor === 'string' && /^[0-9a-f]{28}$/.test(p.legadoAdoptadoPor)
            ? { legadoAdoptadoPor: p.legadoAdoptadoPor }
            : {}),
        };
      }
    }
  } catch {
    v2 = null;
  }

  const v1 = leerLegadoHojasV1(almacen);
  if (v1) {
    const sal = v2?.sal ?? v1.sal;
    const cuentas: Record<string, GrupoRegistrado[]> = { ...(v2?.cuentas ?? {}) };
    let huboCambios = v2 === null;

    for (const [huellaV1, urlCruda] of Object.entries(v1.cuentas)) {
      if (!/^[0-9a-f]{28}$/.test(huellaV1) || !esUrlBackendValida(urlCruda)) continue;
      const url = String(urlCruda).trim();
      const existentes = cuentas[huellaV1] ?? [];
      if (!existentes.some((g) => g.urlBackend === url)) {
        const nuevo: GrupoRegistrado = {
          idGrupo: idGrupoDeterminista(sal, url),
          urlBackend: url,
          aliasFamilia: sanitizarAliasFamilia(undefined, existentes.length + 1),
          rolUltimo: null,
          activo: existentes.length === 0,
          estado: 'ACTIVO',
          agregadoEn: ahoraIso,
        };
        cuentas[huellaV1] = [...existentes, nuevo];
        huboCambios = true;
      }
    }

    const fusionado: RegistroGruposV2 = {
      v: 2,
      sal,
      cuentas,
      ...(v2?.sinDuenoUrl ? { sinDuenoUrl: v2.sinDuenoUrl } : {}),
      ...(v2?.legadoAdoptadoPor
        ? { legadoAdoptadoPor: v2.legadoAdoptadoPor }
        : v1.legadoDe && /^[0-9a-f]{28}$/.test(v1.legadoDe)
          ? { legadoAdoptadoPor: v1.legadoDe }
          : {}),
    };

    if (huboCambios) escribirRegistroV2(almacen, fusionado);
    try {
      almacen.removeItem(CLAVE_HOJAS_POR_CUENTA);
    } catch {
      /* sin efecto */
    }
    return fusionado;
  }

  if (v2) return v2;

  const inicial: RegistroGruposV2 = { v: 2, sal: salNueva(), cuentas: {} };
  escribirRegistroV2(almacen, inicial);
  return inicial;
}

/** Devuelve la sal persistente del registro de grupos para calcular huellas de partición. */
export function salDeGrupos(almacen: AlmacenSimple | null | undefined): string {
  if (!almacen) return 'sal-memoria-volatil';
  return leerRegistroGrupos(almacen).sal;
}

// ─────────────────────────────────────────────────────────────────────────────
// Operaciones multi-familia por cuenta
// ─────────────────────────────────────────────────────────────────────────────

function adoptarPendientesSiProcede(
  almacen: AlmacenSimple,
  r: RegistroGruposV2,
  huellaCuenta: string,
  ahoraIso: string,
): RegistroGruposV2 {
  const actuales = r.cuentas[huellaCuenta] ?? [];

  // 1 · Un `?hoja=` recién abierto antes de iniciar sesión tiene prioridad para quien entra a continuación
  if (r.sinDuenoUrl && esUrlBackendValida(r.sinDuenoUrl)) {
    const urlPendiente = r.sinDuenoUrl;
    const desactivados = actuales.map((g) => ({ ...g, activo: false }));
    const yaEstaba = desactivados.find((g) => g.urlBackend === urlPendiente);
    const actualizados = yaEstaba
      ? desactivados.map((g) => (g.urlBackend === urlPendiente ? { ...g, activo: true, estado: 'ACTIVO' as const } : g))
      : [
          ...desactivados,
          {
            idGrupo: idGrupoDeterminista(r.sal, urlPendiente),
            urlBackend: urlPendiente,
            aliasFamilia: sanitizarAliasFamilia(undefined, desactivados.length + 1),
            rolUltimo: null,
            activo: true,
            estado: 'ACTIVO' as const,
            agregadoEn: ahoraIso,
          },
        ];
    const siguiente: RegistroGruposV2 = {
      ...r,
      cuentas: { ...r.cuentas, [huellaCuenta]: actualizados },
      legadoAdoptadoPor: huellaCuenta,
    };
    delete siguiente.sinDuenoUrl;
    escribirRegistroV2(almacen, siguiente);
    return siguiente;
  }

  // 2 · Migración desde `pate:familia:v1` para una cuenta sin grupos si nadie más la adoptó
  if (actuales.length === 0) {
    const legado = leerLegadoFamiliaV1(almacen);
    if (legado && (!r.legadoAdoptadoPor || r.legadoAdoptadoPor === huellaCuenta)) {
      const grupoMigrado: GrupoRegistrado = {
        idGrupo: idGrupoDeterminista(r.sal, legado),
        urlBackend: legado,
        aliasFamilia: 'Mi familia',
        rolUltimo: null,
        activo: true,
        estado: 'ACTIVO',
        agregadoEn: ahoraIso,
      };
      const siguiente: RegistroGruposV2 = {
        ...r,
        cuentas: { ...r.cuentas, [huellaCuenta]: [grupoMigrado] },
        legadoAdoptadoPor: huellaCuenta,
      };
      escribirRegistroV2(almacen, siguiente);
      return siguiente;
    }
  }

  return r;
}

export function listarGruposDeCuenta(
  almacen: AlmacenSimple | null | undefined,
  sub: string | null | undefined,
): GrupoRegistrado[] {
  if (!almacen || !sub || !sub.trim()) return [];
  const ahoraIso = new Date().toISOString();
  const base = leerRegistroGrupos(almacen, ahoraIso);
  const h = huellaDeCuentaSincrona(base.sal, sub.trim());
  const r = adoptarPendientesSiProcede(almacen, base, h, ahoraIso);
  return (r.cuentas[h] ?? []).map((g) => ({ ...g }));
}

export function grupoActivoDeCuenta(
  almacen: AlmacenSimple | null | undefined,
  sub: string | null | undefined,
): GrupoRegistrado | null {
  const grupos = listarGruposDeCuenta(almacen, sub);
  if (grupos.length === 0) return null;
  return grupos.find((g) => g.activo) ?? grupos[0];
}

export interface EntradaNuevoGrupo {
  urlBackend: string;
  aliasFamilia?: string;
  rolUltimo?: RolGrupoRegistrado | null;
  estado?: EstadoGrupoRegistrado;
  versionBackend?: string | null;
  requiereActualizacion?: boolean;
  agregadoEn?: string;
}

/**
 * Registra un grupo nuevo para `sub` (o actualiza y activa el existente si ya
 * tenía esa misma `urlBackend`) sin sobrescribir los demás grupos de la cuenta.
 */
export function agregarOActivarGrupo(
  almacen: AlmacenSimple | null | undefined,
  sub: string | null | undefined,
  entrada: EntradaNuevoGrupo,
): GrupoRegistrado | null {
  if (!almacen || !esUrlBackendValida(entrada.urlBackend)) return null;
  const limpia = entrada.urlBackend.trim();
  const ahoraIso = entrada.agregadoEn ?? new Date().toISOString();
  const r = leerRegistroGrupos(almacen, ahoraIso);

  try {
    almacen.setItem(CLAVE_SESION_FAMILIAR, limpia);
  } catch {
    return null;
  }

  if (!sub || !sub.trim()) {
    const sinCuenta: RegistroGruposV2 = { ...r, sinDuenoUrl: limpia };
    delete sinCuenta.legadoAdoptadoPor;
    if (!escribirRegistroV2(almacen, sinCuenta)) return null;
    return {
      idGrupo: idGrupoDeterminista(r.sal, limpia),
      urlBackend: limpia,
      aliasFamilia: sanitizarAliasFamilia(entrada.aliasFamilia, 1),
      rolUltimo: entrada.rolUltimo ?? null,
      activo: true,
      estado: entrada.estado ?? 'ACTIVO',
      agregadoEn: ahoraIso,
    };
  }

  const h = huellaDeCuentaSincrona(r.sal, sub.trim());
  const previos = r.cuentas[h] ?? [];
  const existente = previos.find((g) => g.urlBackend === limpia);

  let resultante: GrupoRegistrado;
  let nuevaLista: GrupoRegistrado[];
  if (existente) {
    resultante = {
      ...existente,
      aliasFamilia:
        entrada.aliasFamilia !== undefined
          ? sanitizarAliasFamilia(entrada.aliasFamilia, previos.indexOf(existente) + 1)
          : existente.aliasFamilia,
      rolUltimo: entrada.rolUltimo !== undefined ? entrada.rolUltimo : existente.rolUltimo,
      estado: entrada.estado ?? 'ACTIVO',
      ...(entrada.versionBackend !== undefined
        ? entrada.versionBackend
          ? { versionBackend: entrada.versionBackend }
          : { versionBackend: undefined }
        : {}),
      ...(entrada.requiereActualizacion !== undefined
        ? { requiereActualizacion: entrada.requiereActualizacion }
        : {}),
      activo: true,
    };
    nuevaLista = previos.map((g) =>
      g.urlBackend === limpia ? resultante : { ...g, activo: false },
    );
  } else {
    resultante = {
      idGrupo: idGrupoDeterminista(r.sal, limpia),
      urlBackend: limpia,
      aliasFamilia: sanitizarAliasFamilia(entrada.aliasFamilia, previos.length + 1),
      rolUltimo: entrada.rolUltimo ?? null,
      activo: true,
      estado: entrada.estado ?? 'ACTIVO',
      ...(entrada.versionBackend ? { versionBackend: entrada.versionBackend } : {}),
      ...(entrada.requiereActualizacion ? { requiereActualizacion: true } : {}),
      agregadoEn: ahoraIso,
    };
    nuevaLista = [...previos.map((g) => ({ ...g, activo: false })), resultante];
  }

  const siguiente: RegistroGruposV2 = {
    ...r,
    cuentas: { ...r.cuentas, [h]: nuevaLista },
    legadoAdoptadoPor: h,
  };
  delete siguiente.sinDuenoUrl;
  if (!escribirRegistroV2(almacen, siguiente)) return null;
  return { ...resultante };
}

/** Cambia el grupo activo de `sub` por `idGrupo` o por `urlBackend`. */
export function activarGrupoDeCuenta(
  almacen: AlmacenSimple | null | undefined,
  sub: string | null | undefined,
  idGrupoOUrl: string,
): GrupoRegistrado | null {
  if (!almacen || !sub || !sub.trim() || !idGrupoOUrl) return null;
  const r = leerRegistroGrupos(almacen);
  const h = huellaDeCuentaSincrona(r.sal, sub.trim());
  const lista = r.cuentas[h] ?? [];
  const objetivo = lista.find((g) => g.idGrupo === idGrupoOUrl || g.urlBackend === idGrupoOUrl);
  if (!objetivo) return null;

  const nuevaLista = lista.map((g) => ({
    ...g,
    activo: g.idGrupo === objetivo.idGrupo,
  }));
  const siguiente: RegistroGruposV2 = {
    ...r,
    cuentas: { ...r.cuentas, [h]: nuevaLista },
    legadoAdoptadoPor: h,
  };
  if (!escribirRegistroV2(almacen, siguiente)) return null;
  try {
    almacen.setItem(CLAVE_SESION_FAMILIAR, objetivo.urlBackend);
  } catch {
    /* opcional */
  }
  return { ...objetivo, activo: true };
}

/** Actualiza alias, último rol conocido o estado (`ACTIVO` / `SIN_ACCESO` / `REVOCADO`). */
export function actualizarMetadatosGrupo(
  almacen: AlmacenSimple | null | undefined,
  sub: string | null | undefined,
  idGrupoOUrl: string,
  cambios: {
    aliasFamilia?: string;
    rolUltimo?: RolGrupoRegistrado | null;
    estado?: EstadoGrupoRegistrado;
    versionBackend?: string | null;
    requiereActualizacion?: boolean;
  },
): GrupoRegistrado | null {
  if (!almacen || !sub || !sub.trim() || !idGrupoOUrl) return null;
  const r = leerRegistroGrupos(almacen);
  const h = huellaDeCuentaSincrona(r.sal, sub.trim());
  const lista = r.cuentas[h] ?? [];
  const idx = lista.findIndex((g) => g.idGrupo === idGrupoOUrl || g.urlBackend === idGrupoOUrl);
  if (idx === -1) return null;

  const actual = lista[idx];
  const actualizado: GrupoRegistrado = {
    ...actual,
    aliasFamilia:
      cambios.aliasFamilia !== undefined
        ? sanitizarAliasFamilia(cambios.aliasFamilia, idx + 1)
        : actual.aliasFamilia,
    rolUltimo: cambios.rolUltimo !== undefined ? cambios.rolUltimo : actual.rolUltimo,
    estado: cambios.estado !== undefined ? cambios.estado : actual.estado,
    ...(cambios.versionBackend !== undefined
      ? cambios.versionBackend
        ? { versionBackend: cambios.versionBackend }
        : { versionBackend: undefined }
      : {}),
    ...(cambios.requiereActualizacion !== undefined
      ? { requiereActualizacion: cambios.requiereActualizacion }
      : {}),
  };
  const nuevaLista = lista.map((g, i) => (i === idx ? actualizado : g));
  if (!escribirRegistroV2(almacen, { ...r, cuentas: { ...r.cuentas, [h]: nuevaLista } })) {
    return null;
  }
  return { ...actualizado };
}

/** Retira un grupo de la cuenta `sub` sin tocar los de otras cuentas. */
export function retirarGrupoDeCuenta(
  almacen: AlmacenSimple | null | undefined,
  sub: string | null | undefined,
  idGrupoOUrl: string,
): boolean {
  if (!almacen || !sub || !sub.trim() || !idGrupoOUrl) return false;
  const r = leerRegistroGrupos(almacen);
  const h = huellaDeCuentaSincrona(r.sal, sub.trim());
  const lista = r.cuentas[h] ?? [];
  const filtrada = lista.filter((g) => g.idGrupo !== idGrupoOUrl && g.urlBackend !== idGrupoOUrl);
  if (filtrada.length === lista.length) return false;

  const nuevasCuentas = { ...r.cuentas };
  if (filtrada.length === 0) {
    delete nuevasCuentas[h];
    if (r.legadoAdoptadoPor === h) {
      try {
        almacen.removeItem(CLAVE_SESION_FAMILIAR);
      } catch {
        /* sin efecto */
      }
    }
  } else {
    const algunActivo = filtrada.some((g) => g.activo);
    const reordenada = filtrada.map((g, i) => ({
      ...g,
      activo: algunActivo ? g.activo : i === 0,
    }));
    nuevasCuentas[h] = reordenada;
    const nuevoActivo = reordenada.find((g) => g.activo);
    if (nuevoActivo) {
      try {
        almacen.setItem(CLAVE_SESION_FAMILIAR, nuevoActivo.urlBackend);
      } catch {
        /* sin efecto */
      }
    }
  }

  return escribirRegistroV2(almacen, { ...r, cuentas: nuevasCuentas });
}

// ─────────────────────────────────────────────────────────────────────────────
// Adaptadores compatibles con `hojaPorCuenta.ts`
// ─────────────────────────────────────────────────────────────────────────────

export function resolverHoja(
  almacen: AlmacenSimple | null | undefined,
  sub: string | null | undefined,
  defecto: string | null,
): HojaResuelta {
  if (!almacen) return { url: defecto, origen: defecto ? 'defecto' : null };

  if (sub && sub.trim()) {
    const activo = grupoActivoDeCuenta(almacen, sub);
    if (activo && esUrlBackendValida(activo.urlBackend)) {
      return { url: activo.urlBackend, origen: 'cuenta' };
    }
    return { url: defecto, origen: defecto ? 'defecto' : null };
  }

  const r = leerRegistroGrupos(almacen);
  if (r.sinDuenoUrl && esUrlBackendValida(r.sinDuenoUrl)) {
    return { url: r.sinDuenoUrl, origen: 'sin-dueno' };
  }
  const legado = leerLegadoFamiliaV1(almacen);
  if (legado && !r.legadoAdoptadoPor) {
    return { url: legado, origen: 'sin-dueno' };
  }
  return { url: defecto, origen: defecto ? 'defecto' : null };
}

export function guardarHojaVerificada(
  almacen: AlmacenSimple | null | undefined,
  url: string,
  sub: string | null | undefined,
  aliasFamilia?: string,
  metadatosVersion?: { versionBackend?: string | null; requiereActualizacion?: boolean },
): boolean {
  return (
    agregarOActivarGrupo(almacen, sub, {
      urlBackend: url,
      aliasFamilia,
      ...(metadatosVersion?.versionBackend ? { versionBackend: metadatosVersion.versionBackend } : {}),
      ...(metadatosVersion?.requiereActualizacion !== undefined
        ? { requiereActualizacion: metadatosVersion.requiereActualizacion }
        : {}),
    }) !== null
  );
}
