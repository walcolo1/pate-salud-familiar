/**
 * Acceso — quién es este correo dentro de ESTA familia (Bloque E, E4)
 * ════════════════════════════════════════════════════════════════════════════
 *
 * E3 responde «quién llama». Aquí se responde la otra mitad: **qué es dentro de
 * este expediente**. Son dos preguntas distintas y se resuelven con dos cosas
 * distintas: la primera con un token que Google firmó, la segunda con una fila
 * de la pestaña `ACCESO` de esta hoja y de ninguna otra.
 *
 * DE QUÉ TITULAR SON LOS DATOS: NO SE PREGUNTA
 * ────────────────────────────────────────────
 * Lo decide **a qué URL se hizo el POST**. Cada familia tiene su propio
 * despliegue, su propia hoja y su propio Drive. No hay `familia_id` que filtrar
 * mal ni consulta que se pueda escribir al revés: el aislamiento es de la
 * infraestructura de cuentas de Google, no de 475 líneas de reglas.
 *
 * DENEGACIÓN POR DEFECTO
 * ──────────────────────
 * Si el correo no figura, o su estado no es `ACTIVO`, se deniega. No hay
 * accesos implícitos, ni «si no está prohibido, se permite». Es lo contrario de
 * la regla de Firestore que la auditoría del Bloque A encontró concediendo
 * `true` cuando faltaba el documento.
 *
 * REVOCAR TIENE QUE SURTIR EFECTO YA
 * ──────────────────────────────────
 * Cachear `ACCESO` cinco minutos haría que un familiar revocado siguiera
 * entrando cinco minutos. Para un expediente clínico, con alguien a quien se
 * acaba de quitar el acceso a propósito, eso es demasiado.
 *
 * La solución no es invalidar entradas —habría que saber cuáles— sino **meter
 * un contador de versión en la propia clave**. `mutarAcceso` lo incrementa, y
 * en ese mismo instante toda entrada anterior deja de encontrarse. No se borra
 * nada: sencillamente ya nadie pregunta por ella, y caduca sola.
 */

import { encabezadosDe } from './planInstalacion';
import { normalizarEmail } from './autenticacion';

/** Roles, de más a menos alcance. */
export const ROLES = ['TITULAR', 'CUIDADOR', 'MIEMBRO', 'LECTOR'] as const;
export type Rol = (typeof ROLES)[number];

/** Estados de una fila de `ACCESO`. Solo uno deja pasar. */
export const ESTADOS = ['ACTIVO', 'INVITADO', 'REVOCADO', 'INACTIVO'] as const;
export type EstadoAcceso = (typeof ESTADOS)[number];

/** El alcance total. Una fila con esto ve a todos los pacientes. */
export const ALCANCE_TOTAL = '*';

/** Hacia fuera, un único error. El motivo se queda dentro. */
export const ERROR_ACCESO = 'ACCESO_DENEGADO';

export interface Acceso {
  email: string;
  rol: Rol;
  estado: EstadoAcceso;
  /** `true` cuando la fila dice `*`. Entonces `pacientesPermitidos` va vacío. */
  alcanceTotal: boolean;
  /** Identificadores concretos. Vacío si `alcanceTotal`. */
  pacientesPermitidos: string[];
  /** El expediente propio de esta persona, si lo tiene. */
  pacientePropio: string | null;
  /** Versión de `ACCESO` con la que se resolvió. Va en la clave de caché. */
  version: number;
}

/**
 * Por qué se denegó.
 *
 * Es para el registro de ejecuciones, **no para la respuesta**: igual que en
 * E3, decir «figuras pero estás revocado» en vez de «no figuras» le confirma a
 * quien lo intenta que ese correo existe en esta familia.
 */
export type MotivoDenegacion =
  | 'SIN_CORREO'
  | 'NO_FIGURA'
  | 'ESTADO_NO_ACTIVO'
  | 'ROL_DESCONOCIDO';

export type ResultadoAcceso =
  | { permitido: true; acceso: Acceso }
  | { permitido: false; motivo: MotivoDenegacion };

