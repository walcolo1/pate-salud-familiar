/**
 * El despachador de la cola duradera con aislamiento `(cuenta, backend)` — Fase 3
 * ════════════════════════════════════════════════════════════════════════════
 *
 * Vacía la cola en orden FIFO estricto dentro de cada partición `(cuenta, backend)`.
 * Antes de despachar CADA lote verifica que AMBAS huellas sigan coincidiendo con
 * la sesión y la familia activas: si el usuario cambia rápido de Familia A a
 * Familia B, ningún lote pendiente de A se envía jamás contra el backend de B.
 */

import type { ColaDuradera } from './colaDuradera';
import { paraEnviar } from './colaDuradera';
import type { Mutacion } from './transporteBackend';

export interface Rechazo {
  id: string;
  codigo: string;
}

export interface ContextoColaActiva {
  cuenta: string;
  backend: string;
}

export interface InformeDespacho {
  enviados: string[];
  rechazados: Rechazo[];
  /** Todo lo que queda en la cola (de cualquier cuenta o familia). */
  quedan: number;
  /** Lo que queda específicamente de la pareja `(cuenta, backend)` activa. */
  quedanPropios: number;
  /** Lotes de otra cuenta, de otra familia o sin destino atribuido. */
  retenidos: number;
  /** El código del fallo pasajero que detuvo el despacho, si lo hubo. */
  detenidoPor?: string;
}

export interface DependenciasDespacho {
  cola: ColaDuradera;
  enviar(mutaciones: Mutacion[], destino: ContextoColaActiva): Promise<void>;
  /**
   * Fase 3 · Devuelve `{ cuenta, backend }` (huellas activas). Si cualquiera
   * falta (`null`), no se despacha ningún lote.
   */
  contextoActivo?: () => Promise<{ cuenta: string | null; backend: string | null } | null>;
  /**
   * Compatibilidad con pruebas unitarias de una sola hoja: si no se pasa
   * `contextoActivo`, se usa `cuentaActiva` junto con `backendActivo` (por
   * defecto `'BACKEND_UNICO'`).
   */
  cuentaActiva?: () => Promise<string | null>;
  backendActivo?: () => Promise<string | null>;
  alCambiar?(longitud: number): void;
}

const ESPERAS = ['SIN_BACKEND', 'SIN_IDENTIDAD', 'CAMBIO_CONTEXTO'];

function clasificar(err: unknown): { pasajero: boolean; codigo: string } {
  const e = err as { codigo?: unknown; reintentable?: unknown } | null;
  const codigo = typeof e?.codigo === 'string' ? e.codigo : 'ERROR_DESCONOCIDO';
  return { pasajero: e?.reintentable === true || ESPERAS.includes(codigo), codigo };
}

export class DespachadorCola {
  private enCurso: Promise<InformeDespacho> | null = null;

  constructor(private readonly deps: DependenciasDespacho) {}

  vaciar(): Promise<InformeDespacho> {
    if (this.enCurso) return this.enCurso;
    this.enCurso = this.pasada().finally(() => {
      this.enCurso = null;
    });
    return this.enCurso;
  }

  private async resolverContexto(): Promise<
    { ok: true; ctx: ContextoColaActiva } | { ok: false; motivo: 'SIN_IDENTIDAD' | 'SIN_BACKEND' }
  > {
    try {
      if (this.deps.contextoActivo) {
        const ctx = await this.deps.contextoActivo();
        if (!ctx || !ctx.cuenta) return { ok: false, motivo: 'SIN_IDENTIDAD' };
        if (!ctx.backend) return { ok: false, motivo: 'SIN_BACKEND' };
        return { ok: true, ctx: { cuenta: ctx.cuenta, backend: ctx.backend } };
      }
      const cuenta = this.deps.cuentaActiva ? await this.deps.cuentaActiva() : null;
      if (!cuenta) return { ok: false, motivo: 'SIN_IDENTIDAD' };
      const backend = this.deps.backendActivo ? await this.deps.backendActivo() : 'BACKEND_UNICO';
      if (!backend) return { ok: false, motivo: 'SIN_BACKEND' };
      return { ok: true, ctx: { cuenta, backend } };
    } catch {
      return { ok: false, motivo: 'SIN_IDENTIDAD' };
    }
  }

  private async pasada(): Promise<InformeDespacho> {
    const { cola } = this.deps;
    const informe: InformeDespacho = {
      enviados: [],
      rechazados: [],
      quedan: cola.longitud,
      quedanPropios: 0,
      retenidos: 0,
    };
    if (cola.longitud === 0) return informe;

    const inicial = await this.resolverContexto();
    if (!inicial.ok) {
      informe.detenidoPor = inicial.motivo;
      informe.retenidos = cola.longitud;
      return informe;
    }

    const { cuenta, backend } = inicial.ctx;

    for (let lote = cola.primeroDe(cuenta, backend); lote; lote = cola.primeroDe(cuenta, backend)) {
      // Revalidación justo antes de enviar cada lote: si cambió la cuenta o la
      // familia activa mientras corría el lote previo, se corta de inmediato.
      const vigente = await this.resolverContexto();
      if (
        !vigente.ok ||
        vigente.ctx.cuenta !== lote.cuenta ||
        vigente.ctx.backend !== lote.backend
      ) {
        informe.detenidoPor = vigente.ok ? 'CAMBIO_CONTEXTO' : vigente.motivo;
        break;
      }

      try {
        await this.deps.enviar(paraEnviar(lote), vigente.ctx);
        cola.quitar(lote.id);
        informe.enviados.push(lote.id);
      } catch (err) {
        const { pasajero, codigo } = clasificar(err);
        if (pasajero) {
          informe.detenidoPor = codigo;
          break;
        }
        cola.quitar(lote.id);
        informe.rechazados.push({ id: lote.id, codigo });
      } finally {
        this.deps.alCambiar?.(cola.longitud);
      }
    }

    informe.quedan = cola.longitud;
    informe.quedanPropios = cola.longitudDe(cuenta, backend);
    informe.retenidos = cola.longitud - informe.quedanPropios;
    return informe;
  }
}

export interface ConTransaccion<T> {
  transaccion(): T & { lote(): Mutacion[] };
}

export async function construirLote<T>(
  repo: ConTransaccion<T>,
  accion: (tx: T) => Promise<unknown>,
): Promise<Mutacion[]> {
  const tx = repo.transaccion();
  await accion(tx);
  return tx.lote();
}

export function enviarConRepositorio(repo: { enviarLote(m: Mutacion[]): Promise<void> }) {
  return (mutaciones: Mutacion[]) => repo.enviarLote(mutaciones);
}

export interface Disparadores {
  sesion: { alRecibir(oyente: () => void): () => void };
  ventana: {
    addEventListener(tipo: string, oyente: () => void): void;
    removeEventListener(tipo: string, oyente: () => void): void;
  } | null;
  vaciar(): Promise<unknown>;
}

export function conectarDisparadores({ sesion, ventana, vaciar }: Disparadores): () => void {
  const intentar = () => void vaciar();
  const bajaSesion = sesion.alRecibir(intentar);
  ventana?.addEventListener('online', intentar);
  return () => {
    bajaSesion();
    ventana?.removeEventListener('online', intentar);
  };
}
