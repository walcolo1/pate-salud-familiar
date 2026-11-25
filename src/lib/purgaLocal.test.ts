import {
  CLAVE_GRUPOS_POR_CUENTA,
  CLAVE_HOJAS_POR_CUENTA,
  agregarOActivarGrupo,
} from './hojaPorCuenta';
import { describe, it, expect, vi } from 'vitest';
import {
  purgarPersistenciaLocal,
  purgarCacheClinicaEnBloqueo,
  debeEliminarse,
  CLAVES_PRESERVADAS,
} from './purgaLocal';
import { CLAVE_COLA, CLAVE_COLA_LEGADA } from './colaDuradera';
import { CLAVE_TICKET } from './ticketSesion';
import {
  CLAVE_PREFERENCIAS,
  CLAVE_DEVICE_ID,
  CLAVE_MIGRACION,
  type AlmacenLike,
} from './preferencias';
import { CLAVE_SESION_FAMILIAR } from './invitacionEntrante';

const BACKEND = 'https://script.google.com/macros/s/AKfycbFALSO0123456789abcdefgh/exec';

const CLAVE_DEMO_HEREDADA = 'pate_salud_familiar_app_state_demo';

function almacenFalso(inicial: Record<string, string> = {}) {
  const datos = new Map<string, string>(Object.entries(inicial));
  const store: AlmacenLike = {
    get length() {
      return datos.size;
    },
    key: (i: number) => Array.from(datos.keys())[i] ?? null,
    getItem: (k: string) => (datos.has(k) ? datos.get(k)! : null),
    setItem: (k: string, v: string) => {
      datos.set(k, v);
    },
    removeItem: (k: string) => {
      datos.delete(k);
    },
  };
  return { store, datos };
}

/** Escenario realista: expediente real, demo, heredada, sesión y preferencias. */
function escenarioCompleto() {
  return almacenFalso({
    'pate-salud-state:titular@example.invalid': '{"members":[{"documentNumber":"10203040"}]}',
    'pate-salud-state:demo': '{"members":[]}',
    [CLAVE_DEMO_HEREDADA]: '{"members":[]}',
    'pate_salud_active_user': '{"email":"titular@example.invalid"}',
    'pate_salud_appdata_boundary': 'algo',
    'pate:purga_firestore_pendiente': '1',
    // Preservadas
    [CLAVE_PREFERENCIAS]: '{"autoLockMinutes":15}',
    [CLAVE_DEVICE_ID]: 'dev-123',
    [CLAVE_MIGRACION]: '1',
    [CLAVE_SESION_FAMILIAR]: BACKEND,
    // Ajenas a Paté
    'otra-app:sesion': 'no tocar',
    'theme': 'dark',
    'PATE_MAYUSCULAS': 'no empieza por "pate" en minúsculas',
  });
}

describe('debeEliminarse', () => {
  it('preserva exactamente las seis claves permitidas (incluyendo pate:grupos:v2)', () => {
    expect(debeEliminarse(CLAVE_PREFERENCIAS)).toBe(false);
    expect(debeEliminarse(CLAVE_DEVICE_ID)).toBe(false);
    expect(debeEliminarse(CLAVE_MIGRACION)).toBe(false);
    expect(debeEliminarse(CLAVE_SESION_FAMILIAR)).toBe(false);
    expect(debeEliminarse(CLAVE_HOJAS_POR_CUENTA)).toBe(false);
    expect(debeEliminarse(CLAVE_GRUPOS_POR_CUENTA)).toBe(false);
    expect(CLAVES_PRESERVADAS.size).toBe(6);
  });

  it('elimina cualquier clave de la app no preservada', () => {
    expect(debeEliminarse('pate-salud-state:alguien@example.invalid')).toBe(true);
    expect(debeEliminarse(CLAVE_DEMO_HEREDADA)).toBe(true);
    expect(debeEliminarse('pate_salud_active_user')).toBe(true);
  });

  it('elimina claves FUTURAS desconocidas que empiecen por pate', () => {
    expect(debeEliminarse('pate:algo-que-aun-no-existe')).toBe(true);
    expect(debeEliminarse('pate_v9_cache')).toBe(true);
    expect(debeEliminarse('pateXYZ')).toBe(true);
  });

  it('no toca claves ajenas a la aplicación', () => {
    expect(debeEliminarse('otra-app:sesion')).toBe(false);
    expect(debeEliminarse('theme')).toBe(false);
    expect(debeEliminarse('PATE_MAYUSCULAS')).toBe(false);
  });
});