export const esRol = (v: unknown): v is Rol => ROLES.indexOf(v as Rol) !== -1;
export const esEstado = (v: unknown): v is EstadoAcceso => ESTADOS.indexOf(v as EstadoAcceso) !== -1;

// ─────────────────────────────────────────────────────────────────────────────
// Leer una fila sin depender de en qué columna está cada cosa
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Posición de cada columna de `ACCESO`, sacada del esquema.
 *
 * Nunca índices a mano. Si mañana se añade una columna en medio, un `fila[4]`
 * escrito hoy empezaría a leer el estado de otra celda **sin que nada falle**:
 * simplemente dejaría entrar a quien no debe.
 */
function columnasAcceso(): Record<string, number> {
  const encabezados = encabezadosDe('ACCESO') ?? [];
  const posiciones: Record<string, number> = {};
  for (let i = 0; i < encabezados.length; i++) posiciones[encabezados[i]] = i;
  return posiciones;
}

const texto = (v: unknown): string => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim());

/** Lista separada por comas → identificadores, sin vacíos ni repetidos. */
export function separarPacientes(valor: unknown): string[] {
  const crudo = texto(valor);
  if (crudo.length === 0 || crudo === ALCANCE_TOTAL) return [];

  const vistos: string[] = [];
  const partes = crudo.split(',');
  for (let i = 0; i < partes.length; i++) {
    const id = partes[i].trim();
    if (id.length === 0) continue;
    if (vistos.indexOf(id) === -1) vistos.push(id);
  }
  return vistos;
}

// ─────────────────────────────────────────────────────────────────────────────
// Resolver
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Qué es este correo en esta hoja.
 *
 * @param emailNormalizado  El que devolvió `validarClaims`. Ya normalizado: si
 *     llegara sin normalizar, `juan.perez@gmail.com` no encontraría la fila de
 *     `juanperez@gmail.com` y el familiar invitado no entraría.
 * @param filasAcceso  Las filas de `ACCESO` **sin** la de encabezados.
 * @param emailTitular  El de `CONFIG`, capturado durante la instalación.
 * @param version  El contador de `ACCESO_VERSION`.
 */
export function resolverAcceso(
  emailNormalizado: string,
  filasAcceso: readonly unknown[][],
  emailTitular: string,
  version = 1,
): ResultadoAcceso {
  // Se vuelve a normalizar aunque el parámetro se llame así: esta función la
  // llaman las pruebas, el router y `Acceso.gs`, y basta con que una de las
  // tres se salte el paso para que la comparación deje de ser simétrica.
  // Normalizar es idempotente, así que no cuesta nada.
  const email = normalizarEmail(emailNormalizado);
  if (email.length === 0) return { permitido: false, motivo: 'SIN_CORREO' };

  // El titular es TITULAR pase lo que pase en la hoja.
  //
  // No es una excepción cómoda: es la única forma de que no se quede fuera de
  // su propio expediente. Una fila mal editada —o borrada por accidente— le
  // dejaría sin acceso por la aplicación, y la única salida sería arreglar la
  // hoja a mano. Además puede editarla de todos modos: es suya.
  if (email === normalizarEmail(emailTitular) && email.length > 0) {
    return {
      permitido: true,
      acceso: {
        email,
        rol: 'TITULAR',
        estado: 'ACTIVO',
        alcanceTotal: true,
        pacientesPermitidos: [],
        pacientePropio: buscarPacientePropio(email, filasAcceso),
        version,
      },
    };
  }

  const col = columnasAcceso();
  const fila = buscarFila(email, filasAcceso, col);
  if (!fila) return { permitido: false, motivo: 'NO_FIGURA' };

  const estado = texto(fila[col.estado]).toUpperCase();
  if (estado !== 'ACTIVO') return { permitido: false, motivo: 'ESTADO_NO_ACTIVO' };

  const rol = texto(fila[col.rol]).toUpperCase();
  if (!esRol(rol)) return { permitido: false, motivo: 'ROL_DESCONOCIDO' };

  const asignados = texto(fila[col.pacientes_asignados]);
  const alcanceTotal = asignados === ALCANCE_TOTAL;
  const propio = texto(fila[col.paciente_propio]);

  return {
    permitido: true,
    acceso: {
      email,
      rol,
      estado: 'ACTIVO',
      alcanceTotal,
      pacientesPermitidos: alcanceTotal ? [] : separarPacientes(asignados),
      pacientePropio: propio.length > 0 ? propio : null,
      version,
    },
  };
}

