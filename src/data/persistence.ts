import type { ModulosMascota } from '@/lib/codecMascota';
import { 
  UserAccount, 
  FamilyMember, 
  HealthProfile, 
  MedicalAppointment, 
  PeriodicCheckup, 
  VaccineRecord, 
  MedicalExam, 
  ExamResult, 
  ClinicalDocument, 
  MedicalHistoryEvent, 
  Reminder, 
  FollowUpTask,
  AppointmentEmailSource,
  ImportedEmailAppointmentCandidate,
  MedicalOrder,
  MedicationPrescription,
  MedicationDoseReminder
} from '../domain/models';
import {
  CLAVE_ESTADO_DEMO,
  type OrigenDatos,
  origenDe,
  nombreExportacion,
  sobreExportacion,
} from '../lib/origenDatos';
import { esUrlBackendValida, urlBackendPorDefecto } from '../lib/invitacionEntrante';
import { leerExpediente, type ResultadoLectura } from '../lib/lecturaExpediente';
import { claveParticionSincrona, resolverHoja, salDeGrupos } from '../lib/registroGrupos';
import type {
  MedicalHistoryEntry,
  Pet,
  VaccineEntry,
  WeightEntry,
} from '../domain/mascotas';

export interface SavedAppState {
  schemaVersion: number;
  /**
   * A6-F3 · Origen de los datos. Impide que un respaldo ficticio entre en un
   * expediente real y al revés. Ante la duda se trata como REAL.
   */
  origen: OrigenDatos;
  user: UserAccount | null;
  members: FamilyMember[];
  healthProfiles: Record<string, HealthProfile>;
  appointments: MedicalAppointment[];
  checkups: PeriodicCheckup[];
  vaccines: VaccineRecord[];
  exams: MedicalExam[];
  examResults: Record<string, ExamResult[]>;
  documents: ClinicalDocument[];
  history: MedicalHistoryEvent[];
  reminders: Reminder[];
  tasks: FollowUpTask[];
  driveSyncEnabled: boolean;
  calendarSyncEnabled: boolean;
  simulatedRole?: 'FAMILY_ADMIN' | 'MEMBER_SELF' | 'VIEWER' | null;
  simulatedEmail?: string | null;
  lastSyncAt?: string | null;
  lastPullAt?: string | null;
  lastPushAt?: string | null;
  syncStatus?: 'disconnected' | 'connected' | 'syncing' | 'synced' | 'error' | null;
  syncError?: string | null;
  deviceId?: string | null;
  syncStrategy?: string | null;
  lastKnownRevision?: number | null;
  emailSources?: AppointmentEmailSource[];
  appointmentCandidates?: ImportedEmailAppointmentCandidate[];
  gmailAutoScanEnabled?: boolean;
  gmailScanTime?: string;
  lastGmailScanAt?: string | null;
  nextGmailScanAt?: string | null;
  gmailScanRangeDays?: number;
  gmailOnlyFutureAppointments?: boolean;
  medicalOrders?: MedicalOrder[];
  medicationPrescriptions?: MedicationPrescription[];
  medicationDoseReminders?: MedicationDoseReminder[];
  pets?: Pet[];
  petWeights?: WeightEntry[];
  petVaccines?: VaccineEntry[];
  petHistory?: MedicalHistoryEntry[];
  petModules?: ModulosMascota;
}

/**
 * Fase 3 · Identidad activa exclusivamente en memoria (RAM).
 *
 * Se eliminó la escritura de `pate_salud_active_user` en `localStorage` para no
 * dejar jamás correo, nombre ni `sub` en claro en el almacenamiento del
 * navegador. Si existe una entrada heredada en el disco (actualización desde
 * versión previa), se adopta una sola vez a memoria y se borra de inmediato.
 */
