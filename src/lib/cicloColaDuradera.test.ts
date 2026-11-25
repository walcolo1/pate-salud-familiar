import { describe, it, expect, vi } from 'vitest';
import { ColaDuradera, CLAVE_COLA, type AlmacenCola } from './colaDuradera';
import { DespachadorCola, conectarDisparadores, construirLote, enviarConRepositorio } from './despachadorCola';
import { RepositorioBackend, type SesionBackend } from './repositorioBackend';
import { SesionGoogle, sujetoDe, tokenFalsoParaPruebas } from './sesionGoogle';
import { huellaBackend, huellaCuenta } from './huellaCuenta';
import type { RepositoryContext } from './dataRepository';

/**
 * Bloque H · el ciclo de vida completo de un cambio sin conexión.
 *
 *   mutación sin red → cola en el almacén → F5 → la credencial de GIS llega
 *   tarde → despacho automático → cola vacía
 *
 * Con las piezas de verdad: `RepositorioBackend` construye el lote,
 * `SesionGoogle` guarda la credencial y avisa al llegar, y la cola escribe en
 * un almacén que sobrevive a la «recarga». Lo único falso es la red y el reloj.
 *
 * Es la prueba que habría pillado los cinco puntos ciegos que encontró la
 * validación en vivo del Bloque G: todos estaban en las costuras entre piezas
 * que se probaban por separado.
 */

const URL_BUENA = 'https://script.google.com/macros/s/AKfycbFALSO0123456789abcdefgh/exec';
const CTX: RepositoryContext = { uid: 'u1', email: 'titular@ejemplo.test', familyId: null };
const HORA = 60 * 60 * 1000;

/** El disco del navegador: lo único que sobrevive a un F5. */
function disco() {
  const datos = new Map<string, string>();
  const almacen: AlmacenCola = {
    getItem: (k) => datos.get(k) ?? null,
    setItem: (k, v) => void datos.set(k, v),
    removeItem: (k) => void datos.delete(k),
  };
  return { almacen, datos };
}

/** La red: se corta y se restablece. Guarda qué lotes llegaron y a qué URL. */
function red() {
  const estado = { enLinea: false };
  const recibidos: { url: string; accion: string; mutaciones: { tabla: string; fila: Record<string, unknown> }[] }[] = [];
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    if (!estado.enLinea) throw new TypeError('Failed to fetch');
    const cuerpo = JSON.parse(String(init.body));
    recibidos.push({ url, accion: cuerpo.accion, mutaciones: cuerpo.payload?.mutaciones ?? [] });
    return { ok: true, status: 200, json: async () => ({ ok: true, data: { aplicadas: 1, revision: recibidos.length } }) };
  }) as unknown as typeof globalThis.fetch;
  return { estado, recibidos, fetch };
}

/** Una pestaña: su sesión en memoria, su repositorio, su cola y su despachador. */
function pestana(
  almacen: AlmacenCola,
  fetch: typeof globalThis.fetch,
  ahora: () => number,
  obtenerUrl: () => string | null = () => URL_BUENA,
) {
  const sesion = new SesionGoogle({
    renovar: async () => null,
    ahora,
    pedirEntrarDeNuevo: () => {},
    registrarFallo: () => {},
  });
  const sesionBackend: SesionBackend = {
    url: obtenerUrl,
    idToken: () => sesion.idToken(),
    renovar: () => sesion.renovarAhora(),
    fetch,
  };
  const repo = new RepositorioBackend(sesionBackend);
  const cola = new ColaDuradera(almacen);
  // Como en AppContext: el contexto activo une la huella de la cuenta con la
  // huella del backend de la familia activa.
  const despachador = new DespachadorCola({
    cola,
    enviar: enviarConRepositorio(repo),
    contextoActivo: async () => {
      const sub = sujetoDe(await sesion.idToken());
      const url = obtenerUrl();
      return {
        cuenta: sub ? await huellaCuenta(cola.sal, sub) : null,
        backend: url ? await huellaBackend(cola.sal, url) : null,
      };
    },
  });
  /** Encola con la huella de quien hace el cambio y de la familia activa. */
  const encolarDe = async (
    sub: string,
    lote: Parameters<ColaDuradera['encolar']>[0],
    urlExplicita?: string,
  ) => {
    const destino = urlExplicita ?? obtenerUrl() ?? URL_BUENA;
    return cola.encolar(
      lote,
      await huellaCuenta(cola.sal, sub),
      await huellaBackend(cola.sal, destino),
    );
  };
  const oyentes = new Map<string, () => void>();
  const ventana = {
    addEventListener: (t: string, f: () => void) => void oyentes.set(t, f),
    removeEventListener: (t: string) => void oyentes.delete(t),
  };
  const desconectar = conectarDisparadores({ sesion, ventana, vaciar: () => despachador.vaciar() });
  return { sesion, repo, cola, despachador, ventana: oyentes, desconectar, encolarDe };
}