function buscarFila(
  email: string,
  filas: readonly unknown[][],
  col: Record<string, number>,
): unknown[] | null {
  for (let i = 0; i < (filas ?? []).length; i++) {
    const fila = filas[i];
    if (!fila) continue;
    // Normalizado a los DOS lados. La celda la teclea una persona, así que
    // puede traer puntos o un `+tag` que el correo verificado ya no tiene: sin
    // esto, `juan.perez@gmail.com` no se encontraría nunca.
    if (normalizarEmail(fila[col.email]) === email) return fila as unknown[];
  }
  return null;
}

/** El paciente propio del titular, si además figura como fila. */
function buscarPacientePropio(email: string, filas: readonly unknown[][]): string | null {
  const col = columnasAcceso();
  const fila = buscarFila(email, filas ?? [], col);
  if (!fila) return null;
  const propio = texto(fila[col.paciente_propio]);
  return propio.length > 0 ? propio : null;
}

/**
 * ¿Alcanza este acceso a este paciente?
 *
 * Un permiso tiene verbo y alcance, y «puede editar citas» no significa nada
 * sin «¿de quién?». El verbo es cosa de `Permisos.gs` (E5); el alcance, de
 * aquí.
 */
export function alcanza(acceso: Acceso | null | undefined, pacienteId: unknown): boolean {
  if (!acceso) return false;
  const id = texto(pacienteId);
  if (id.length === 0) return false;
  if (acceso.alcanceTotal) return true;
  if (acceso.pacientePropio === id) return true;
  return acceso.pacientesPermitidos.indexOf(id) !== -1;
}

// ─────────────────────────────────────────────────────────────────────────────
// Caché versionada
// ─────────────────────────────────────────────────────────────────────────────

export const PREFIJO_CACHE_ACCESO = 'acceso:';

/** Cuánto vive una resolución en caché, mientras no cambie la versión. */
export const CACHE_ACCESO_SEGUNDOS = 300;

/** Propiedad donde vive el contador. La incrementa `mutarAcceso`. */
export const CLAVE_VERSION_ACCESO = 'ACCESO_VERSION';

/** Prefijo en caché para espaciar la escritura de `ultimo_acceso` y cuidar la cuota. */
export const PREFIJO_CACHE_ULTIMO_ACCESO = 'ult_acc:';

/** Segundos mínimos entre dos escrituras seguidas de `ultimo_acceso` de la misma cuenta. */
export const INTERVALO_ULTIMO_ACCESO_SEGUNDOS = 600;

export function claveUltimoAcceso(emailNormalizado: string): string {
  return PREFIJO_CACHE_ULTIMO_ACCESO + normalizarEmail(emailNormalizado);
}

/**
 * La clave de caché de un correo, para una versión concreta.
 *
 * Meter la versión **en la clave** es lo que hace que revocar surta efecto al
 * instante: no hay que buscar ni borrar entradas —habría que saber cuáles—,
 * simplemente nadie vuelve a preguntar por las viejas y caducan solas.
 */
export function claveAcceso(emailNormalizado: string, version: number): string {
  return PREFIJO_CACHE_ACCESO + texto(emailNormalizado).toLowerCase() + ':v' + String(version);
}

/** Lee el contador. Ausente o ilegible ⇒ 1, nunca 0 ni NaN. */
export function versionDesde(crudo: unknown): number {
  const n = typeof crudo === 'number' ? crudo : Number(texto(crudo));
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
}

