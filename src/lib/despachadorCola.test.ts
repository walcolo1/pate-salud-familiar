import { describe, it, expect, vi } from 'vitest';
import { ColaDuradera, type AlmacenCola } from './colaDuradera';
import { DespachadorCola } from './despachadorCola';
import { ErrorBackend, FALLO_TRANSPORTE, type Mutacion } from './transporteBackend';

/**
 * Bloque H · el despachador vacía la cola en orden.
 *
 * FIFO estricto, y no por prolijidad: la hoja resuelve «la última fila que
 * habla manda». Si una edición vieja saliera después de una nueva, la pisaría.
 */

function almacen(): AlmacenCola {
  const d = new Map<string, string>();
  return { getItem: (k) => d.get(k) ?? null, setItem: (k, v) => void d.set(k, v), removeItem: (k) => void d.delete(k) };
}

const m = (id: string): Mutacion => ({ tabla: 'CITAS', fila: { id }, pacienteId: 'p1', especie: 'HUMANO' });

const BACKEND_BASE = 'FAM_1';

function montar(enviar: (lote: Mutacion[]) => Promise<void>) {
  let i = 0;
  const cola = new ColaDuradera(almacen(), { generarId: () => `l${++i}` });
  const cambios: number[] = [];
  const despachador = new DespachadorCola({
    cola,
    enviar: vi.fn(enviar),
    contextoActivo: async () => ({ cuenta: 'A', backend: BACKEND_BASE }),
    alCambiar: (n) => cambios.push(n),
  });
  return { cola, despachador, cambios };
}

describe('en orden', () => {
  it('envía los lotes en el orden en que se encolaron y vacía la cola', async () => {
    const enviados: string[] = [];
    const { cola, despachador } = montar(async (lote) => void enviados.push(String(lote[0].fila.id)));
    cola.encolar([m('a')], 'A', BACKEND_BASE);
    cola.encolar([m('b')], 'A', BACKEND_BASE);
    cola.encolar([m('c')], 'A', BACKEND_BASE);

    const informe = await despachador.vaciar();
    expect(enviados).toEqual(['a', 'b', 'c']);
    expect(informe.enviados).toEqual(['l1', 'l2', 'l3']);
    expect(informe.quedan).toBe(0);
    expect(cola.longitud).toBe(0);
  });

  it('un fallo pasajero detiene el despacho y NO deja que los siguientes adelanten', async () => {
    const enviados: string[] = [];
    const { cola, despachador } = montar(async (lote) => {
      const id = String(lote[0].fila.id);
      if (id === 'b') throw new ErrorBackend(FALLO_TRANSPORTE, 'sin red');
      enviados.push(id);
    });
    cola.encolar([m('a')], 'A', BACKEND_BASE);
    cola.encolar([m('b')], 'A', BACKEND_BASE);
    cola.encolar([m('c')], 'A', BACKEND_BASE);

    const informe = await despachador.vaciar();
    expect(enviados).toEqual(['a']); // `c` no sale antes que `b`
    expect(informe.quedan).toBe(2);
    expect(informe.detenidoPor).toBe(FALLO_TRANSPORTE);
    expect(cola.lotes().map((l) => l.id)).toEqual(['l2', 'l3']);
  });

  it('sin hoja o sin credencial también espera, sin perder nada', async () => {
    for (const codigo of ['SIN_BACKEND', 'SIN_IDENTIDAD']) {
      const { cola, despachador } = montar(async () => {
        throw new ErrorBackend(codigo);
      });
      cola.encolar([m('a')], 'A', BACKEND_BASE);
      const informe = await despachador.vaciar();
      expect(informe.quedan, codigo).toBe(1);
      expect(informe.rechazados, codigo).toEqual([]);
    }
  });
});

describe('lo que la hoja rechaza', () => {
  it('se saca de la cola y se informa: reintentar un permiso denegado no lo concede', async () => {
    const { cola, despachador } = montar(async (lote) => {
      if (lote[0].fila.id === 'a') throw new ErrorBackend('PERMISO_INSUFICIENTE');
    });
    cola.encolar([m('a')], 'A', BACKEND_BASE);
    cola.encolar([m('b')], 'A', BACKEND_BASE);

    const informe = await despachador.vaciar();
    expect(informe.rechazados).toEqual([{ id: 'l1', codigo: 'PERMISO_INSUFICIENTE' }]);
    expect(informe.enviados).toEqual(['l2']);
    expect(cola.longitud).toBe(0);
  });
});