/** Deja correr las promesas pendientes. */
const drenar = async () => {
  // La huella usa WebCrypto, que es asíncrono de verdad: hacen falta varias
  // vueltas del bucle de eventos, no solo de microtareas.
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 5));
};

describe('el ciclo de vida completo', () => {
  it('sin red → cola en disco → F5 → credencial tardía → despacho → cola vacía', async () => {
    const { almacen, datos } = disco();
    const net = red();
    const reloj = () => 1_000_000;

    // ── 1 · Con sesión y sin red, el titular apunta una vacuna.
    const antes = pestana(almacen, net.fetch, reloj);
    antes.sesion.recibir(tokenFalsoParaPruebas(reloj() + HORA));

    const lote = await construirLote(antes.repo, (repo) =>
      repo.saveVaccine(CTX, {
        id: 'v1',
        memberId: 'p1',
        vaccineName: 'Tétanos',
        dateApplied: '2026-09-25',
        doseNumber: 1,
        status: 'COMPLETED',
      } as Parameters<RepositorioBackend['saveVaccine']>[1]),
    );
    expect(lote.length).toBeGreaterThan(0);
    await antes.encolarDe('pruebas', lote);
    const primerIntento = await antes.despachador.vaciar();

    // ── 2 · No salió, y está en el disco.
    expect(primerIntento.quedan).toBe(1);
    expect(net.recibidos).toEqual([]);
    expect(datos.has(CLAVE_COLA)).toBe(true);

    // ── 3 · F5. Se pierde todo lo que vivía en memoria, credencial incluida.
    antes.desconectar();
    const despues = pestana(almacen, net.fetch, reloj);
    expect(despues.cola.longitud).toBe(1);
    expect(despues.sesion.vigente).toBe(false);

    // ── 4 · Vuelve la red, pero la credencial de GIS aún no ha llegado.
    net.estado.enLinea = true;
    despues.ventana.get('online')?.();
    await drenar();
    expect(net.recibidos).toEqual([]); // sin credencial no sale nada…
    expect(despues.cola.longitud).toBe(1); // …y nada se pierde

    // ── 5 · Llega la credencial, segundos después de montar.
    despues.sesion.recibir(tokenFalsoParaPruebas(reloj() + HORA));
    await drenar();

    // ── 6 · Salió sola, exactamente lo que se construyó, y la cola quedó vacía.
    expect(net.recibidos).toHaveLength(1);
    expect(net.recibidos[0].accion).toBe('aplicar');
    expect(net.recibidos[0].mutaciones).toEqual(lote);
    expect(despues.cola.longitud).toBe(0);
    expect(datos.has(CLAVE_COLA)).toBe(false);
  });

  it('varios cambios sin red salen en el orden en que se hicieron', async () => {
    const { almacen } = disco();
    const net = red();
    const reloj = () => 1_000_000;
    const p = pestana(almacen, net.fetch, reloj);

    for (const nombre of ['primero', 'segundo', 'tercero']) {
      const lote = await construirLote(p.repo, (repo) =>
        repo.saveVaccine(CTX, {
          id: nombre,
          memberId: 'p1',
          vaccineName: nombre,
          dateApplied: '2026-09-25',
          doseNumber: 1,
          status: 'COMPLETED',
        } as Parameters<RepositorioBackend['saveVaccine']>[1]),
      );
      await p.encolarDe('pruebas', lote);
    }

    net.estado.enLinea = true;
    p.sesion.recibir(tokenFalsoParaPruebas(reloj() + HORA));
    await drenar();

    expect(net.recibidos.map((r) => r.mutaciones[0].fila.id)).toEqual(['primero', 'segundo', 'tercero']);
  });

  it('las renovaciones de cada hora con la cola vacía no llaman a nadie', async () => {
    const { almacen } = disco();
    const net = red();
    net.estado.enLinea = true;
    const p = pestana(almacen, net.fetch, () => 1_000_000);
    p.sesion.recibir(tokenFalsoParaPruebas(1_000_000 + HORA));
    p.sesion.recibir(tokenFalsoParaPruebas(1_000_000 + 2 * HORA));
    await drenar();
    expect(net.fetch).not.toHaveBeenCalled();
  });
});