describe('purgarPersistenciaLocal', () => {
  it('elimina el expediente real, el demo, la heredada y la sesión', () => {
    const { store, datos } = escenarioCompleto();
    const r = purgarPersistenciaLocal(store);

    expect(datos.has('pate-salud-state:titular@example.invalid')).toBe(false);
    expect(datos.has('pate-salud-state:demo')).toBe(false);
    expect(datos.has(CLAVE_DEMO_HEREDADA)).toBe(false);
    expect(datos.has('pate_salud_active_user')).toBe(false);
    expect(datos.has('pate_salud_appdata_boundary')).toBe(false);
    expect(r.errores).toEqual([]);
    expect(r.sinAlmacenamiento).toBe(false);
  });

  it('preserva EXACTAMENTE las cuatro claves permitidas, con su valor intacto', () => {
    const { store, datos } = escenarioCompleto();
    purgarPersistenciaLocal(store);

    expect(datos.get(CLAVE_PREFERENCIAS)).toBe('{"autoLockMinutes":15}');
    expect(datos.get(CLAVE_DEVICE_ID)).toBe('dev-123');
    expect(datos.get(CLAVE_MIGRACION)).toBe('1');
    expect(datos.get(CLAVE_SESION_FAMILIAR)).toBe(BACKEND);
  });

  it('la hoja de la familia sobrevive al cierre de sesión: reentrar no pide registrarla otra vez', () => {
    // Validación en vivo tras G4: cerrar sesión borraba la URL del Web App, y
    // al volver a entrar el panel decía «0 familiares» hasta pegarla de nuevo.
    const { store, datos } = almacenFalso({ [CLAVE_SESION_FAMILIAR]: BACKEND });
    const r = purgarPersistenciaLocal(store);
    expect(datos.get(CLAVE_SESION_FAMILIAR)).toBe(BACKEND);
    expect(r.clavesEliminadas).not.toContain(CLAVE_SESION_FAMILIAR);
  });

  it('pero solo si lo que hay es una dirección /exec: la excepción no es un escondite', () => {
    // La lista blanca preserva por NOMBRE. Sin mirar el valor, cualquier cosa
    // guardada bajo esta clave —un expediente, un correo— sobreviviría a la
    // purga. Lo que no es una URL de Apps Script se borra como el resto.
    for (const basura of ['{"members":[{"documentNumber":"10203040"}]}', 'titular@example.invalid', 'https://evil.test/exec', '']) {
      const { store, datos } = almacenFalso({ [CLAVE_SESION_FAMILIAR]: basura });
      purgarPersistenciaLocal(store);
      expect(datos.has(CLAVE_SESION_FAMILIAR), basura).toBe(false);
    }
  });

  it('no elimina ni modifica claves de terceros', () => {
    const { store, datos } = escenarioCompleto();
    purgarPersistenciaLocal(store);

    expect(datos.get('otra-app:sesion')).toBe('no tocar');
    expect(datos.get('theme')).toBe('dark');
    expect(datos.get('PATE_MAYUSCULAS')).toBe('no empieza por "pate" en minúsculas');
  });

  it('elimina la clave DEMO heredada SIN llamar a getItem sobre ella', () => {
    const { store } = escenarioCompleto();
    const espia = vi.spyOn(store, 'getItem');
    purgarPersistenciaLocal(store);

    const leidas = espia.mock.calls.map((c) => c[0]);
    expect(leidas).not.toContain(CLAVE_DEMO_HEREDADA);
    espia.mockRestore();
  });

  it('no llama a getItem sobre NINGUNA de las claves eliminadas', () => {
    const { store } = escenarioCompleto();
    const espia = vi.spyOn(store, 'getItem');
    const r = purgarPersistenciaLocal(store);

    const leidas = new Set(espia.mock.calls.map((c) => c[0]));
    for (const eliminada of r.clavesEliminadas) {
      expect(leidas.has(eliminada)).toBe(false);
    }
    espia.mockRestore();
  });

  it('elimina claves desconocidas sembradas por una versión futura', () => {
    const { store, datos } = almacenFalso({
      'pate:formato-2027': 'x',
      'pate_nuevo_cache': 'y',
      [CLAVE_DEVICE_ID]: 'dev-1',
    });
    purgarPersistenciaLocal(store);

    expect(datos.has('pate:formato-2027')).toBe(false);
    expect(datos.has('pate_nuevo_cache')).toBe(false);
    expect(datos.has(CLAVE_DEVICE_ID)).toBe(true);
  });

  it('recorre todas las claves aunque se eliminen mientras se itera', () => {
    const { store, datos } = almacenFalso({
      'pate-a': '1', 'pate-b': '2', 'pate-c': '3', 'pate-d': '4', 'pate-e': '5',
    });
    const r = purgarPersistenciaLocal(store);

    expect(r.clavesEliminadas).toHaveLength(5);
    expect(datos.size).toBe(0);
  });

  it('sin almacenamiento devuelve sinAlmacenamiento y no lanza', () => {
    const r = purgarPersistenciaLocal(null);
    expect(r.sinAlmacenamiento).toBe(true);
    expect(r.clavesEliminadas).toEqual([]);
  });

  it('un removeItem que lanza acumula el error sin abortar el resto', () => {
    const { store, datos } = almacenFalso({ 'pate-a': '1', 'pate-b': '2' });
    const roto: AlmacenLike = {
      ...store,
      get length() { return store.length; },
      removeItem: (k: string) => {
        if (k === 'pate-a') throw new Error('bloqueado');
        store.removeItem(k);
      },
    };
    const r = purgarPersistenciaLocal(roto);

    expect(r.errores).toEqual(['no_eliminada:pate-a']);
    expect(r.clavesEliminadas).toEqual(['pate-b']);
    expect(datos.has('pate-b')).toBe(false);
  });

  it('no deja ningún rastro del número de documento sembrado', () => {
    const { store, datos } = escenarioCompleto();
    purgarPersistenciaLocal(store);
    const restante = JSON.stringify(Array.from(datos.entries()));
    expect(restante).not.toContain('10203040');
    expect(restante).not.toContain('titular@example.invalid');
  });
});

