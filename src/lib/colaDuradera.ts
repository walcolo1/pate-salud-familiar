/**
 * La cola duradera particionada por `(huellaCuenta, huellaBackend)` — Fase 3
 * ════════════════════════════════════════════════════════════════════════════
 *
 * Guarda los lotes de mutaciones ya construidos en `localStorage` bajo
 * `pate:cola:v3` antes de salir a la red. Cada lote lleva dos huellas SHA-256
 * con sal local (`cuenta` y `backend`):
 *
 *   · Un lote creado en la Familia A **jamás** puede despacharse contra la
 *     Familia B, ni siquiera con el mismo `sub` de Google.
 *   · Un lote creado por la Cuenta 1 **jamás** sale con la credencial de la
 *     Cuenta 2.
 *   · Migra de forma transparente los lotes heredados de `pate:cola:v1`
 *     (formatos v1 y v2), dejándolos retenidos hasta que `atribuirSinDestino`
 *     fije la pareja `(cuenta, backend)` correspondiente.
 */

import { nuevaSal } from './huellaCuenta';
import { verboDeTabla } from './router';
import type { Mutacion } from './transporteBackend';

export const CLAVE_COLA = 'pate:cola:v3';
export const CLAVE_COLA_LEGADA = 'pate:cola:v1';

const VERSION = 3;

export interface AlmacenCola {
  getItem(clave: string): string | null;
  setItem(clave: string, valor: string): void;
  removeItem(clave: string): void;
}

export type AccionMutacion = 'ESCRIBIR' | 'DAR_DE_BAJA';

export interface MutacionGuardada extends Mutacion {
  accion: AccionMutacion;
}

export interface LotePendiente {
  id: string;
  /** Huella SHA-256 de la cuenta (`huellaCuenta`). `null` en lotes heredados sin atribuir. */
  cuenta: string | null;
  /** Huella SHA-256 del despliegue `/exec` (`huellaBackend`). `null` en lotes heredados v1/v2 sin atribuir. */
  backend: string | null;
  /** Cuándo se hizo el cambio. ISO 8601. */
  creadoEn: string;
  mutaciones: MutacionGuardada[];
}

function accionDe(m: Mutacion): AccionMutacion {
  const baja = m.fila?.borrado_en;
  return baja !== undefined && baja !== null && baja !== '' ? 'DAR_DE_BAJA' : 'ESCRIBIR';
}

export function paraEnviar(lote: LotePendiente): Mutacion[] {
  return lote.mutaciones.map((m) => {
    const salida: Mutacion = { tabla: m.tabla, fila: m.fila };
    if (m.pacienteId !== undefined) salida.pacienteId = m.pacienteId;
    if (m.especie !== undefined) salida.especie = m.especie;
    return salida;
  });
}

const esObjetoPlano = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function mutacionValida(v: unknown): v is MutacionGuardada {
  if (!esObjetoPlano(v)) return false;
  if (typeof v.tabla !== 'string' || verboDeTabla(v.tabla) === null) return false;
  if (!esObjetoPlano(v.fila)) return false;
  if (v.accion !== 'ESCRIBIR' && v.accion !== 'DAR_DE_BAJA') return false;
  if (v.pacienteId !== undefined && typeof v.pacienteId !== 'string') return false;
  if (v.especie !== undefined && v.especie !== 'HUMANO' && v.especie !== 'MASCOTA') return false;
  return true;
}

function loteValido(v: unknown): v is LotePendiente {
  if (!esObjetoPlano(v)) return false;
  if (typeof v.id !== 'string' || v.id.length === 0) return false;
  if (v.cuenta !== undefined && v.cuenta !== null && (typeof v.cuenta !== 'string' || v.cuenta.length === 0)) {
    return false;
  }
  if (v.backend !== undefined && v.backend !== null && (typeof v.backend !== 'string' || v.backend.length === 0)) {
    return false;
  }
  if (typeof v.creadoEn !== 'string' || Number.isNaN(Date.parse(v.creadoEn))) return false;
  if (!Array.isArray(v.mutaciones) || v.mutaciones.length === 0) return false;
  return v.mutaciones.every(mutacionValida);
}

interface Leido {
  sal: string | null;
  lotes: LotePendiente[];
  veniaDeLegado: boolean;
}

function interpretarCrudo(crudo: string | null): Omit<Leido, 'veniaDeLegado'> | null {
  if (!crudo) return null;
  try {
    const datos = JSON.parse(crudo) as { version?: unknown; sal?: unknown; lotes?: unknown };
    const ver = datos?.version;
    if ((ver !== 1 && ver !== 2 && ver !== VERSION) || !Array.isArray(datos.lotes)) return null;
    const sal =
      (ver === 2 || ver === VERSION) && typeof datos.sal === 'string' && /^[0-9a-f]{32}$/.test(datos.sal)
        ? datos.sal
        : null;
    const lotes = datos.lotes.filter(loteValido).map((l) => ({
      ...l,
      cuenta: ver === 1 ? null : (l.cuenta ?? null),
      backend: ver === VERSION ? (l.backend ?? null) : null,
    }));
    return { sal, lotes };
  } catch {
    return null;
  }
}

