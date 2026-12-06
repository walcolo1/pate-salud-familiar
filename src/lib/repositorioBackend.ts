/**
 * El repositorio contra el router del titular (Bloque G, G0)
 * ════════════════════════════════════════════════════════════════════════════
 *
 * Los 37 métodos de `DataRepository`, hablando con el backend de E: `aplicar`
 * para escribir, `exportar` / `listarPacientes` / `consultar` para leer.
 *
 * Se apoya en dos piezas que ya estaban probadas por separado:
 * `transporteBackend.ts` pone la conversación y `descriptores.ts` el mapeo.
 * Aquí solo está lo que ninguna de las dos puede saber sola: qué colección
 * toca cada método y qué se hace cuando no hay dónde escribir.
 *
 * TRES COSAS QUE HAY QUE TENER PRESENTES ANTES DE LEER EL CÓDIGO
 * ──────────────────────────────────────────────────────────────
 *
 * **1 · La hoja solo anexa.** `aplicar()` añade filas; no modifica ninguna.
 * Guardar dos veces el mismo paciente deja dos filas, y borrarlo deja una
 * tercera con `borrado_en`. La lectura las colapsa (`colapsar`, en
 * `mapeoFilas.ts`), y ahí está explicada la regla y lo que cuesta.
 *
 * **2 · Una mutación sin paciente se deniega, incluso al titular.** `puede()`
 * comprueba el alcance **antes** de mirar el rol, así que un `pacienteId`
 * olvidado no es un permiso de menos: es el lote entero rechazado. Por eso
 * cada mutación lo lleva, y por eso `deleteX` tiene que sacarlo de su propio
 * identificador.
 *
 * **3 · Lo que no se puede guardar, se dice.** Cinco colecciones no tienen
 * pestaña y tres operaciones no existen en este backend. Todas lanzan con su
 * motivo. Es la diferencia que sostiene el Bloque G entero: un método que
 * lanza avisa; el que calla pierde el dato sin dejar rastro.
 */

import {
  ErrorBackend,
  aplicar,
  obtenerRevision,
  urlDeLaHoja,
  pedir,
  type ContextoTransporte,
  type Mutacion,
} from './transporteBackend';
import { DESCRIPTORES, MODELO_DE_COLECCION, SIN_PESTANA } from './descriptores';
import { aFila, colapsar, estaDadaDeBaja, filaDeBaja, filaDesdeCeldas, type Descriptor } from './mapeoFilas';
import { encabezadosDe } from './planInstalacion';
import { normalizarEmail } from './autenticacion';
import { ALCANCE_TOTAL, separarPacientes } from './acceso';
import type { MiAccesoExpediente, ResumenFamiliaExpediente } from './router';
// `identidad.ts` solo importa de aquí un **tipo**, que se borra al compilar:
// no hay ciclo en ejecución.
import { sesionBackend } from './identidad';
import { EMPTY_FAMILY_DATA, type AllFamilyData, type DataRepository, type DataUpdate, type RepositoryContext } from './dataRepository';
import type {
  FamilyAccess,
  FamilyInvitation,
  OpcionesAlcanceAcceso,
  ResultadoCreacionInvitacion,
} from './tiposAcceso';
import type {
  ClinicalDocument,
  ExamResult,
  FamilyMember,
  FollowUpTask,
  HealthProfile,
  ImportedEmailAppointmentCandidate,
  MedicalAppointment,
  MedicalExam,
  MedicalHistoryEvent,
  MedicalOrder,
  MedicationDoseReminder,
  MedicationPrescription,
  PeriodicCheckup,
  Reminder,
  VaccineRecord,
  AppointmentEmailSource,
} from '../domain/models';
import type { MedicalHistoryEntry, Pet, VaccineEntry, WeightEntry } from '../domain/mascotas';
import {
  COLECCION_DE_MODULO,
  MODULOS_VACIOS,
  moduloAFila,
  moduloDesdeFila,
  petAFila,
  petDesdeFila,
  vacunaAFila,
  vacunaDesdeFila,
  type ModuloMascota,
  type ModulosMascota,
} from './codecMascota';

// ─────────────────────────────────────────────────────────────────────────────
// Códigos propios
// ─────────────────────────────────────────────────────────────────────────────

/** No hay URL de familia registrada en este navegador. */
export const SIN_BACKEND = 'SIN_BACKEND';
/** No hay `id_token` con el que firmar la petición. */
export const SIN_IDENTIDAD = 'SIN_IDENTIDAD';
/** Esta colección no tiene pestaña, o esta operación no existe aquí. */
export const NO_HAY_DONDE = 'NO_HAY_DONDE_ESCRIBIRLO';
/** La mutación no sabe a qué paciente pertenece, y el router la rechazaría. */
export const SIN_PACIENTE = 'SIN_PACIENTE';
/** Un lote sin una sola mutación. No sale a la red, y no puede callarse. */
export const NADA_QUE_GUARDAR = 'NADA_QUE_GUARDAR';

// ─────────────────────────────────────────────────────────────────────────────
// La sesión
// ─────────────────────────────────────────────────────────────────────────────

/**
 * De dónde salen la dirección de la familia y la identidad de quien llama.
 *
 * Entra por parámetro para poder probar el repositorio entero sin red y sin
 * despliegue. El `id_token` **no se guarda en ninguna parte**: se pide para
 * cada petición y se olvida.
 */
export interface SesionBackend {
  /** La `/exec` de esta familia, o `null` si no hay ninguna registrada. */
  url(): string | null;
  /** El `id_token` de quien llama, o `null` si no hay sesión. */
  idToken(): Promise<string | null>;
  /**
   * Fuerza una credencial nueva. Devuelve `null` si no se pudo.
   *
   * Existe porque un token puede dejar de valer **antes** de su `exp` —el
   * titular revocó el acceso, el reloj del dispositivo va adelantado— y el
   * `exp` no se entera. Cuando el router contesta `TOKEN_INVALIDO`, esto es lo
   * que permite reintentar una vez en lugar de echar a alguien de su sesión.
   */
  renovar?(): Promise<string | null>;
  /** Inyectable para poder probar sin red. */
  fetch?: typeof globalThis.fetch;
}

/**
 * La sesión real del navegador.
 *
 * Vive en `identidad.ts`, que es donde se instancia la sesión de la aplicación
 * y se dejan los dos enchufes de G3: cómo pedirle a Google una credencial nueva
 * y qué hacer cuando ya no hay. Se importa **tarde**, dentro de la función,
 * para no atar este módulo a un singleton en cuanto alguien lo mire.
 */