describe('Bloque I · dos cuentas en el mismo navegador', () => {
  const SUB_A = '108765432109876543210';
  const SUB_B = '109999999999999999999';

  it('lo que hizo A no sale con la credencial de B; sale cuando A vuelve', async () => {
    const { almacen } = disco();
    const net = red();
    const reloj = () => 1_000_000;

    // ── A apunta una vacuna sin red, y la pestaña se cierra sola (bloqueo de
    //    8 horas): la cola se conserva, la sesión no.
    const deA = pestana(almacen, net.fetch, reloj);
    deA.sesion.recibir(tokenFalsoParaPruebas(reloj() + HORA, SUB_A));
    const lote = await construirLote(deA.repo, (repo) =>
      repo.saveVaccine(CTX, {
        id: 'de-A',
        memberId: 'p1',
        vaccineName: 'Tétanos',
        dateApplied: '2026-09-25',
        doseNumber: 1,
        status: 'COMPLETED',
      } as Parameters<RepositorioBackend['saveVaccine']>[1]),
    );
    await deA.encolarDe(SUB_A, lote);
    deA.desconectar();

    // ── Entra B en el mismo navegador, con red.
    net.estado.enLinea = true;
    const deB = pestana(almacen, net.fetch, reloj);
    expect(deB.cola.longitud).toBe(1);
    deB.sesion.recibir(tokenFalsoParaPruebas(reloj() + HORA, SUB_B));
    await drenar();

    // Nada salió con la credencial de B, y el lote de A sigue ahí.
    expect(net.recibidos).toEqual([]);
    expect(deB.cola.longitud).toBe(1);
    const informe = await deB.despachador.vaciar();
    expect(informe.retenidos).toBe(1);
    expect(informe.quedanPropios).toBe(0);
    deB.desconectar();

    // ── Vuelve A.
    const deNuevoA = pestana(almacen, net.fetch, reloj);
    deNuevoA.sesion.recibir(tokenFalsoParaPruebas(reloj() + HORA, SUB_A));
    await drenar();
    expect(net.recibidos).toHaveLength(1);
    expect(net.recibidos[0].mutaciones).toEqual(lote);
    expect(deNuevoA.cola.longitud).toBe(0);
  });

  it('los cambios propios de B sí salen, aunque haya retenidos de A delante', async () => {
    const { almacen } = disco();
    const net = red();
    net.estado.enLinea = true;
    const reloj = () => 1_000_000;
    const p = pestana(almacen, net.fetch, reloj);

    const nuevo = (id: string) =>
      construirLote(p.repo, (repo) =>
        repo.saveVaccine(CTX, {
          id,
          memberId: 'p1',
          vaccineName: id,
          dateApplied: '2026-09-25',
          doseNumber: 1,
          status: 'COMPLETED',
        } as Parameters<RepositorioBackend['saveVaccine']>[1]),
      );
    await p.encolarDe(SUB_A, await nuevo('de-A'));
    await p.encolarDe(SUB_B, await nuevo('de-B'));

    p.sesion.recibir(tokenFalsoParaPruebas(reloj() + HORA, SUB_B));
    await drenar();
    expect(net.recibidos.map((r) => r.mutaciones[0].fila.id)).toEqual(['de-B']);
    expect(p.cola.lotes().map((l) => l.id)).toHaveLength(1);
  });

  it('Fase 3 · mismo sub con 2 familias: lo encolado sin red en Familia A jamás se envía a Familia B', async () => {
    const URL_FAM_A = 'https://script.google.com/macros/s/AKfycbFAMILIAA0123456789abcd/exec';
    const URL_FAM_B = 'https://script.google.com/macros/s/AKfycbFAMILIAB0123456789abcd/exec';
    const { almacen } = disco();
    const net = red();
    const reloj = () => 1_000_000;
    let urlActiva = URL_FAM_A;

    const p = pestana(almacen, net.fetch, reloj, () => urlActiva);
    p.sesion.recibir(tokenFalsoParaPruebas(reloj() + HORA, SUB_A));

    const loteFamA = await construirLote(p.repo, (repo) =>
      repo.saveVaccine(CTX, {
        id: 'vac-fam-A',
        memberId: 'p1',
        vaccineName: 'Influenza',
        dateApplied: '2026-09-25',
        doseNumber: 1,
        status: 'COMPLETED',
      } as Parameters<RepositorioBackend['saveVaccine']>[1]),
    );
    await p.encolarDe(SUB_A, loteFamA, URL_FAM_A);

    // El mismo usuario cambia a Familia B cuando vuelve la conexión
    urlActiva = URL_FAM_B;
    net.estado.enLinea = true;
    const informeEnB = await p.despachador.vaciar();
    expect(net.recibidos).toEqual([]);
    expect(informeEnB.retenidos).toBe(1);
    expect(informeEnB.quedanPropios).toBe(0);

    // Cuando vuelve a Familia A, el lote sale exclusivamente hacia URL_FAM_A
    urlActiva = URL_FAM_A;
    await p.despachador.vaciar();
    expect(net.recibidos).toHaveLength(1);
    expect(net.recibidos[0].url).toBe(URL_FAM_A);
    expect(net.recibidos[0].mutaciones).toEqual(loteFamA);
    expect(p.cola.longitud).toBe(0);
    p.desconectar();
  });
});