function leer(almacen: AlmacenCola | null | undefined): Leido {
  const vacio: Leido = { sal: null, lotes: [], veniaDeLegado: false };
  if (!almacen) return vacio;
  try {
    const actual = interpretarCrudo(almacen.getItem(CLAVE_COLA));
    if (actual) return { ...actual, veniaDeLegado: false };

    const legado = interpretarCrudo(almacen.getItem(CLAVE_COLA_LEGADA));
    if (legado) return { ...legado, veniaDeLegado: true };
    return vacio;
  } catch {
    return vacio;
  }
}

/** Lee y valida los lotes pendientes (tanto `pate:cola:v3` como legado `pate:cola:v1`). Nunca lanza. */
export function leerCola(almacen: AlmacenCola | null | undefined): LotePendiente[] {
  return leer(almacen).lotes;
}

function idAleatorio(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return `lote-${c.randomUUID()}`;
  return `lote-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export interface OpcionesCola {
  ahora?: () => string;
  generarId?: () => string;
}

export class ColaDuradera {
  private enMemoria: LotePendiente[];
  private salActual: string | null;
  private escrituraFallida = false;
  private readonly ahora: () => string;
  private readonly generarId: () => string;

  constructor(
    private readonly almacen: AlmacenCola | null,
    opciones: OpcionesCola = {},
  ) {
    this.ahora = opciones.ahora ?? (() => new Date().toISOString());
    this.generarId = opciones.generarId ?? idAleatorio;
    const leido = leer(almacen);
    this.enMemoria = leido.lotes;
    this.salActual = leido.sal;
    if (leido.veniaDeLegado && leido.lotes.length > 0) {
      this.persistir();
    }
  }

  get sal(): string {
    if (this.salActual === null) {
      this.salActual = nuevaSal();
      this.persistir();
    }
    return this.salActual;
  }

  /**
   * Devuelve el primer lote que coincida EXACTAMENTE con `(cuenta, backend)`.
   * Si falta cualquiera de las dos huellas, nunca coincide con nada.
   */
  primeroDe(cuenta: string, backend: string): LotePendiente | null {
    if (!cuenta || !backend) return null;
    return this.enMemoria.find((l) => l.cuenta === cuenta && l.backend === backend) ?? null;
  }

  longitudDe(cuenta: string, backend: string): number {
    if (!cuenta || !backend) return 0;
    return this.enMemoria.filter((l) => l.cuenta === cuenta && l.backend === backend).length;
  }

  /**
   * Migración de lotes heredados (v1 sin `cuenta`, o v2 con `cuenta` y sin
   * `backend`) hacia la pareja `(cuenta, backend)` activa. Nunca reasigna lotes
   * que ya pertenecían a otra cuenta o a otro backend.
   */
  atribuirSinCuenta(cuenta: string, backend: string | null = null): number {
    if (!cuenta) return 0;
    let n = 0;
    this.enMemoria = this.enMemoria.map((l) => {
      if (l.cuenta === null) {
        n++;
        return { ...l, cuenta, backend: l.backend ?? backend };
      }
      if (l.cuenta === cuenta && l.backend === null && backend !== null) {
        n++;
        return { ...l, backend };
      }
      return l;
    });
    if (n > 0) this.persistir();
    return n;
  }

  get longitud(): number {
    return this.enMemoria.length;
  }

  get duradera(): boolean {
    return this.almacen !== null && !this.escrituraFallida;
  }

  lotes(): readonly LotePendiente[] {
    return this.enMemoria;
  }

  primero(): LotePendiente | null {
    return this.enMemoria[0] ?? null;
  }

  /** Guarda un lote asociado a `(cuenta, backend)` antes de intentar enviarlo. */
  encolar(
    mutaciones: readonly Mutacion[],
    cuenta: string | null,
    backend: string | null = null,
  ): LotePendiente | null {
    if (mutaciones.length === 0) return null;
    const lote: LotePendiente = {
      id: this.generarId(),
      cuenta,
      backend,
      creadoEn: this.ahora(),
      mutaciones: mutaciones.map((m) => ({ ...m, accion: accionDe(m) })),
    };
    this.enMemoria = [...this.enMemoria, lote];
    this.persistir();
    return lote;
  }

  quitar(id: string): void {
    this.enMemoria = this.enMemoria.filter((l) => l.id !== id);
    this.persistir();
  }

  descartarTodo(): void {
    this.enMemoria = [];
    this.persistir();
  }

  private persistir(): void {
    if (!this.almacen) return;
    try {
      this.almacen.removeItem(CLAVE_COLA_LEGADA);
      if (this.enMemoria.length === 0) {
        this.almacen.removeItem(CLAVE_COLA);
      } else {
        if (this.salActual === null) this.salActual = nuevaSal();
        this.almacen.setItem(
          CLAVE_COLA,
          JSON.stringify({ version: VERSION, sal: this.salActual, lotes: this.enMemoria }),
        );
      }
      this.escrituraFallida = false;
    } catch {
      this.escrituraFallida = true;
    }
  }
}
