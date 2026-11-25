import { describe, it, expect } from 'vitest';
import { CLAVE_COLA, CLAVE_COLA_LEGADA, ColaDuradera, leerCola, paraEnviar, type AlmacenCola } from './colaDuradera';
import type { Mutacion } from './transporteBackend';

/**
 * Bloque H · la cola de reenvío sobrevive a una recarga.
 *
 * Hasta G4 guardaba **funciones** en memoria: un F5 o cerrar el navegador sin
 * conexión perdía los cambios pendientes, que seguían en pantalla pero nunca
 * llegaban a la hoja. Ahora guarda los lotes de mutaciones ya construidos, en
 * JSON, antes de enviarlos.
 */

function almacenFalso(inicial: Record<string, string> = {}) {
  const datos = new Map(Object.entries(inicial));
  const almacen: AlmacenCola = {
    getItem: (k) => (datos.has(k) ? datos.get(k)! : null),
    setItem: (k, v) => {
      datos.set(k, v);
    },
    removeItem: (k) => {
      datos.delete(k);
    },
  };
  return { almacen, datos };
}

const CITA: Mutacion = {
  tabla: 'CITAS',
  fila: { id: 'c1', paciente_id: 'p1', motivo: 'control' },
  pacienteId: 'p1',
  especie: 'HUMANO',
};
const BAJA: Mutacion = {
  tabla: 'MEDICAMENTOS',
  fila: { id: 'm1', paciente_id: 'p1', borrado_en: '2026-09-25T10:00:00.000Z' },
  pacienteId: 'p1',
  especie: 'HUMANO',
};

let n = 0;
const reloj = () => new Date(Date.UTC(2026, 8, 25, 10, 0, n++)).toISOString();
const nueva = (almacen: AlmacenCola) => new ColaDuradera(almacen, { ahora: reloj, generarId: () => `l${n}` });

describe('guarda en JSON, antes de enviar', () => {
  it('encolar escribe el lote en el almacén en el acto bajo pate:cola:v3', () => {
    const { almacen, datos } = almacenFalso();
    const cola = nueva(almacen);
    cola.encolar([CITA], 'A', 'FAM_1');

    const guardado = JSON.parse(datos.get(CLAVE_COLA)!);
    expect(guardado.version).toBe(3);
    expect(guardado.lotes).toHaveLength(1);
    expect(guardado.lotes[0].backend).toBe('FAM_1');
  });

  it('cada lote lleva marca de tiempo, y cada mutación entidad, acción y carga', () => {
    const { almacen, datos } = almacenFalso();
    nueva(almacen).encolar([CITA, BAJA], 'A');
    const [lote] = JSON.parse(datos.get(CLAVE_COLA)!).lotes;

    expect(Date.parse(lote.creadoEn)).not.toBeNaN();
    expect(lote.mutaciones[0]).toMatchObject({ tabla: 'CITAS', accion: 'ESCRIBIR', fila: CITA.fila });
    expect(lote.mutaciones[1]).toMatchObject({ tabla: 'MEDICAMENTOS', accion: 'DAR_DE_BAJA' });
  });

  it('lo que se envía es exactamente lo que se construyó: la acción no viaja', () => {
    const { almacen } = almacenFalso();
    const lote = nueva(almacen).encolar([CITA, BAJA], 'A');
    expect(paraEnviar(lote!)).toEqual([CITA, BAJA]);
  });

  it('un lote vacío no se encola', () => {
    const { almacen, datos } = almacenFalso();
    const cola = nueva(almacen);
    expect(cola.encolar([], 'A')).toBeNull();
    expect(cola.longitud).toBe(0);
    expect(datos.has(CLAVE_COLA)).toBe(false);
  });
});

describe('sobrevive a un F5', () => {
  it('otra instancia sobre el mismo almacén ve los mismos lotes, en el mismo orden', () => {
    const { almacen } = almacenFalso();
    const antes = nueva(almacen);
    const a = antes.encolar([CITA], 'A')!;
    const b = antes.encolar([BAJA], 'A')!;

    const despues = nueva(almacen); // la pestaña recargada
    expect(despues.lotes().map((l) => l.id)).toEqual([a.id, b.id]);
    expect(paraEnviar(despues.primero()!)).toEqual([CITA]);
  });

  it('quitar un lote lo quita también del almacén', () => {
    const { almacen, datos } = almacenFalso();
    const cola = nueva(almacen);
    const a = cola.encolar([CITA], 'A')!;
    cola.encolar([BAJA], 'A');
    cola.quitar(a.id);

    expect(nueva(almacen).lotes()).toHaveLength(1);
    cola.quitar(cola.primero()!.id);
    // Vacía, la clave desaparece: nada clínico se queda en el disco sin motivo.
    expect(datos.has(CLAVE_COLA)).toBe(false);
  });
});