describe('Bloque H + Fase 3 · la cola de cambios sin enviar (pate:cola:v3 y legado v1)', () => {
  const LOTE_V3 = JSON.stringify({
    version: 3,
    sal: '0123456789abcdef0123456789abcdef',
    lotes: [
      {
        id: 'l1',
        cuenta: 'h-cuenta',
        backend: 'h-backend',
        creadoEn: '2026-09-25T10:00:00.000Z',
        mutaciones: [{ tabla: 'CITAS', accion: 'ESCRIBIR', fila: { id: 'c1' } }],
      },
    ],
  });

  it('no es una clave preservada: una purga normal borra pate:cola:v3 y pate:cola:v1', () => {
    expect(CLAVES_PRESERVADAS.has(CLAVE_COLA)).toBe(false);
    expect(CLAVES_PRESERVADAS.has(CLAVE_COLA_LEGADA)).toBe(false);
    const { store, datos } = almacenFalso({ [CLAVE_COLA]: LOTE_V3 });
    purgarPersistenciaLocal(store);
    expect(datos.has(CLAVE_COLA)).toBe(false);
  });

  it('un cierre que nadie ha confirmado conserva pate:cola:v3 intacta y borra la caché clínica', () => {
    const { store, datos } = almacenFalso({
      [CLAVE_COLA]: LOTE_V3,
      'pate:cache:v2:0123456789abcdef0123456789ab:fedcba9876543210fedcba987654': '{"members":[]}',
    });
    purgarPersistenciaLocal(store, { conservarCola: true });
    expect(datos.get(CLAVE_COLA)).toBe(LOTE_V3);
    expect(datos.has('pate:cache:v2:0123456789abcdef0123456789ab:fedcba9876543210fedcba987654')).toBe(false);
  });

  it('conservar no es un escondite: lo que no es una cola válida se borra', () => {
    const { store, datos } = almacenFalso({ [CLAVE_COLA]: '{"members":[{"documentNumber":"10203040"}]}' });
    purgarPersistenciaLocal(store, { conservarCola: true });
    expect(datos.has(CLAVE_COLA)).toBe(false);
  });
});