const CLAVE_USUARIO_ACTIVO_LEGADA = ['pate', 'salud', 'active', 'user'].join('_');
const CLAVE_MODO_DEMO_SESION = 'pate:modo-demo';
export const PREFIJO_CACHE_CLINICA = 'pate:cache:v2:';
const CURRENT_SCHEMA_VERSION = 1;

let usuarioActivoEnMemoria: UserAccount | 'demo' | null = null;

function leerBanderaDemo(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.sessionStorage?.getItem(CLAVE_MODO_DEMO_SESION) === '1';
  } catch {
    return false;
  }
}

function escribirBanderaDemo(activo: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (activo) {
      window.sessionStorage?.setItem(CLAVE_MODO_DEMO_SESION, '1');
    } else {
      window.sessionStorage?.removeItem(CLAVE_MODO_DEMO_SESION);
    }
  } catch {
    /* sessionStorage no disponible */
  }
}

function limpiarClavesPiiLegadas(almacen: Storage): void {
  try {
    almacen.removeItem(CLAVE_USUARIO_ACTIVO_LEGADA);
    const porBorrar: string[] = [];
    for (let i = 0; i < almacen.length; i++) {
      const k = almacen.key(i);
      if (!k) continue;
      if (k.startsWith('pate-salud-state:') && k !== CLAVE_ESTADO_DEMO) {
        porBorrar.push(k);
      }
    }
    for (const k of porBorrar) {
      almacen.removeItem(k);
    }
  } catch {
    /* sin efecto */
  }
}

export function getActiveUser(): UserAccount | 'demo' | null {
  if (usuarioActivoEnMemoria !== null) return usuarioActivoEnMemoria;
  if (typeof window === 'undefined') return null;

  try {
    const legado = window.localStorage.getItem(CLAVE_USUARIO_ACTIVO_LEGADA);
    if (legado) {
      // Se borra de inmediato del disco para que no vuelva a quedar PII en claro
      window.localStorage.removeItem(CLAVE_USUARIO_ACTIVO_LEGADA);
      if (legado === 'demo') {
        usuarioActivoEnMemoria = 'demo';
        escribirBanderaDemo(true);
        return 'demo';
      }
      const parsed = JSON.parse(legado) as UserAccount | null;
      if (parsed && typeof parsed === 'object' && typeof parsed.email === 'string') {
        usuarioActivoEnMemoria = parsed;
        escribirBanderaDemo(false);
        return parsed;
      }
    }
  } catch {
    /* ignorar */
  }
  if (leerBanderaDemo()) {
    usuarioActivoEnMemoria = 'demo';
    return 'demo';
  }
  return null;
}

export function setActiveUser(user: UserAccount | 'demo' | null): void {
  usuarioActivoEnMemoria = user;
  escribirBanderaDemo(user === 'demo');
  if (typeof window !== 'undefined') {
    limpiarClavesPiiLegadas(window.localStorage);
  }
}

function resolverBackendParaParticion(almacen: Storage, sub: string): string | null {
  return resolverHoja(almacen, sub, urlBackendPorDefecto()).url;
}

/**
 * Calcula la clave particionada `pate:cache:v2:<huellaCuenta>:<huellaBackend>`
 * para sesiones reales (cero correos/UID en la clave) o `pate-salud-state:demo`
 * para el modo demostración. Devuelve `null` si falta cuenta o grupo activo.
 */
export function getStorageKey(
  userSubOrDemo?: string | null,
  urlBackendExplicita?: string | null,
): string | null {
  if (userSubOrDemo === 'demo') return CLAVE_ESTADO_DEMO;
  if (typeof window === 'undefined') return null;

  let almacen: Storage;
  try {
    almacen = window.localStorage;
  } catch {
    return null;
  }

  let sub = userSubOrDemo && userSubOrDemo !== 'demo' ? userSubOrDemo.trim() : '';
  if (!sub) {
    const activeUser = getActiveUser();
    if (!activeUser) return null;
    if (activeUser === 'demo') return CLAVE_ESTADO_DEMO;
    sub = (activeUser.googleId || '').trim();
  }
  if (!sub) return null;

  const url =
    urlBackendExplicita && esUrlBackendValida(urlBackendExplicita)
      ? urlBackendExplicita.trim()
      : resolverBackendParaParticion(almacen, sub);
  if (!url) return null;

  const sal = salDeGrupos(almacen);
  const particion = claveParticionSincrona(sal, sub, url);
  return particion ? `${PREFIJO_CACHE_CLINICA}${particion}` : null;
}