export function sesionDelNavegador(): SesionBackend {
  return sesionBackend();
}

// ─────────────────────────────────────────────────────────────────────────────
// Roles
// ─────────────────────────────────────────────────────────────────────────────

/**
 * El rol del contrato, traducido al del router.
 *
 * `OWNER` devuelve `null` a propósito: el titular es quien posee la hoja, no un
 * rol que se reparta. `validarInvitacion` lo rechaza igualmente, pero fallar
 * aquí ahorra una petición y dice mejor por qué.
 */
/** `AAAA-MM-DD` de hoy en la hora del dispositivo, no en UTC. */
export function fechaLocalHoy(ahora: Date = new Date()): string {
  const dos = (n: number) => String(n).padStart(2, '0');
  return `${ahora.getFullYear()}-${dos(ahora.getMonth() + 1)}-${dos(ahora.getDate())}`;
}

/**
 * El estado de una vacuna, calculado como manda el esquema: aplicada si su
 * fecha ya llegó; programada si es futura o no tiene fecha.
 */
export function estadoDeVacuna(fecha: unknown, hoy: string): 'COMPLETED' | 'SCHEDULED' {
  const dia = String(fecha ?? '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) return 'SCHEDULED';
  return dia <= hoy ? 'COMPLETED' : 'SCHEDULED';
}

const ROL_DE_LA_PWA: Record<string, FamilyInvitation['role']> = {
  CUIDADOR: 'CAREGIVER',
  MIEMBRO: 'MEMBER',
  LECTOR: 'VIEWER',
};
const ESTADO_DE_LA_PWA: Record<string, FamilyInvitation['status']> = {
  PENDIENTE: 'PENDING',
  ACEPTADA: 'ACCEPTED',
  ACTIVO: 'ACCEPTED',
  EXPIRADA: 'EXPIRED',
  REVOCADA: 'REVOKED',
  REVOCADO: 'REVOKED',
};

/**
 * De `listarAccesos` a la lista de Ajustes. El identificador es el correo:
 * `revocar` y `cambiarRol` trabajan por correo, porque en `ACCESO` no hay otro.
 * Preserva íntegra la lista de pacientes/mascotas en `pacientes_asignados` sin
 * truncar por la primera coma.
 */
export function invitacionesDesdeAccesos(accesos: unknown): FamilyInvitation[] {
  if (!Array.isArray(accesos)) return [];
  const salida: FamilyInvitation[] = [];
  for (const crudo of accesos) {
    const a = (crudo ?? {}) as Record<string, unknown>;
    const email = normalizarEmail(a.email);
    const role = ROL_DE_LA_PWA[String(a.rol ?? '').toUpperCase()];
    const status = ESTADO_DE_LA_PWA[String(a.estado ?? '').toUpperCase()];
    if (!email || !role || !status) continue;
    const pacientesRaw = String(a.pacientes ?? '').trim();
    const alcanceTotal = pacientesRaw === ALCANCE_TOTAL;
    const assignedPatientIds = alcanceTotal ? [] : separarPacientes(pacientesRaw);
    const pacientePropio = String(a.pacientePropio ?? a.paciente_propio ?? '').trim() || null;
    const pacientesNormalizados = alcanceTotal ? ALCANCE_TOTAL : assignedPatientIds.join(',');
    salida.push({
      id: email,
      familyId: '',
      invitedEmail: email,
      invitedMemberId: alcanceTotal ? ALCANCE_TOTAL : (pacientePropio ?? assignedPatientIds[0] ?? ''),
      pacientesAsignados: pacientesNormalizados,
      assignedPatientIds,
      alcanceTotal,
      pacientePropio,
      ultimoAcceso: String(a.ultimoAcceso ?? '').trim() || null,
      role,
      status,
      token: '',
      createdAt: String(a.fechaAlta ?? ''),
      expiresAt: String(a.expira ?? ''),
      acceptedAt: null,
      acceptedByUid: null,
      createdBy: String(a.invitadoPor ?? ''),
    });
  }
  return salida;
}

export function rolDeContrato(rol: string): string | null {
  const mapa: Record<string, string> = {
    CAREGIVER: 'CUIDADOR',
    MEMBER: 'MIEMBRO',
    VIEWER: 'LECTOR',
  };
  return mapa[String(rol ?? '').toUpperCase()] ?? null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Lectura: qué pestaña alimenta cada colección
// ─────────────────────────────────────────────────────────────────────────────

/** Las colecciones de `AllFamilyData` que son una lista plana. */
const LISTAS: readonly (keyof AllFamilyData)[] = [
  'members',
  'appointments',
  'checkups',
  'vaccines',
  'exams',
  'documents',
  'history',
  'reminders',
  'tasks',
  'medicalOrders',
  'medications',
  'doseReminders',
];

/** Las pestañas que hay que consultar paciente a paciente cuando no hay exportar. */
const PESTANAS_POR_PACIENTE: readonly string[] = [
  'PERFIL_HUMANO',
  'CITAS',
  'CONTROLES',
  'VACUNAS',
  'EXAMENES',
  'DOCUMENTOS',
  'HISTORIAL',
  'RECORDATORIOS',
  'ORDENES',
  'MEDICAMENTOS',
  'DOSIS',
  // v4 · Antes no se podía: sin `paciente_id`, `consultar` no tenía por dónde
  // filtrar y los valores de un examen no había forma de volver a leerlos.
  'EXAMENES_RESULTADOS',
  // v5 · las tareas de seguimiento.
  'TAREAS',
  // v6 · lo propio de las mascotas y sus pesajes.
  'PERFIL_MASCOTA',
  'PESOS',
];

// ─────────────────────────────────────────────────────────────────────────────
// El repositorio
// ─────────────────────────────────────────────────────────────────────────────

export class RepositorioBackend implements DataRepository {
  private readonly sesion: SesionBackend;
  /**
   * Las mutaciones acumuladas, si esta instancia es una transacción.
   *
   * `null` en el repositorio normal: cada escritura sale sola.
   */
  private readonly acumuladas: Mutacion[] | null;
  private confirmada = false;

  constructor(sesion: SesionBackend = sesionDelNavegador(), acumuladas: Mutacion[] | null = null) {
    this.sesion = sesion;
    this.acumuladas = acumuladas;
  }

  /**
   * Una acción del usuario, un lote (G4b).
   *
   * Dar de alta un familiar son tres escrituras —el paciente, su perfil, la
   * entrada en el historial—, y en tres lotes, cuando el tercero se rechazaba
   * los dos primeros **ya estaban en la hoja**. La validación en vivo lo vio:
   * la pantalla deshacía el alta y la hoja se quedaba con medio familiar.
   *
   * El router ya sabía hacerlo bien —valida el lote **entero** antes de
   * escribir nada, es lo que construyó E6—. Solo había que mandarle uno.
   *
   * La transacción es **un objeto propio** y no un estado del repositorio,
   * porque el repositorio es único en la aplicación: dos guardados a la vez
   * acabarían en el mismo lote.
   */
  transaccion(): RepositorioBackend & { confirmar(): Promise<void>; lote(): Mutacion[] } {
    return new RepositorioBackend(this.sesion, []) as RepositorioBackend & {
      confirmar(): Promise<void>;
    };
  }

  /**
   * Manda lo acumulado, en un solo lote.
   *
   * Sin nada acumulado no sale a la red ni falla: hay acciones que solo
   * escriben si se cumple algo. Y solo manda una vez.
   */
  /**
   * Lo acumulado en esta transacción, sin enviarlo (Bloque H). La cola
   * duradera guarda esto en el disco antes de salir a la red.
   */
  lote(): Mutacion[] {
    return this.acumuladas ? [...this.acumuladas] : [];
  }

  /**
   * Envía un lote ya construido —el de la cola duradera— con la sesión de
   * siempre. Un lote vacío no sale: `aplicar` ya lo evita.
   */
  async enviarLote(mutaciones: readonly Mutacion[]): Promise<void> {
    if (mutaciones.length === 0) return;
    await this.conSesion((contexto) => aplicar(contexto, mutaciones));
  }

  async confirmar(): Promise<void> {
    if (!this.acumuladas || this.confirmada) return;
    this.confirmada = true;
    if (this.acumuladas.length === 0) return;

    const lote = [...this.acumuladas];
    await this.conSesion((contexto) => aplicar(contexto, lote));
  }

  // ── Plomería ──────────────────────────────────────────────────────────────

  private async contexto(): Promise<ContextoTransporte> {
    const url = this.sesion.url();
    if (!url) {
      throw new ErrorBackend(SIN_BACKEND, 'este navegador no tiene registrada la hoja de la familia');
    }

    const idToken = await this.sesion.idToken();
    if (!idToken) throw new ErrorBackend(SIN_IDENTIDAD, 'no hay sesión con la que firmar');

    return { url, idToken, fetch: this.sesion.fetch };
  }

  /**
   * Una petición, con **un** reintento si la identidad ya no vale.
   *
   * OJO CON EL 401: NO EXISTE
   * ─────────────────────────
   * El router contesta siempre **HTTP 200** y mete el fallo en el cuerpo:
   * `{ ok: false, error: 'TOKEN_INVALIDO' }`. Esperar un código de estado
   * sería esperar algo que nunca llega, y el reintento no se dispararía jamás.
   *
   * Un reintento y no más: si la credencial recién renovada tampoco vale, el
   * problema no es la caducidad y repetir solo gasta cuota.
   */
  private async conSesion<T>(accion: (ctx: ContextoTransporte) => Promise<T>): Promise<T> {
    const contexto = await this.contexto();

    try {
      return await accion(contexto);
    } catch (error) {
      if ((error as ErrorBackend)?.codigo !== 'TOKEN_INVALIDO' || !this.sesion.renovar) throw error;

      const renovado = await this.sesion.renovar();
      // Sin credencial nueva, el error que sube es el original: decir
      // «falló la renovación» taparía lo que de verdad contestó el router.
      if (!renovado) throw error;

      return accion({ ...contexto, idToken: renovado });
    }
  }

  /** Los descriptores de una colección, o el motivo de que no los haya. */
  private descriptoresDe(coleccion: string): readonly Descriptor[] {
    const lista = DESCRIPTORES[coleccion];
    if (lista && lista.length > 0) return lista;

    const motivo = SIN_PESTANA[coleccion] ?? 'esta colección no está mapeada';
    throw new ErrorBackend(NO_HAY_DONDE, `${coleccion}: ${motivo}`);
  }

  /**
   * ¿Esta fila dice algo más allá de su clave y sus constantes?
   *
   * Una mitad sin datos no merece una fila: la hoja solo anexa, y una fila
   * vacía por guardado es una pestaña que crece sin contener nada.
   */
  private static aporta(descriptor: Descriptor, fila: Record<string, unknown>): boolean {
    const clave = descriptor.clave ?? 'id';
    const constantes = new Set(Object.keys(descriptor.constantes ?? {}));

    for (const [columna, valor] of Object.entries(fila)) {
      if (columna === clave || columna === 'id' || constantes.has(columna)) continue;
      if (String(valor ?? '').trim().length > 0) return true;
    }
    return false;
  }

  /** Guarda un modelo entero: una mutación por pestaña, todas en un lote. */
  private async guardar(coleccion: string, modelo: Record<string, unknown>): Promise<void> {
    const mutaciones: Mutacion[] = [];

    for (const descriptor of this.descriptoresDe(coleccion)) {
      const fila = aFila(descriptor, modelo);
      // La primera pestaña de una colección se escribe siempre —es el registro
      // en sí—; las demás solo si traen algo.
      if (mutaciones.length > 0 && !RepositorioBackend.aporta(descriptor, fila)) continue;

      mutaciones.push(this.mutacion(descriptor, fila, this.pacienteDe(descriptor, modelo)));
    }

    await this.aplicarLote(mutaciones, coleccion);
  }

  /**
   * Da de baja una fila. Nada se borra: se marca la fecha y se queda.
   *
   * Fase 4 · Cuando se proporciona el `pacienteId` (`memberId`) real del
   * registro, se envía ese ID al router y se anota en `fila.paciente_id` para
   * que las bajas autorizadas de `CUIDADOR`/`MIEMBRO` pasen `alcanza()` y las
   * lecturas filtradas las reconozcan al colapsar.
   */
  private async darDeBaja(coleccion: string, id: string, pacienteId?: string): Promise<void> {
    const identificador = String(id ?? '').trim();
    if (identificador.length === 0) {
      throw new ErrorBackend(NADA_QUE_GUARDAR, `${coleccion}: una baja sin identificador`);
    }

    const [principal] = this.descriptoresDe(coleccion);
    const fila = filaDeBaja(identificador, new Date().toISOString());
    const pacienteLimpio = String(pacienteId ?? '').trim();
    if (coleccion !== 'members' && pacienteLimpio.length > 0) {
      fila.paciente_id = pacienteLimpio;
    }
    const destinoPaciente = pacienteLimpio || identificador;

    await this.aplicarLote([this.mutacion(principal, fila, destinoPaciente)], coleccion);
  }

  private mutacion(descriptor: Descriptor, fila: Record<string, unknown>, pacienteId: string): Mutacion {
    return { tabla: descriptor.pestana, fila, pacienteId, especie: descriptor.especie ?? 'HUMANO' };
  }

  private pacienteDe(descriptor: Descriptor, modelo: Record<string, unknown>): string {
    const campo = descriptor.pacienteDesde;
    const id = campo ? String(modelo[campo] ?? '').trim() : '';
    if (id.length === 0) {
      throw new ErrorBackend(SIN_PACIENTE, `${descriptor.pestana}: la fila no dice de quién es`);
    }
    return id;
  }

  private async aplicarLote(mutaciones: readonly Mutacion[], coleccion: string): Promise<void> {
    if (mutaciones.length === 0) {
      // `aplicar()` no manda un lote vacío, y eso está bien; lo que no puede
      // pasar es que quien llamó crea que guardó algo.
      throw new ErrorBackend(NADA_QUE_GUARDAR, `${coleccion}: no había nada que escribir`);
    }

    // Dentro de una transacción no sale nada todavía: se acumula, y sale todo
    // junto al confirmar. Si algo lanza antes, no sale nada.
    if (this.acumuladas) {
      this.acumuladas.push(...mutaciones);
      return;
    }

    await this.conSesion((contexto) => aplicar(contexto, mutaciones));
  }

  private noExisteAqui(que: string, porque: string): never {
    throw new ErrorBackend(NO_HAY_DONDE, `${que}: ${porque}`);
  }

  // ── Inicialización ────────────────────────────────────────────────────────

  /** La familia **es** la hoja, y la decide la URL del despliegue. */
  async initFamily(_ctx: Omit<RepositoryContext, 'familyId'>): Promise<null> {
    return null;
  }

  /**
   * El expediente entero.
   *
   * Se pide por `exportar` —una petición— y, si el rol no llega, se cae al
   * camino por paciente. La diferencia no es pequeña: once pestañas por
   * persona son once peticiones por persona, y con el sondeo de G2 por delante
   * eso es cuota que se nota.
   */
  async loadAll(_ctx: RepositoryContext): Promise<AllFamilyData> {
    return this.conSesion((contexto) => this.leerTodo(contexto));
  }

  private async leerTodo(contexto: ContextoTransporte): Promise<AllFamilyData> {
    // Fase 4 · Lectura unificada en UNA sola llamada para todos los roles
    // (`TITULAR`, `CUIDADOR`, `MIEMBRO` y `LECTOR`), trayendo tablas ya
    // filtradas en servidor más `miAcceso` y `familia`. Si una hoja aún no se
    // ha actualizado (`ACCION_DESCONOCIDA`), cae de forma transparente al flujo
    // anterior (`exportar` → `porPaciente`).
    try {
      const data = await pedir<{
        tablas?: Record<string, unknown[][]>;
        miAcceso?: MiAccesoExpediente | null;
        familia?: ResumenFamiliaExpediente | null;
      }>(contexto, 'leerExpediente');
      const datos = this.desdeTablas(data?.tablas ?? {});
      if (data?.miAcceso) datos.miAcceso = data.miAcceso;
      if (data?.familia) datos.familia = data.familia;
      datos.despliegueAntiguo = false;
      return datos;
    } catch (err) {
      if ((err as ErrorBackend)?.codigo !== 'ACCION_DESCONOCIDA') throw err;
    }

    try {
      const data = await pedir<{ tablas?: Record<string, unknown[][]> }>(contexto, 'exportar');
      const datos = this.desdeTablas(data?.tablas ?? {});
      // Solo el `TITULAR` posee `EXPORTAR_EXPEDIENTE`; en hojas anteriores a `leerExpediente`
      // esto permite hidratar su rol real sin exigir actualización inmediata.
      datos.miAcceso = {
        email: '',
        rol: 'TITULAR',
        alcanceTotal: true,
        pacientesPermitidos: [],
        pacientePropio: null,
      };
      datos.despliegueAntiguo = true;
      return datos;
    } catch (err) {
      // Solo el rechazo por permiso justifica el camino largo en hojas antiguas.
      if ((err as ErrorBackend)?.codigo !== 'PERMISO_INSUFICIENTE') throw err;
    }

    const datosLegado = await this.porPaciente(contexto);
    datosLegado.despliegueAntiguo = true;
    return datosLegado;
  }

  /** Sheets no tiene eventos en tiempo real. G2 pone el sondeo. */
  watchAll(_ctx: RepositoryContext, _callback: (update: DataUpdate) => void): () => void {
    return () => { };
  }

  /** La revisión del documento, para que G2 sepa si esta copia se quedó vieja. */
  async revision(): Promise<number> {
    return this.conSesion((contexto) => obtenerRevision(contexto));
  }

  /**
   * La dirección de la hoja que hay detrás del despliegue registrado. Solo el
   * titular. Se pide cada vez: guardarla sería guardar el ID de la hoja.
   */
  async urlDeLaHoja(): Promise<string> {
    return this.conSesion((contexto) => urlDeLaHoja(contexto));
  }

  // ── Lectura: de tablas a modelos ──────────────────────────────────────────

  private desdeTablas(tablas: Record<string, unknown[][]>): AllFamilyData {
    const todasDe = (pestana: string): Record<string, unknown>[] => {
      const encabezados = encabezadosDe(pestana) ?? [];
      return (tablas[pestana] ?? []).map((celdas) => filaDesdeCeldas(encabezados, celdas));
    };

    // v6 · Las mascotas son pacientes y comparten pestañas con las personas
    // (`PACIENTES`, `VACUNAS`, `HISTORIAL`). Se separan por identificador: una
    // fila de mascota leída como humana sería un familiar fantasma.
    const idsMascota = idsDeMascotas(todasDe('PACIENTES'));
    const deMascota = (fila: Record<string, unknown>, columna: string) =>
      idsMascota.has(String(fila[columna] ?? '').trim());
    const COLUMNA_PACIENTE: Record<string, string> = { PACIENTES: 'id' };
    // Bloque O · exámenes y documentos de una mascota viven en las mismas
    // colecciones que los de una persona, con su `memberId` = la mascota: las
    // pantallas ya filtran por paciente y el motor del Bloque N los compara
    // con especie MASCOTA.
    const COMPARTIDAS = new Set(['EXAMENES', 'EXAMENES_RESULTADOS', 'DOCUMENTOS']);
    const filasDe = (pestana: string): Record<string, unknown>[] => {
      if (COMPARTIDAS.has(pestana)) return todasDe(pestana);
      const columna = COLUMNA_PACIENTE[pestana] ?? 'paciente_id';
      return todasDe(pestana).filter((f) => !deMascota(f, columna));
    };

    const datos: AllFamilyData = { ...EMPTY_FAMILY_DATA };

    for (const coleccion of LISTAS) {
      const descriptores = DESCRIPTORES[coleccion] ?? [];
      const principal = descriptores[0];
      if (!principal) continue;

      const registros = colapsar(principal, filasDe(principal.pestana));

      // `members` se escribe en dos pestañas y se lee igual: la identidad sale
      // de `PACIENTES` y el resto de su mitad en `PERFIL_HUMANO`.
      if (coleccion === 'members' && descriptores[1]) {
        const mitades = new Map(
          colapsar(descriptores[1], filasDe(descriptores[1].pestana)).map((m) => [String(m.id), m]),
        );
        for (const registro of registros) {
          Object.assign(registro, mitades.get(String(registro.id)) ?? {}, { id: registro.id });
        }
      }

      (datos as unknown as Record<string, unknown>)[coleccion] = registros;
    }

    // `VACUNAS` no guarda el estado —el esquema dice que se calcula— y la
    // cartilla lo lee de `status`. Sin esta línea, toda vacuna releída de la
    // hoja salía «Pendiente», aunque tuviera fecha de aplicación.
    const hoy = fechaLocalHoy();
    datos.vaccines = datos.vaccines.map((vacuna) => ({
      ...vacuna,
      status: estadoDeVacuna(vacuna.dateApplied, hoy),
    }));

    // Reconstruye `scheduledAt` (`date` + `time`), `doctor` y estado de Calendar
    // al leer `CITAS` desde Google Sheets.
    datos.appointments = datos.appointments.map((cita) => {
      const fecha = String(cita.date ?? '').trim();
      const hora = String(cita.time ?? '').trim();
      const scheduledAt =
        String(cita.scheduledAt ?? '').trim() ||
        (fecha && hora ? `${fecha}T${hora}` : fecha);
      const evId = String(cita.googleCalendarEventId ?? '').trim();
      return {
        ...cita,
        scheduledAt,
        doctor: cita.doctor ?? cita.doctorName,
        ...(evId && !cita.calendarSyncStatus ? { calendarSyncStatus: 'SYNCED' as const } : {}),
      };
    });

    datos.healthProfiles = {};
    const perfiles = DESCRIPTORES.healthProfiles?.[0];
    if (perfiles) {
      const filasPerfil = filasDe(perfiles.pestana);
      const selloClinico = new Map<string, string>();
      const selloGeneral = new Map<string, string>();
      for (const f of filasPerfil) {
        if (estaDadaDeBaja(f)) continue;
        const pid = String(f.paciente_id ?? '').trim();
        const sello = String(f.actualizado_en || f.creado_en || '').trim();
        if (!pid || !sello) continue;
        selloGeneral.set(pid, sello);
        if (String(f.id ?? '').trim()) selloClinico.set(pid, sello);
      }
      for (const perfil of colapsar(perfiles, filasPerfil)) {
        const memberId = String(perfil.memberId ?? '');
        if (memberId) {
          datos.healthProfiles[memberId] = {
            ...(perfil as unknown as HealthProfile),
            lastUpdated: selloClinico.get(memberId) || selloGeneral.get(memberId) || '',
          };
        }
      }
    }

    // Los valores de un examen van agrupados por examen, que es como los pide
    // `AllFamilyData` y como se leen: nadie mira un parámetro suelto.
    datos.examResults = {};
    const resultados = DESCRIPTORES.examResults?.[0];
    if (resultados) {
      for (const resultado of colapsar(resultados, filasDe(resultados.pestana))) {
        const examId = String(resultado.examId ?? '');
        if (!examId) continue;
        (datos.examResults[examId] ??= []).push(resultado as unknown as ExamResult);
      }
    }

    Object.assign(datos, mascotasDesdeFilas(todasDe, idsMascota));
    return datos;
  }

  /** El camino largo: listar pacientes y preguntar pestaña a pestaña. */
  private async porPaciente(contexto: ContextoTransporte): Promise<AllFamilyData> {
    const lista = await pedir<{ filas?: unknown[][] }>(contexto, 'listarPacientes');
    const tablas: Record<string, unknown[][]> = { PACIENTES: lista?.filas ?? [] };

    const encabezados = encabezadosDe('PACIENTES') ?? [];
    const pacientes = (lista?.filas ?? [])
      .map((celdas) => String(filaDesdeCeldas(encabezados, celdas).id ?? '').trim())
      .filter((id) => id.length > 0);

    for (const pacienteId of Array.from(new Set(pacientes))) {
      for (const tabla of PESTANAS_POR_PACIENTE) {
        const data = await pedir<{ filas?: unknown[][] }>(contexto, 'consultar', {
          tabla,
          pacienteId,
        });
        tablas[tabla] = [...(tablas[tabla] ?? []), ...(data?.filas ?? [])];
      }
    }

    return this.desdeTablas(tablas);
  }

  // ── Pacientes ─────────────────────────────────────────────────────────────

  async saveMember(_ctx: RepositoryContext, member: FamilyMember): Promise<void> {
    await this.guardar('members', member as unknown as Record<string, unknown>);
  }

  async darDeBajaMember(_ctx: RepositoryContext, memberId: string): Promise<void> {
    await this.darDeBaja('members', memberId);
  }

  async saveHealthProfile(
    _ctx: RepositoryContext,
    memberId: string,
    profile: HealthProfile,
  ): Promise<void> {
    await this.guardar('healthProfiles', {
      ...(profile as unknown as Record<string, unknown>),
      memberId,
    });
  }

  // ── Citas ─────────────────────────────────────────────────────────────────

  async saveAppointment(_ctx: RepositoryContext, appt: MedicalAppointment): Promise<void> {
    await this.guardar('appointments', appt as unknown as Record<string, unknown>);
  }

  async darDeBajaAppointment(_ctx: RepositoryContext, apptId: string, memberId?: string): Promise<void> {
    await this.darDeBaja('appointments', apptId, memberId);
  }

  // ── Controles ─────────────────────────────────────────────────────────────

  async saveCheckup(_ctx: RepositoryContext, checkup: PeriodicCheckup): Promise<void> {
    await this.guardar('checkups', checkup as unknown as Record<string, unknown>);
  }

  async darDeBajaCheckup(_ctx: RepositoryContext, checkupId: string, memberId?: string): Promise<void> {
    await this.darDeBaja('checkups', checkupId, memberId);
  }

  // ── Vacunas ───────────────────────────────────────────────────────────────

  async saveVaccine(_ctx: RepositoryContext, vaccine: VaccineRecord): Promise<void> {
    await this.guardar('vaccines', vaccine as unknown as Record<string, unknown>);
  }

  async darDeBajaVaccine(_ctx: RepositoryContext, vaccineId: string, memberId?: string): Promise<void> {
    await this.darDeBaja('vaccines', vaccineId, memberId);
  }

  // ── Exámenes ──────────────────────────────────────────────────────────────

  async saveExam(_ctx: RepositoryContext, exam: MedicalExam): Promise<void> {
    await this.guardar('exams', exam as unknown as Record<string, unknown>);
  }

  async darDeBajaExam(_ctx: RepositoryContext, examId: string, memberId?: string): Promise<void> {
    await this.darDeBaja('exams', examId, memberId);
  }

  /**
   * Los valores de un examen.
   *
   * `memberId` es opcional en el contrato por compatibilidad con Firestore,
   * pero aquí **hace falta**: es lo que va a la columna `paciente_id` que el
   * esquema v4 añadió, y sin la cual el router deniega la mutación —también al
   * titular— y `consultar` no puede volver a encontrarla. Sin él no se
   * escribe, y se dice.
   */
  async saveExamResults(
    _ctx: RepositoryContext,
    examId: string,
    results: ExamResult[],
    memberId?: string,
  ): Promise<void> {
    const pacienteId = String(memberId ?? '').trim();
    if (pacienteId.length === 0) {
      throw new ErrorBackend(SIN_PACIENTE, 'hay que decir de quién es el examen');
    }

    const [descriptor] = this.descriptoresDe('examResults');
    const mutaciones = (results ?? []).map((resultado) =>
      this.mutacion(
        descriptor,
        aFila(descriptor, {
          ...(resultado as unknown as Record<string, unknown>),
          examId,
          memberId: pacienteId,
        }),
        pacienteId,
      ),
    );

    await this.aplicarLote(mutaciones, 'examResults');
  }

  async darDeBajaExamResult(_ctx: RepositoryContext, resultId: string, memberId?: string): Promise<void> {
    await this.darDeBaja('examResults', resultId, memberId);
  }

  // ── Documentos ────────────────────────────────────────────────────────────

  async saveDocument(_ctx: RepositoryContext, doc: ClinicalDocument): Promise<void> {
    await this.guardar('documents', doc as unknown as Record<string, unknown>);
  }

  async darDeBajaDocument(_ctx: RepositoryContext, docId: string, memberId?: string): Promise<void> {
    await this.darDeBaja('documents', docId, memberId);
  }

  // ── Historial ─────────────────────────────────────────────────────────────

  async saveHistoryEvent(_ctx: RepositoryContext, event: MedicalHistoryEvent): Promise<void> {
    await this.guardar('history', event as unknown as Record<string, unknown>);
  }

  // ── Recordatorios ─────────────────────────────────────────────────────────

  async saveReminder(_ctx: RepositoryContext, reminder: Reminder): Promise<void> {
    await this.guardar('reminders', reminder as unknown as Record<string, unknown>);
  }

  // ── Tareas ────────────────────────────────────────────────────────────────

  /** Bloque J · la pestaña TAREAS, del esquema v5. */
  async saveTask(_ctx: RepositoryContext, task: FollowUpTask): Promise<void> {
    await this.guardar('tasks', task as unknown as Record<string, unknown>);
  }

  // ── Órdenes ───────────────────────────────────────────────────────────────

  async saveMedicalOrder(_ctx: RepositoryContext, order: MedicalOrder): Promise<void> {
    await this.guardar('medicalOrders', order as unknown as Record<string, unknown>);
  }

  async darDeBajaMedicalOrder(_ctx: RepositoryContext, orderId: string, memberId?: string): Promise<void> {
    await this.darDeBaja('medicalOrders', orderId, memberId);
  }

  // ── Medicación ────────────────────────────────────────────────────────────

  async saveMedication(_ctx: RepositoryContext, prescription: MedicationPrescription): Promise<void> {
    await this.guardar('medications', prescription as unknown as Record<string, unknown>);
  }

  async darDeBajaMedication(_ctx: RepositoryContext, prescriptionId: string, memberId?: string): Promise<void> {
    await this.darDeBaja('medications', prescriptionId, memberId);
  }

  async saveDoseReminder(_ctx: RepositoryContext, reminder: MedicationDoseReminder): Promise<void> {
    await this.guardar('doseReminders', reminder as unknown as Record<string, unknown>);
  }

  async darDeBajaDoseReminder(_ctx: RepositoryContext, reminderId: string, memberId?: string): Promise<void> {
    await this.darDeBaja('doseReminders', reminderId, memberId);
  }

  // ── Mascotas (Bloque D, esquema v6) ───────────────────────────────────────

  async savePet(_ctx: RepositoryContext, pet: Pet): Promise<void> {
    // Bloque O · la ficha ampliada viaja en el sobre de `notas`.
    await this.guardar('pets', petAFila(pet));
  }

  async savePetWeight(_ctx: RepositoryContext, entry: WeightEntry): Promise<void> {
    await this.guardar('petWeights', entry as unknown as Record<string, unknown>);
  }

  async savePetVaccine(_ctx: RepositoryContext, entry: VaccineEntry): Promise<void> {
    await this.guardar('petVaccines', vacunaAFila(entry));
  }

  async savePetHistory(_ctx: RepositoryContext, entry: MedicalHistoryEntry): Promise<void> {
    await this.guardar('petHistory', entry as unknown as Record<string, unknown>);
  }

  /** Bloque O · cuidados, tratamientos, tomas y estado de recordatorios. */
  async savePetRecord(_ctx: RepositoryContext, modulo: ModuloMascota, registro: Record<string, unknown>): Promise<void> {
    await this.guardar(COLECCION_DE_MODULO[modulo], moduloAFila(modulo, registro));
  }

  // ── Gmail y ajustes: E11, que no está construido ──────────────────────────

  async saveGmailSource(_ctx: RepositoryContext, _source: AppointmentEmailSource): Promise<void> {
    this.descriptoresDe('gmailSources');
  }

  async darDeBajaGmailSource(_ctx: RepositoryContext, _sourceId: string): Promise<void> {
    this.descriptoresDe('gmailSources');
  }

  async saveAppointmentCandidate(
    _ctx: RepositoryContext,
    _candidate: ImportedEmailAppointmentCandidate,
  ): Promise<void> {
    this.descriptoresDe('appointmentCandidates');
  }

  async saveSettings(
    _ctx: RepositoryContext,
    _settings: Parameters<DataRepository['saveSettings']>[1],
  ): Promise<void> {
    this.descriptoresDe('settings');
  }

  // ── Familia y accesos ─────────────────────────────────────────────────────

  /**
   * No se crea una familia: **la familia es la hoja**, y la crea el titular
   * copiando la plantilla. Devolver un identificador inventado aquí haría creer
   * a la aplicación que existe algo que no existe.
   */
  async createFamily(_ctx: Omit<RepositoryContext, 'familyId'>, _name: string): Promise<string> {
    return this.noExisteAqui(
      'createFamily',
      'la familia es la hoja de cálculo del titular, y se crea copiando la plantilla',
    );
  }

  /**
   * Fase 4 · Invita con alcance completo (`*`, lista de humanos/mascotas y/o
   * `pacientePropio`) y devuelve al titular el enlace único recién generado
   * para compartir por WhatsApp además del correo automático.
   */
  async invitarConEnlace(
    _ctx: RepositoryContext,
    invitedEmail: string,
    role: 'OWNER' | 'MEMBER' | 'CAREGIVER' | 'VIEWER',
    alcance: OpcionesAlcanceAcceso,
  ): Promise<ResultadoCreacionInvitacion> {
    const rol = rolDeContrato(role);
    if (!rol) {
      throw new ErrorBackend(
        'ERROR_PAYLOAD',
        'el titular es quien posee la hoja; no es un rol que se reparta',
      );
    }

    const email = normalizarEmail(invitedEmail);
    const crudoPacientes = String(alcance?.pacientes ?? '').trim();
    const pacientes =
      crudoPacientes === ALCANCE_TOTAL
        ? ALCANCE_TOTAL
        : separarPacientes(crudoPacientes).join(',');
    const pacientePropio = String(alcance?.pacientePropio ?? '').trim();

    const data = await this.conSesion((contexto) =>
      pedir<{
        invitada?: boolean;
        expiraEn?: number;
        enlace?: unknown;
        correoEnviado?: unknown;
      }>(contexto, 'invitar', {
        email,
        rol,
        pacientes,
        ...(pacientePropio ? { pacientePropio } : {}),
        origen: typeof window === 'undefined' ? '' : window.location.origin,
      }),
    );

    const enlace = typeof data?.enlace === 'string' && data.enlace.trim().length > 0
      ? data.enlace.trim()
      : null;

    return {
      email,
      enlace,
      correoEnviado: data?.correoEnviado !== false,
      expiraEn: Number(data?.expiraEn) > 0 ? Number(data?.expiraEn) : 7,
    };
  }

  /**
   * Invitar (contrato base compatible). Delega en `invitarConEnlace`.
   */
  async createInvitation(
    ctx: RepositoryContext,
    invitedEmail: string,
    invitedMemberId: string,
    role: 'OWNER' | 'MEMBER' | 'CAREGIVER' | 'VIEWER',
  ): Promise<string> {
    const rol = rolDeContrato(role);
    if (!rol) {
      throw new ErrorBackend(
        'ERROR_PAYLOAD',
        'el titular es quien posee la hoja; no es un rol que se reparta',
      );
    }
    const raw = String(invitedMemberId ?? '').trim();
    const pacientes =
      rol === 'MIEMBRO'
        ? separarPacientes(raw).join(',')
        : raw.includes(',') || raw === ALCANCE_TOTAL
          ? raw
          : ALCANCE_TOTAL;
    const resultado = await this.invitarConEnlace(ctx, invitedEmail, role, {
      pacientes,
      ...(rol === 'MIEMBRO' ? { pacientePropio: separarPacientes(raw)[0] ?? '' } : {}),
    });
    return resultado.email;
  }

  /**
   * Fase 4 · Cambia el rol y/o el alcance (`*`, lista de pacientes/mascotas,
   * `pacientePropio`) de un acceso pendiente o activo en `ACCESO`.
   */
  async cambiarRolAcceso(
    _ctx: RepositoryContext,
    emailObjetivo: string,
    role: 'OWNER' | 'MEMBER' | 'CAREGIVER' | 'VIEWER',
    alcance: OpcionesAlcanceAcceso,
  ): Promise<void> {
    const rol = rolDeContrato(role);
    if (!rol) {
      throw new ErrorBackend(
        'ERROR_PAYLOAD',
        'el titular es quien posee la hoja; no es un rol que se reparta',
      );
    }
    const email = normalizarEmail(emailObjetivo);
    if (email.length === 0 || email.indexOf('@') <= 0) {
      throw new ErrorBackend('ERROR_PAYLOAD', 'cambiarRol necesita un correo válido');
    }
    const crudoPacientes = String(alcance?.pacientes ?? '').trim();
    const pacientes =
      crudoPacientes === ALCANCE_TOTAL
        ? ALCANCE_TOTAL
        : separarPacientes(crudoPacientes).join(',');
    const pacientePropio = String(alcance?.pacientePropio ?? '').trim();

    await this.conSesion((contexto) =>
      pedir(contexto, 'cambiarRol', {
        email,
        rol,
        pacientes,
        pacientePropio,
      }),
    );
  }

  /**
   * Aceptar no pasa por aquí.
   *
   * El canje necesita el token que viajó en el correo, y esta ruta no lo
   * tiene: la acepta `/invitacion`, que es la pantalla a la que lleva el
   * enlace. Resolver en silencio haría creer que alguien entró.
   */
  async acceptInvitation(
    _ctx: RepositoryContext,
    _familyId: string,
    _invitationId: string,
  ): Promise<void> {
    this.noExisteAqui(
      'acceptInvitation',
      'una invitación se canjea con su token desde la ruta /invitacion, no por identificador',
    );
  }

  /** Revocar. `ACCESO` se lleva por correo, así que el identificador es uno. */
  async revokeInvitation(_ctx: RepositoryContext, invitationId: string): Promise<void> {
    const email = normalizarEmail(invitationId);
    if (email.length === 0 || email.indexOf('@') <= 0) {
      throw new ErrorBackend(
        'ERROR_PAYLOAD',
        'revocar necesita el correo: en ACCESO no hay identificador de invitación',
      );
    }

    await this.conSesion((contexto) => pedir(contexto, 'revocar', { email }));
  }

  /**
   * Las invitaciones pendientes de un correo.
   *
   * No hay acción que las devuelva, y no la habrá: preguntar «¿hay algo para
   * mí?» sin token obligaría a una acción sin acceso, que es exactamente lo
   * que E4 cerró. Quien tiene una invitación tiene su enlace.
   */
  async getInvitationsForEmail(_email: string): Promise<FamilyInvitation[]> {
    return [];
  }

  /** Bloque L · `ACCESO`, tal como lo resume `listarAccesos`, en el modelo de la PWA. */
  async listInvitations(_ctx: RepositoryContext): Promise<FamilyInvitation[]> {
    const data = await this.conSesion((contexto) =>
      pedir<{ accesos?: unknown }>(contexto, 'listarAccesos'),
    );
    return invitacionesDesdeAccesos(data?.accesos);
  }

  watchInvitations(
    ctx: RepositoryContext,
    callback: (invitations: FamilyInvitation[]) => void,
  ): () => void {
    let vivo = true;
    this.listInvitations(ctx)
      .then((lista) => {
        if (vivo) callback(lista);
      })
      .catch(() => {
        /* sin permiso o sin red: la lista se queda como estaba */
      });
    return () => {
      vivo = false;
    };
  }

  watchUserFamilyAccess(
    _uid: string,
    _callback: (accessList: FamilyAccess[]) => void,
  ): () => void {
    return () => { };
  }
}

/** Para el informe de G1 y para quien lea el mapeo desde fuera. */
export const COLECCIONES_CON_PESTANA = Object.keys(MODELO_DE_COLECCION).filter(
  (c) => (DESCRIPTORES[c] ?? []).length > 0,
);

// ─────────────────────────────────────────────────────────────────────────────
// Mascotas: de filas a modelos (esquema v6)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Los identificadores de las mascotas, sacados de `PACIENTES`.
 *
 * Una fila de baja (`id` + `borrado_en`) no repite el `tipo`, pero su `id` ya
 * está aquí por la fila que la creó, así que también se reconoce.
 */
export function idsDeMascotas(filasPacientes: readonly Record<string, unknown>[]): Set<string> {
  const ids = new Set<string>();
  for (const fila of filasPacientes ?? []) {
    if (String(fila.tipo ?? '').trim().toUpperCase() !== 'MASCOTA') continue;
    const id = String(fila.id ?? '').trim();
    if (id) ids.add(id);
  }
  return ids;
}

/**
 * Las cuatro colecciones de mascotas a partir de las pestañas.
 *
 * El `memberId` de pesos, vacunas e historial no se guarda en la hoja: sale de
 * la mascota. Lo que apunte a una mascota que no existe se queda fuera.
 */
export function mascotasDesdeFilas(
  filasDe: (pestana: string) => Record<string, unknown>[],
  idsMascota: Set<string>,
): Pick<AllFamilyData, 'pets' | 'petWeights' | 'petVaccines' | 'petHistory' | 'petModules'> {
  const [identidad, perfil] = DESCRIPTORES.pets;
  const deMascota = (columna: string) => (f: Record<string, unknown>) =>
    idsMascota.has(String(f[columna] ?? '').trim());

  const perfiles = new Map(
    colapsar(perfil, filasDe('PERFIL_MASCOTA').filter(deMascota('paciente_id'))).map((p) => [String(p.id), p]),
  );

  const pets: Pet[] = [];
  for (const base of colapsar(identidad, filasDe('PACIENTES').filter(deMascota('id')))) {
    const datos = perfiles.get(String(base.id)) ?? {};
    const memberId = String((datos as Record<string, unknown>).memberId ?? '').trim();
    // Sin familiar a cargo no hay ficha de la que colgarla en la aplicación.
    if (!memberId) continue;
    pets.push({
      ...(datos as Record<string, unknown>),
      ...petDesdeFila(base),
      id: String(base.id),
      familyId: '',
      memberId,
      activo: base.activo === true,
    } as unknown as Pet);
  }

  const responsable = new Map(pets.map((p) => [p.id, p.memberId]));
  const conResponsable = <T extends { petId: string; memberId?: string }>(lista: Record<string, unknown>[]): T[] =>
    lista
      .map((r) => ({ ...r, memberId: responsable.get(String(r.petId)) }) as unknown as T)
      .filter((r) => !!r.memberId);

  return {
    pets,
    petWeights: conResponsable<WeightEntry>(colapsar(DESCRIPTORES.petWeights[0], filasDe('PESOS').filter(deMascota('paciente_id')))),
    petVaccines: conResponsable<VaccineEntry>(
      colapsar(DESCRIPTORES.petVaccines[0], filasDe('VACUNAS').filter(deMascota('paciente_id'))).map((v) => vacunaDesdeFila(v)),
    ),
    petHistory: conResponsable<MedicalHistoryEntry>(
      colapsar(DESCRIPTORES.petHistory[0], filasDe('HISTORIAL').filter(deMascota('paciente_id'))),
    ),
    petModules: (() => {
      const m: ModulosMascota = MODULOS_VACIOS();
      for (const modulo of Object.keys(COLECCION_DE_MODULO) as ModuloMascota[]) {
        const descriptor = DESCRIPTORES[COLECCION_DE_MODULO[modulo]][0];
        const filas = colapsar(descriptor, filasDe(descriptor.pestana).filter(deMascota('paciente_id')))
          .map((r) => moduloDesdeFila(modulo, r))
          .filter((r): r is Record<string, unknown> => r !== null);
        (m[modulo] as unknown[]) = conResponsable(filas as Record<string, unknown>[]);
      }
      return m;
    })(),
  };
}