/**
 * La siguiente versión.
 *
 * Siempre hacia arriba. Reutilizar un número haría que una entrada de caché
 * vieja volviera a encontrarse, y con ella el acceso que se acababa de revocar.
 */
export function siguienteVersion(crudo: unknown): number {
  return versionDesde(crudo) + 1;
}

export function serializarAcceso(acceso: Acceso): string {
  return JSON.stringify(acceso);
}

/**
 * Lee una entrada de caché.
 *
 * Exige que la versión guardada coincida con la vigente. La clave ya lo
 * garantiza, pero una entrada con versión distinta solo puede venir de un
 * error, y ante la duda se vuelve a leer la hoja.
 *
 * `null` significa «vuelve a resolver», nunca «denegado».
 */
export function leerCacheAcceso(crudo: unknown, versionVigente: number): Acceso | null {
  if (typeof crudo !== 'string' || crudo.length === 0) return null;
  try {
    const acceso = JSON.parse(crudo) as Acceso;
    if (!acceso || typeof acceso !== 'object') return null;
    if (acceso.version !== versionVigente) return null;
    if (!esRol(acceso.rol) || acceso.estado !== 'ACTIVO') return null;
    if (typeof acceso.email !== 'string' || acceso.email.length === 0) return null;
    if (!Array.isArray(acceso.pacientesPermitidos)) return null;
    return acceso;
  } catch {
    return null;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Mutaciones
// ─────────────────────────────────────────────────────────────────────────────

export const OPERACIONES = ['INVITAR', 'ACEPTAR', 'CAMBIAR_ROL', 'REVOCAR'] as const;
export type OperacionAcceso = (typeof OPERACIONES)[number];

export const esOperacion = (v: unknown): v is OperacionAcceso =>
  OPERACIONES.indexOf(v as OperacionAcceso) !== -1;

/**
 * ¿Puede este acceso mutar el de otro?
 *
 * Solo el titular. Un cuidador que pudiera invitar acabaría invitándose a sí
 * mismo con más alcance, y repartir accesos a un expediente clínico es una
 * decisión que pertenece a quien lo posee.
 */
export function puedeMutarAcceso(acceso: Acceso | null | undefined): boolean {
  return !!acceso && acceso.rol === 'TITULAR' && acceso.estado === 'ACTIVO';
}

/**
 * Comprueba que una mutación es coherente antes de tocar la hoja.
 *
 * @returns El motivo del rechazo, o `null` si puede seguir.
 */
export function validarMutacion(
  operacion: unknown,
  emailObjetivo: unknown,
  emailTitular: unknown,
  rolNuevo?: unknown,
): string | null {
  if (!esOperacion(operacion)) return 'OPERACION_DESCONOCIDA';

  const objetivo = normalizarEmail(emailObjetivo);
  if (objetivo.length === 0) return 'SIN_DESTINATARIO';

  // El titular no se puede degradar ni revocar a sí mismo. Sería la única
  // acción de la aplicación sin vuelta atrás desde la propia aplicación.
  //
  // La comparación va normalizada por las dos partes: si fuera literal, se
  // esquivaría con solo teclear un punto de más en su dirección de gmail.
  if (objetivo === normalizarEmail(emailTitular)) return 'TITULAR_INTOCABLE';

  if (operacion === 'CAMBIAR_ROL') {
    if (!esRol(rolNuevo)) return 'ROL_DESCONOCIDO';
    // Nadie reparte el rol de titular: hay uno, y es quien posee la hoja.
    if (rolNuevo === 'TITULAR') return 'ROL_NO_ASIGNABLE';
  }

  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Bloque O · Mascotas a cargo
// ─────────────────────────────────────────────────────────────────────────────

/** Una mascota y su familiar responsable, tal como vienen de `PERFIL_MASCOTA`. */
export interface MascotaACargo {
  id: string;
  responsableId: string;
}

/**
 * Amplía el alcance con las mascotas cuyo responsable ya está en él.
 *
 * Una mascota es un paciente propio (`paciente_id`), y hasta aquí solo la
 * alcanzaba quien la tuviera en `pacientes_asignados` o el alcance `*`. Quien
 * cuida a la persona responsable —o es esa persona— no podía ni ver a su
 * perro. Ahora alcanza, además, a las mascotas a cargo de cualquier paciente
 * que ya alcance.
 *
 * Un solo nivel: la mascota de una mascota no existe, y no se encadena. No
 * cambia el rol: qué puede HACER lo sigue decidiendo `puede()`.
 */
export function ampliarConMascotasACargo(
  acceso: Acceso,
  mascotas: readonly MascotaACargo[],
): Acceso {
  if (!acceso || acceso.alcanceTotal) return acceso;
  const ya = acceso.pacientesPermitidos.slice();
  for (let i = 0; i < (mascotas || []).length; i++) {
    const m = mascotas[i];
    const id = texto(m && m.id);
    const responsable = texto(m && m.responsableId);
    if (!id || !responsable || ya.indexOf(id) !== -1) continue;
    if (alcanza(acceso, responsable)) ya.push(id);
  }
  if (ya.length === acceso.pacientesPermitidos.length) return acceso;
  return {
    email: acceso.email,
    rol: acceso.rol,
    estado: acceso.estado,
    alcanceTotal: acceso.alcanceTotal,
    pacientesPermitidos: ya,
    pacientePropio: acceso.pacientePropio,
    version: acceso.version,
  };
}

/**
 * Lee las mascotas a cargo de las filas crudas de `PERFIL_MASCOTA`. La última
 * fila de cada mascota manda (la hoja es de solo-anexar).
 */
export function mascotasACargoDesdeFilas(
  filas: readonly unknown[][],
  encabezados: readonly string[],
): MascotaACargo[] {
  const iId = encabezados.indexOf('paciente_id');
  const iResp = encabezados.indexOf('responsable_id');
  const iBaja = encabezados.indexOf('borrado_en');
  if (iId === -1 || iResp === -1) return [];
  const porId: Record<string, string> = {};
  for (let i = 0; i < (filas || []).length; i++) {
    const f = filas[i] || [];
    const id = texto(f[iId]);
    if (!id) continue;
    if (iBaja !== -1 && texto(f[iBaja])) {
      delete porId[id];
      continue;
    }
    const r = texto(f[iResp]);
    if (r) porId[id] = r;
  }
  return Object.keys(porId).map(function (id) {
    return { id: id, responsableId: porId[id] };
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Validación de alcance y bloqueo de mascota como expediente propio
// ─────────────────────────────────────────────────────────────────────────────

/** Estado vigente de un paciente en `PACIENTES`, tras colapsar anexos y bajas. */
export interface PacienteEnHoja {
  id: string;
  tipo: 'HUMANO' | 'MASCOTA';
  activo: boolean;
}

export const ERRORES_ALCANCE = [
  'ROL_DESCONOCIDO',
  'ALCANCE_VACIO',
  'PACIENTE_INEXISTENTE',
  'PACIENTE_INACTIVO',
  'MASCOTA_COMO_PACIENTE_PROPIO',
] as const;
export type ErrorAlcance = (typeof ERRORES_ALCANCE)[number];

export interface PeticionAlcance {
  rol?: unknown;
  pacientes?: unknown;
  pacientePropio?: unknown;
}

export type ResultadoValidacionAlcance =
  | { ok: true; pacientes: string; pacientePropio: string }
  | { ok: false; error: ErrorAlcance };

/**
 * Colapsa las filas de `PACIENTES` (hoja de solo-anexar) para saber quién
 * existe hoy, de qué especie es y si sigue activo.
 */
export function pacientesDesdeFilas(
  filas: readonly unknown[][],
  encabezados?: readonly string[],
): Record<string, PacienteEnHoja> {
  const cols = encabezados ?? encabezadosDe('PACIENTES') ?? [];
  const iId = cols.indexOf('id');
  const iTipo = cols.indexOf('tipo');
  const iActivo = cols.indexOf('activo');
  const iBaja = cols.indexOf('borrado_en');
  if (iId === -1) return {};

  const porId: Record<string, PacienteEnHoja> = {};
  for (let i = 0; i < (filas || []).length; i++) {
    const f = filas[i] || [];
    const id = texto(f[iId]);
    if (!id) continue;

    const previo = Object.prototype.hasOwnProperty.call(porId, id) ? porId[id] : null;
    if (iBaja !== -1 && texto(f[iBaja]).length > 0) {
      porId[id] = { id, tipo: previo ? previo.tipo : 'HUMANO', activo: false };
      continue;
    }

    const tipoCrudo = iTipo !== -1 ? texto(f[iTipo]).toUpperCase() : '';
    const tipo: 'HUMANO' | 'MASCOTA' =
      tipoCrudo === 'MASCOTA'
        ? 'MASCOTA'
        : tipoCrudo === 'HUMANO'
          ? 'HUMANO'
          : previo
            ? previo.tipo
            : 'HUMANO';

    const actCrudo = iActivo !== -1 ? texto(f[iActivo]).toUpperCase() : '';
    const inactivo = actCrudo === 'NO' || actCrudo === 'FALSE';
    porId[id] = { id, tipo, activo: !inactivo };
  }
  return porId;
}

/**
 * Valida que el alcance pedido al invitar o cambiar de rol sea coherente con
 * `PACIENTES`.
 *
 *   · `*` concede alcance familiar completo sin exigir pacientes ya creados.
 *   · Cada identificador concreto debe existir en `PACIENTES` y estar activo.
 *   · Una mascota puede ir en `pacientes_asignados` (p. ej. cuidador o paseador),
 *     pero **jamás** como `paciente_propio`: un animal no es titular de cuenta
 *     ni sujeto que otorgue consentimiento propio.
 *   · Si se invita a un `MIEMBRO` con un único paciente humano asignado y sin
 *     `pacientePropio` explícito, se asocia como su ficha propia conservando la
 *     compatibilidad con el contrato actual.
 */
export function validarAlcance(
  peticion: PeticionAlcance,
  pacientesPorId: Record<string, PacienteEnHoja>,
): ResultadoValidacionAlcance {
  const datos = peticion || {};
  const mapa = pacientesPorId || {};
  const rol = texto(datos.rol).toUpperCase();
  if (!esRol(rol) || rol === 'TITULAR') {
    return { ok: false, error: 'ROL_DESCONOCIDO' };
  }

  let propio = texto(datos.pacientePropio);
  if (propio.length > 0) {
    const fichaPropia = Object.prototype.hasOwnProperty.call(mapa, propio) ? mapa[propio] : null;
    if (!fichaPropia) return { ok: false, error: 'PACIENTE_INEXISTENTE' };
    if (!fichaPropia.activo) return { ok: false, error: 'PACIENTE_INACTIVO' };
    if (fichaPropia.tipo === 'MASCOTA') {
      return { ok: false, error: 'MASCOTA_COMO_PACIENTE_PROPIO' };
    }
  }

  const crudoAsignados = texto(datos.pacientes);
  if (crudoAsignados === ALCANCE_TOTAL) {
    return { ok: true, pacientes: ALCANCE_TOTAL, pacientePropio: propio };
  }

  const lista = separarPacientes(crudoAsignados);
  for (let i = 0; i < lista.length; i++) {
    const id = lista[i];
    const ficha = Object.prototype.hasOwnProperty.call(mapa, id) ? mapa[id] : null;
    if (!ficha) return { ok: false, error: 'PACIENTE_INEXISTENTE' };
    if (!ficha.activo) return { ok: false, error: 'PACIENTE_INACTIVO' };
  }

  if (rol === 'MIEMBRO' && propio.length === 0 && lista.length === 1) {
    const unica = mapa[lista[0]];
    if (unica && unica.tipo === 'HUMANO') propio = unica.id;
  }

  if (lista.length === 0 && propio.length === 0) {
    return { ok: false, error: 'ALCANCE_VACIO' };
  }

  return { ok: true, pacientes: lista.join(','), pacientePropio: propio };
}