describe('concurrencia', () => {
  it('dos llamadas a la vez no envían nada dos veces', async () => {
    let soltar!: () => void;
    const enviar = vi.fn(() => new Promise<void>((r) => (soltar = r)));
    const { cola, despachador } = montar(enviar);
    cola.encolar([m('a')], 'A', BACKEND_BASE);

    const x = despachador.vaciar();
    const y = despachador.vaciar();
    // Antes de enviar se consulta el contexto activo: se espera a que el envío haya empezado.
    await vi.waitFor(() => expect(enviar).toHaveBeenCalled());
    soltar();
    await Promise.all([x, y]);
    expect(enviar).toHaveBeenCalledTimes(1);
  });

  it('lo que se encola mientras se envía sale en la misma pasada', async () => {
    const enviados: string[] = [];
    const ref: { cola?: ColaDuradera } = {};
    const monta = montar(async (lote) => {
      const id = String(lote[0].fila.id);
      enviados.push(id);
      if (id === 'a') ref.cola?.encolar([m('b')], 'A', BACKEND_BASE); // el usuario guarda otra cosa mientras
    });
    ref.cola = monta.cola;
    monta.cola.encolar([m('a')], 'A', BACKEND_BASE);

    await monta.despachador.vaciar();
    expect(enviados).toEqual(['a', 'b']);
    expect(monta.cola.longitud).toBe(0);
  });

  it('nunca lanza, y avisa del tamaño de la cola al cambiar', async () => {
    const { cola, despachador, cambios } = montar(async () => {
      throw new Error('algo raro');
    });
    cola.encolar([m('a')], 'A', BACKEND_BASE);
    await expect(despachador.vaciar()).resolves.toMatchObject({ quedan: 0 });
    expect(cambios.at(-1)).toBe(0);
  });
});