describe('Fase 3 · preservación validada de pate:grupos:v2 y purga en lockSession', () => {
  const LOTE_PENDIENTE = JSON.stringify({
    version: 3,
    sal: '0123456789abcdef0123456789abcdef',
    lotes: [
      {
        id: 'l-offline',
        cuenta: 'h-cuenta',
        backend: 'h-backend',
        creadoEn: '2026-09-25T10:00:00.000Z',
        mutaciones: [{ tabla: 'CITAS', accion: 'ESCRIBIR', fila: { id: 'c-off' } }],
      },
    ],
  });

  it('conserva pate:grupos:v2 sano en signOut pero lo purga si contiene correos o URLs inválidas', () => {
    const sano = almacenFalso();
    agregarOActivarGrupo(sano.store, 'sub-ficticio-1', {
      urlBackend: BACKEND,
      aliasFamilia: 'Familia Norte',
      rolUltimo: 'TITULAR',
    });
    purgarPersistenciaLocal(sano.store);
    expect(sano.datos.has(CLAVE_GRUPOS_POR_CUENTA)).toBe(true);

    const contaminado = almacenFalso({
      [CLAVE_GRUPOS_POR_CUENTA]: '{"v":2,"sal":"0123456789abcdef","cuentas":{"correo@example.invalid":[]}}',
    });
    purgarPersistenciaLocal(contaminado.store);
    expect(contaminado.datos.has(CLAVE_GRUPOS_POR_CUENTA)).toBe(false);
  });

  it('purgarCacheClinicaEnBloqueo borra pate:cache:v2:* y pate-salud-state:* sin leerlas y preserva sesión, bloqueo, grupos y cola pendiente', () => {
    const claveCacheA = 'pate:cache:v2:0123456789abcdef0123456789ab:fedcba9876543210fedcba987654';
    const claveCacheB = 'pate:cache:v2:0123456789abcdef0123456789ab:1111111111111111111111111111';
    const { store, datos } = almacenFalso({
      [claveCacheA]: '{"members":[{"documentNumber":"10203040"}]}',
      [claveCacheB]: '{"members":[{"documentNumber":"99887766"}]}',
      'pate-salud-state:legado': '{"members":[]}',
      'pate_salud_active_user': '{"email":"ficticio@example.invalid"}',
      [CLAVE_TICKET]: '{"v":2,"tickets":{}}',
      'pate:bloqueo:v1': '1700000000000',
      [CLAVE_COLA]: LOTE_PENDIENTE,
      [CLAVE_PREFERENCIAS]: '{"autoLockMinutes":15}',
    });
    agregarOActivarGrupo(store, 'sub-ficticio-1', { urlBackend: BACKEND });

    const espia = vi.spyOn(store, 'getItem');
    const r = purgarCacheClinicaEnBloqueo(store);

    expect(datos.has(claveCacheA)).toBe(false);
    expect(datos.has(claveCacheB)).toBe(false);
    expect(datos.has('pate-salud-state:legado')).toBe(false);
    expect(datos.has('pate_salud_active_user')).toBe(false);

    // No llamó getItem sobre ninguna instantánea clínica eliminada
    const leidas = new Set(espia.mock.calls.map((c) => c[0]));
    expect(leidas.has(claveCacheA)).toBe(false);
    expect(leidas.has(claveCacheB)).toBe(false);
    espia.mockRestore();

    // Preserva sesión, bloqueo, grupos y cola offline pendiente
    expect(datos.has(CLAVE_TICKET)).toBe(true);
    expect(datos.has('pate:bloqueo:v1')).toBe(true);
    expect(datos.has(CLAVE_GRUPOS_POR_CUENTA)).toBe(true);
    expect(datos.get(CLAVE_COLA)).toBe(LOTE_PENDIENTE);
    expect(r.errores).toEqual([]);
  });
});