describe('lo que hay en el almacén no se cree a ciegas', () => {
  it('ignora un almacén ilegible sin romper', () => {
    const { almacen } = almacenFalso({ [CLAVE_COLA]: '{no es json' });
    expect(leerCola(almacen)).toEqual([]);
  });

  it('descarta lotes mal formados y conserva los buenos', () => {
    const bueno = { id: 'ok', creadoEn: '2026-09-25T10:00:00.000Z', mutaciones: [{ tabla: 'CITAS', accion: 'ESCRIBIR', fila: { id: 'c1' } }] };
    const { almacen } = almacenFalso({
      [CLAVE_COLA]: JSON.stringify({
        version: 1,
        lotes: [
          bueno,
          { id: 'sin-mutaciones', creadoEn: bueno.creadoEn, mutaciones: [] },
          // Una extensión del navegador puede escribir aquí. `ACCESO` no se
          // escribe por `aplicar`, y la cola no es la forma de colarlo.
          { id: 'acceso', creadoEn: bueno.creadoEn, mutaciones: [{ tabla: 'ACCESO', accion: 'ESCRIBIR', fila: {} }] },
          { id: 'fila-no-objeto', creadoEn: bueno.creadoEn, mutaciones: [{ tabla: 'CITAS', accion: 'ESCRIBIR', fila: 'x' }] },
          { id: 'especie-rara', creadoEn: bueno.creadoEn, mutaciones: [{ tabla: 'CITAS', accion: 'ESCRIBIR', fila: {}, especie: 'ROBOT' }] },
          null,
        ],
      }),
    });
    expect(leerCola(almacen).map((l) => l.id)).toEqual(['ok']);
  });

  it('una versión futura no se interpreta', () => {
    const { almacen } = almacenFalso({ [CLAVE_COLA]: JSON.stringify({ version: 99, lotes: [] }) });
    expect(leerCola(almacen)).toEqual([]);
  });
});

describe('sin almacén utilizable no se pierde nada en esta pestaña', () => {
  it('si el almacén está lleno, el lote sigue en memoria y se dice que no es duradera', () => {
    const almacen: AlmacenCola = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {},
    };
    const cola = nueva(almacen);
    cola.encolar([CITA], 'A');
    expect(cola.longitud).toBe(1);
    expect(cola.duradera).toBe(false);
  });

  it('sin almacén (servidor, modo privado) funciona en memoria', () => {
    const cola = new ColaDuradera(null);
    cola.encolar([CITA], 'A');
    expect(cola.longitud).toBe(1);
    expect(cola.duradera).toBe(false);
  });
});

describe('descartar', () => {
  it('descartarTodo vacía la cola y su clave: solo lo llama un descarte explícito', () => {
    const { almacen, datos } = almacenFalso();
    const cola = nueva(almacen);
    cola.encolar([CITA], 'A');
    cola.descartarTodo();
    expect(cola.longitud).toBe(0);
    expect(datos.has(CLAVE_COLA)).toBe(false);
  });
});

