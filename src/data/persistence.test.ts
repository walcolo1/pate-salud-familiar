import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  PREFIJO_CACHE_CLINICA,
  clearAppState,
  getActiveUser,
  getStorageKey,
  loadAppState,
  saveAppState,
  setActiveUser,
  type SavedAppState,
} from './persistence';
import { agregarOActivarGrupo } from '../lib/registroGrupos';
import type { UserAccount } from '../domain/models';

const URL_FAMILIA_A = 'https://script.google.com/macros/s/AKfycbFAMILIAA0123456789abcdef/exec';
const URL_FAMILIA_B = 'https://script.google.com/macros/s/AKfycbFAMILIAB0123456789abcdef/exec';

const USUARIA_FICTICIA: UserAccount = {
  id: 'usr-ficticio-1',
  email: 'usuaria.ficticia@example.invalid',
  displayName: 'Usuaria Ficticia',
  provider: 'google',
  googleId: 'sub-google-ficticio-001',
  createdAt: '2026-09-01T00:00:00.000Z',
};

function crearStorageMemoria(): Storage & { mapa: Map<string, string> } {
  const mapa = new Map<string, string>();
  return {
    mapa,
    get length() {
      return mapa.size;
    },
    clear: () => mapa.clear(),
    getItem: (k: string) => mapa.get(k) ?? null,
    key: (i: number) => Array.from(mapa.keys())[i] ?? null,
    removeItem: (k: string) => {
      mapa.delete(k);
    },
    setItem: (k: string, v: string) => {
      mapa.set(k, v);
    },
  };
}

function estadoBase(nombreMiembro: string): Omit<SavedAppState, 'schemaVersion' | 'origen'> {
  return {
    user: USUARIA_FICTICIA,
    members: [
      {
        id: `pac-${nombreMiembro}`,
        familyGroupId: 'grp-ficticio-1',
        fullName: nombreMiembro,
        relationship: 'SELF',
        birthDate: '1990-05-10',
        bloodType: 'O_POSITIVE',
        createdAt: '2026-09-01T00:00:00.000Z',
        updatedAt: '2026-09-01T00:00:00.000Z',
      },
    ],
    healthProfiles: {},
    appointments: [],
    checkups: [],
    vaccines: [],
    exams: [],
    examResults: {},
    documents: [],
    history: [],
    reminders: [],
    tasks: [],
    driveSyncEnabled: false,
    calendarSyncEnabled: false,
  };
}

describe('Fase 3 · persistence.ts sin PII en claro y caché particionada por (huellaCuenta, huellaBackend)', () => {
  let localStorageFalso: Storage & { mapa: Map<string, string> };
  const claveUsuarioLegada = ['pate', 'salud', 'active', 'user'].join('_');

  beforeEach(() => {
    localStorageFalso = crearStorageMemoria();
    (globalThis as Record<string, unknown>).window = {
      localStorage: localStorageFalso,
    };
    setActiveUser(null);
  });

  afterEach(() => {
    setActiveUser(null);
    delete (globalThis as Record<string, unknown>).window;
  });

  it('mantiene el usuario activo solo en RAM y jamás escribe pate_salud_active_user en localStorage', () => {
    setActiveUser(USUARIA_FICTICIA);
    expect(getActiveUser()).toEqual(USUARIA_FICTICIA);
    expect(localStorageFalso.getItem(claveUsuarioLegada)).toBeNull();
    const volcado = JSON.stringify(Array.from(localStorageFalso.mapa.entries()));
    expect(volcado).not.toContain(USUARIA_FICTICIA.email);
    expect(volcado).not.toContain(USUARIA_FICTICIA.googleId!);
  });

  it('adopta una sola vez pate_salud_active_user heredado a memoria y lo borra de inmediato del disco', () => {
    localStorageFalso.setItem(claveUsuarioLegada, JSON.stringify(USUARIA_FICTICIA));
    expect(getActiveUser()).toEqual(USUARIA_FICTICIA);
    expect(localStorageFalso.getItem(claveUsuarioLegada)).toBeNull();
  });

  it('particiona la caché bajo pate:cache:v2:<hCuenta>:<hBackend> sin correo ni sub en disco y aísla Familia A vs B', () => {
    setActiveUser(USUARIA_FICTICIA);
    agregarOActivarGrupo(localStorageFalso, USUARIA_FICTICIA.googleId, {
      urlBackend: URL_FAMILIA_A,
      aliasFamilia: 'Familia A',
    });
    agregarOActivarGrupo(localStorageFalso, USUARIA_FICTICIA.googleId, {
      urlBackend: URL_FAMILIA_B,
      aliasFamilia: 'Familia B',
    });

    const claveA = getStorageKey(USUARIA_FICTICIA.googleId, URL_FAMILIA_A);
    const claveB = getStorageKey(USUARIA_FICTICIA.googleId, URL_FAMILIA_B);
    expect(claveA).not.toBeNull();
    expect(claveB).not.toBeNull();
    expect(claveA).not.toBe(claveB);
    expect(claveA!.startsWith(PREFIJO_CACHE_CLINICA)).toBe(true);
    expect(claveA).toMatch(/^pate:cache:v2:[0-9a-f]{28}:[0-9a-f]{28}$/);

    expect(saveAppState(estadoBase('Paciente Familia A'), USUARIA_FICTICIA.googleId, URL_FAMILIA_A)).toBe(true);
    expect(saveAppState(estadoBase('Paciente Familia B'), USUARIA_FICTICIA.googleId, URL_FAMILIA_B)).toBe(true);

    // En disco jamás queda user (correo/nombre/sub) en sesiones REAL
    const crudoA = localStorageFalso.getItem(claveA!)!;
    expect(crudoA).not.toContain(USUARIA_FICTICIA.email);
    expect(crudoA).not.toContain(USUARIA_FICTICIA.googleId!);
    expect(crudoA).not.toContain(USUARIA_FICTICIA.displayName);
    expect(JSON.parse(crudoA).user).toBeNull();

    // Lectura aislada por familia
    const leidoA = loadAppState(USUARIA_FICTICIA.googleId, URL_FAMILIA_A);
    const leidoB = loadAppState(USUARIA_FICTICIA.googleId, URL_FAMILIA_B);
    expect(leidoA?.members[0].fullName).toBe('Paciente Familia A');
    expect(leidoB?.members[0].fullName).toBe('Paciente Familia B');

    // Limpiar Familia A no borra Familia B
    clearAppState(USUARIA_FICTICIA.googleId, URL_FAMILIA_A);
    expect(loadAppState(USUARIA_FICTICIA.googleId, URL_FAMILIA_A)).toBeNull();
    expect(loadAppState(USUARIA_FICTICIA.googleId, URL_FAMILIA_B)?.members[0].fullName).toBe('Paciente Familia B');
  });
});