export function saveAppState(
  state: Omit<SavedAppState, 'schemaVersion' | 'origen'>,
  userSubOrDemo?: string | null,
  urlBackendExplicita?: string | null,
): boolean {
  if (typeof window === 'undefined') return false;

  try {
    const origen = origenDe(state.user);
    const subEfectivo =
      origen === 'DEMO' || userSubOrDemo === 'demo'
        ? 'demo'
        : state.user?.googleId || userSubOrDemo || null;
    const key = getStorageKey(subEfectivo, urlBackendExplicita);
    if (!key) return false;

    const fullState: SavedAppState = {
      ...state,
      // En sesiones reales jamás se escribe el objeto `user` (correo/nombre/sub) en localStorage
      user: origen === 'DEMO' ? state.user : null,
      simulatedEmail: origen === 'DEMO' ? state.simulatedEmail : null,
      origen,
      schemaVersion: CURRENT_SCHEMA_VERSION,
    };

    limpiarClavesPiiLegadas(window.localStorage);
    window.localStorage.setItem(key, JSON.stringify(fullState));
    return true;
  } catch (error) {
    console.error('Error al escribir en LocalStorage:', error);
    return false;
  }
}

export function loadAppStateDetallado(
  userSubOrDemo?: string | null,
  urlBackendExplicita?: string | null,
): ResultadoLectura {
  const key = getStorageKey(userSubOrDemo, urlBackendExplicita);
  if (!key) return { estado: 'VACIO' };

  const resultado = leerExpediente(key);
  if (resultado.estado === 'OK') {
    const datos = resultado.datos as unknown as SavedAppState;
    if (datos.schemaVersion !== CURRENT_SCHEMA_VERSION) {
      console.warn(
        `Discrepancia de version del esquema (leido ${datos.schemaVersion}, esperado ${CURRENT_SCHEMA_VERSION}). Se intentara cargar de todas formas.`,
      );
    }
  }
  return resultado;
}

export function loadAppState(
  userSubOrDemo?: string | null,
  urlBackendExplicita?: string | null,
): SavedAppState | null {
  const resultado = loadAppStateDetallado(userSubOrDemo, urlBackendExplicita);
  return resultado.estado === 'OK' ? (resultado.datos as unknown as SavedAppState) : null;
}

export function clearAppState(
  userSubOrDemo?: string | null,
  urlBackendExplicita?: string | null,
): boolean {
  if (typeof window === 'undefined') return false;

  const key = getStorageKey(userSubOrDemo, urlBackendExplicita);
  try {
    limpiarClavesPiiLegadas(window.localStorage);
    if (key) window.localStorage.removeItem(key);
    return true;
  } catch (error) {
    console.error('Error al limpiar LocalStorage:', error);
    return false;
  }
}

export function exportDataAsJSON(state: Omit<SavedAppState, 'schemaVersion' | 'origen'>): void {
  if (typeof window === 'undefined') return;

  try {
    const origen = origenDe(state.user);
    const fullState: SavedAppState = {
      ...state,
      origen,
      schemaVersion: CURRENT_SCHEMA_VERSION,
    };

    const jsonString = JSON.stringify(sobreExportacion(origen, fullState), null, 2);
    const blob = new Blob([jsonString], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.href = url;
    link.download = nombreExportacion(origen, new Date());

    document.body.appendChild(link);
    link.click();

    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  } catch (error) {
    console.error('Error al exportar archivo JSON:', error);
  }
}