describe('Bloque I + Fase 3 · cada lote sabe de qué cuenta y de qué familia (backend) es', () => {
  it('guarda la huella de la cuenta, la del backend y la sal, nunca identificadores en claro', () => {
    const { almacen, datos } = almacenFalso();
    nueva(almacen).encolar([CITA], 'huella-de-A', 'huella-de-familia-1');
    const guardado = JSON.parse(datos.get(CLAVE_COLA)!);
    expect(guardado.lotes[0].cuenta).toBe('huella-de-A');
    expect(guardado.lotes[0].backend).toBe('huella-de-familia-1');
    expect(guardado.sal).toMatch(/^[0-9a-f]{32}$/);
  });

  it('la sal se conserva entre recargas: la huella de la misma cuenta no cambia', () => {
    const { almacen } = almacenFalso();
    const antes = nueva(almacen);
    const sal = antes.sal;
    antes.encolar([CITA], 'A', 'FAM_1');
    expect(nueva(almacen).sal).toBe(sal);
  });

  it('separa los lotes por (cuenta, backend): el mismo sub en dos familias jamás cruza lotes', () => {
    const { almacen } = almacenFalso();
    const cola = nueva(almacen);
    const aFam1 = cola.encolar([CITA], 'A', 'FAM_1')!;
    const aFam2 = cola.encolar([BAJA], 'A', 'FAM_2')!;
    const bFam1 = cola.encolar([CITA], 'B', 'FAM_1')!;
    const aFam1Segundo = cola.encolar([BAJA], 'A', 'FAM_1')!;

    expect(cola.primeroDe('A', 'FAM_1')!.id).toBe(aFam1.id);
    expect(cola.primeroDe('A', 'FAM_2')!.id).toBe(aFam2.id);
    expect(cola.primeroDe('B', 'FAM_1')!.id).toBe(bFam1.id);
    expect(cola.longitudDe('A', 'FAM_1')).toBe(2);
    expect(cola.longitudDe('A', 'FAM_2')).toBe(1);
    expect(cola.longitudDe('B', 'FAM_2')).toBe(0);

    cola.quitar(aFam1.id);
    expect(cola.primeroDe('A', 'FAM_1')!.id).toBe(aFam1Segundo.id);
    expect(cola.primeroDe('C', 'FAM_1')).toBeNull();
    expect(cola.primeroDe('A', '')).toBeNull();
  });
});

describe('Bloque I + Fase 3 · migración transparente de pate:cola:v1 (formatos v1 y v2) a v3', () => {
  const V1 = JSON.stringify({
    version: 1,
    lotes: [{ id: 'viejo-v1', creadoEn: '2026-09-25T10:00:00.000Z', mutaciones: [{ tabla: 'CITAS', accion: 'ESCRIBIR', fila: { id: 'c1' } }] }],
  });
  const V2 = JSON.stringify({
    version: 2,
    sal: '0123456789abcdef0123456789abcdef',
    lotes: [{ id: 'viejo-v2', cuenta: 'A', creadoEn: '2026-09-25T10:00:00.000Z', mutaciones: [{ tabla: 'CITAS', accion: 'ESCRIBIR', fila: { id: 'c2' } }] }],
  });

  it('los lotes v1 en pate:cola:v1 se migran a pate:cola:v3, sin dueño y retenidos hasta atribución', () => {
    const { almacen, datos } = almacenFalso({ [CLAVE_COLA_LEGADA]: V1 });
    const cola = nueva(almacen);
    expect(cola.longitud).toBe(1);
    expect(cola.lotes()[0].cuenta).toBeNull();
    expect(cola.lotes()[0].backend).toBeNull();
    expect(datos.has(CLAVE_COLA_LEGADA)).toBe(false);
    expect(datos.has(CLAVE_COLA)).toBe(true);
    // Sin pareja (cuenta, backend) completa no lo envía nadie.
    expect(cola.primeroDe('A', 'FAM_1')).toBeNull();
  });

  it('atribuirSinCuenta asigna (cuenta, backend) a lotes v1 y v2 y reescribe como v3', () => {
    const { almacen, datos } = almacenFalso({ [CLAVE_COLA_LEGADA]: V2 });
    const cola = nueva(almacen);
    expect(cola.primeroDe('A', 'FAM_1')).toBeNull(); // aún tenía backend: null
    expect(cola.atribuirSinCuenta('A', 'FAM_1')).toBe(1);
    expect(cola.primeroDe('A', 'FAM_1')!.id).toBe('viejo-v2');
    expect(cola.primeroDe('A', 'FAM_2')).toBeNull();
    const guardado = JSON.parse(datos.get(CLAVE_COLA)!);
    expect(guardado.version).toBe(3);
    expect(guardado.lotes[0].cuenta).toBe('A');
    expect(guardado.lotes[0].backend).toBe('FAM_1');
  });

  it('atribuir no toca los lotes que ya tienen otra cuenta u otro backend', () => {
    const { almacen } = almacenFalso({ [CLAVE_COLA_LEGADA]: V1 });
    const cola = nueva(almacen);
    cola.encolar([CITA], 'B', 'FAM_2');
    expect(cola.atribuirSinCuenta('A', 'FAM_1')).toBe(1);
    expect(cola.longitudDe('B', 'FAM_2')).toBe(1);
    expect(cola.longitudDe('A', 'FAM_1')).toBe(1);
  });
});