describe('Bloque I + Fase 3 · aislamiento estricto por (huellaCuenta, huellaBackend)', () => {
  function multicuenta(activa: { cuenta: string | null; backend: string | null }) {
    let i = 0;
    const cola = new ColaDuradera(almacen(), { generarId: () => `l${++i}` });
    const enviados: string[] = [];
    const despachador = new DespachadorCola({
      cola,
      enviar: async (lote) => void enviados.push(String(lote[0].fila.id)),
      contextoActivo: async () => activa,
    });
    return { cola, despachador, enviados };
  }

  it('solo envía los lotes de la cuenta activa; los de otra se quedan retenidos', async () => {
    const activa = { cuenta: 'B' as string | null, backend: 'FAM_1' as string | null };
    const { cola, despachador, enviados } = multicuenta(activa);
    cola.encolar([m('de-A')], 'A', 'FAM_1');
    cola.encolar([m('de-B')], 'B', 'FAM_1');

    const informe = await despachador.vaciar();
    expect(enviados).toEqual(['de-B']);
    expect(informe.retenidos).toBe(1);
    expect(cola.lotes().map((l) => l.cuenta)).toEqual(['A']);
  });

  it('mismo sub en dos familias: jamás despacha lotes de Familia A contra Familia B', async () => {
    const activa = { cuenta: 'A' as string | null, backend: 'FAM_B' as string | null };
    const { cola, despachador, enviados } = multicuenta(activa);
    cola.encolar([m('mutacion-familia-A')], 'A', 'FAM_A');
    cola.encolar([m('mutacion-familia-B')], 'A', 'FAM_B');

    const informe = await despachador.vaciar();
    expect(enviados).toEqual(['mutacion-familia-B']);
    expect(informe.retenidos).toBe(1);
    expect(cola.lotes().map((l) => l.backend)).toEqual(['FAM_A']);

    // Al volver a activar Familia A, sale lo pendiente de Familia A
    activa.backend = 'FAM_A';
    await despachador.vaciar();
    expect(enviados).toEqual(['mutacion-familia-B', 'mutacion-familia-A']);
    expect(cola.longitud).toBe(0);
  });

  it('si el usuario cambia de familia en mitad de la pasada, aborta con CAMBIO_CONTEXTO antes del siguiente lote', async () => {
    const activa = { cuenta: 'A' as string | null, backend: 'FAM_A' as string | null };
    let i = 0;
    const cola = new ColaDuradera(almacen(), { generarId: () => `l${++i}` });
    const enviados: string[] = [];
    const despachador = new DespachadorCola({
      cola,
      enviar: async (lote) => {
        enviados.push(String(lote[0].fila.id));
        // Durante el primer envío el usuario cambia el selector a Familia B
        activa.backend = 'FAM_B';
      },
      contextoActivo: async () => ({ ...activa }),
    });
    cola.encolar([m('a1')], 'A', 'FAM_A');
    cola.encolar([m('a2')], 'A', 'FAM_A');

    const informe = await despachador.vaciar();
    expect(enviados).toEqual(['a1']);
    expect(informe.detenidoPor).toBe('CAMBIO_CONTEXTO');
    expect(cola.lotes().map((l) => l.id)).toEqual(['l2']);
  });

  it('un lote de otra cuenta no bloquea los de la activa, aunque vaya delante', async () => {
    const activa = { cuenta: 'B' as string | null, backend: 'FAM_1' as string | null };
    const { cola, despachador, enviados } = multicuenta(activa);
    cola.encolar([m('a1')], 'A', 'FAM_1');
    cola.encolar([m('b1')], 'B', 'FAM_1');
    cola.encolar([m('b2')], 'B', 'FAM_1');
    await despachador.vaciar();
    expect(enviados).toEqual(['b1', 'b2']);
  });

  it('cuando vuelve la cuenta dueña, sale lo suyo, en su orden', async () => {
    const activa = { cuenta: 'B' as string | null, backend: 'FAM_1' as string | null };
    const { cola, despachador, enviados } = multicuenta(activa);
    cola.encolar([m('a1')], 'A', 'FAM_1');
    cola.encolar([m('a2')], 'A', 'FAM_1');
    await despachador.vaciar();
    expect(enviados).toEqual([]);

    activa.cuenta = 'A';
    await despachador.vaciar();
    expect(enviados).toEqual(['a1', 'a2']);
    expect(cola.longitud).toBe(0);
  });

  it('sin credencial o sin backend activo no envía nada', async () => {
    const activa = { cuenta: null as string | null, backend: 'FAM_1' as string | null };
    const { cola, despachador, enviados } = multicuenta(activa);
    cola.encolar([m('a1')], 'A', 'FAM_1');
    const informeSinCuenta = await despachador.vaciar();
    expect(enviados).toEqual([]);
    expect(informeSinCuenta.detenidoPor).toBe('SIN_IDENTIDAD');

    activa.cuenta = 'A';
    activa.backend = null;
    const informeSinBackend = await despachador.vaciar();
    expect(enviados).toEqual([]);
    expect(informeSinBackend.detenidoPor).toBe('SIN_BACKEND');
  });

  it('los lotes sin dueño o sin backend atribuido no los envía nadie', async () => {
    const activa = { cuenta: 'A' as string | null, backend: 'FAM_1' as string | null };
    const { cola, despachador, enviados } = multicuenta(activa);
    cola.encolar([m('huerfano-cuenta')], null, null);
    cola.encolar([m('huerfano-backend')], 'A', null);
    const informe = await despachador.vaciar();
    expect(enviados).toEqual([]);
    expect(informe.retenidos).toBe(2);
  });

  it('quedanPropios cuenta solo lo de la pareja (cuenta, backend) activa', async () => {
    const activa = { cuenta: 'A' as string | null, backend: 'FAM_1' as string | null };
    let i = 0;
    const cola = new ColaDuradera(almacen(), { generarId: () => `l${++i}` });
    const despachador = new DespachadorCola({
      cola,
      enviar: async () => {
        throw new ErrorBackend(FALLO_TRANSPORTE);
      },
      contextoActivo: async () => activa,
    });
    cola.encolar([m('a-fam1')], 'A', 'FAM_1');
    cola.encolar([m('a-fam2')], 'A', 'FAM_2');
    cola.encolar([m('b-fam1')], 'B', 'FAM_1');
    const informe = await despachador.vaciar();
    expect(informe.quedanPropios).toBe(1);
    expect(informe.retenidos).toBe(2);
  });
});
