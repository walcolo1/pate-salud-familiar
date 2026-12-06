/**
 * Router — la puerta única del backend (Bloque E, E6)
 * ════════════════════════════════════════════════════════════════════════════
 *
 * Aquí se juntan las tres piezas. Todo entra por `doPost` y pasa por la misma
 * cadena, en este orden y sin saltos:
 *
 *   1. Leer el cuerpo            → `ERROR_PAYLOAD`
 *   2. E3 · verificar el token    → `TOKEN_INVALIDO`
 *   3. E4 · resolver el acceso    → `ACCESO_DENEGADO`
 *   4. E5 · comprobar el permiso  → `PERMISO_INSUFICIENTE`
 *   5. Despachar
 *
 * Una sola puerta es una sola puerta que auditar. No hay función expuesta al
 * exterior que se salte un eslabón, y el orden no es negociable: sin identidad
 * no hay rol, y sin rol no hay permiso.
 *
 * POR QUÉ ESTE FICHERO ES PURO
 * ────────────────────────────
 * `despacharPeticion` recibe sus dependencias en un objeto. Eso permite probar
 * la cadena entera —token inválido, acceso revocado, permiso insuficiente,
 * cerrojo ocupado— con dobles y sin red, que es justo lo que no se puede hacer
 * dentro de Apps Script. `Router.gs` se limita a atarle las funciones reales.
 */

import { alcanza, type Acceso } from './acceso';
import { normalizarEmail } from './autenticacion';
import { VERSION_ESQUEMA } from './esquemaHoja';
import { puede, type Verbo } from './permisos';
import { encabezadosDe } from './planInstalacion';

// ─────────────────────────────────────────────────────────────────────────────
// Contrato
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Versión del contrato con la PWA. Sube cuando cambie la forma de responder.
 *
 * VIVE AQUÍ Y NO EN `Router.gs` A PROPÓSITO
 * ─────────────────────────────────────────
 * `ping` la devuelve sin token, así que cualquiera —incluida la sonda— puede
 * preguntarle a un despliegue **qué versión está sirviendo de verdad**, y
 * compararla con la que espera el repositorio.
 *
 * Eso no es cosmético. Guardar el código en el editor de Apps Script no
 * cambia lo que sirve la URL: hace falta publicar una versión nueva. Cuando no
 * se hace, el síntoma aparece lejos de la causa —una fila que se escribe a
 * medias, un correo que no sale— y nada dice que el problema sea el
 * despliegue. Teniéndola aquí, la sonda lo detecta antes de intentar nada.
 */
export const VERSION_CONTRATO = 'e8';

export const CODIGOS_ERROR = [
  'ERROR_PAYLOAD',
  'TOKEN_INVALIDO',
  'ACCESO_DENEGADO',
  'PERMISO_INSUFICIENTE',
  'ACCION_DESCONOCIDA',
  'ERROR_CERROJO',
  'ERROR_DESPACHO',
  'ERROR_INTERNO',
  // E7 · los de aceptar una invitación. Estos SÍ distinguen el motivo, y está
  // razonado en `invitaciones.ts`: para llegar hasta ellos hay que traer un
  // token, que es un secreto. Ninguno dice para quién era la invitación.
  'INVITACION_DESCONOCIDA',
  'INVITACION_EXPIRADA',
  'INVITACION_YA_USADA',
  'INVITACION_REVOCADA',
  'INVITACION_DESTINATARIO_INVALIDO',
] as const;
export type CodigoError = (typeof CODIGOS_ERROR)[number];

export interface Solicitud {
  idToken?: unknown;
  accion?: unknown;
  payload?: unknown;
}

export type Respuesta =
  | { ok: true; data: unknown }
  | { ok: false; error: CodigoError };

export interface DefinicionAccion {
  /** Verbo que exige. `null` solo para las acciones sin identidad. */
  verbo: Verbo | null;
  /** Si el verbo es por paciente, de dónde sale el identificador. */
  campoPaciente?: string;
  /** `true` cuando la acción escribe. Sirve para el registro y el cerrojo. */
  muta?: boolean;
  /**
   * Si exige un `id_token` válido. Por omisión, **sí**.
   *
   * Solo `ping` dice que no, y está razonado abajo.
   */
  exigeToken?: boolean;
  /**
   * Si exige una fila activa en `ACCESO`. Por omisión, **sí**.
   *
   * `aceptarInvitacion` es la única que dice que no, y no puede ser de otra
   * manera: quien acepta tiene identidad verificada y **todavía no tiene
   * acceso**, que es exactamente lo que viene a conseguir.
   *
   * Es la segunda excepción a la cadena y es más delicada que `ping`, así que
   * está declarada aquí en vez de vivir como un caso especial dentro del
   * despacho: una marca en una tabla se puede recorrer con una prueba, un `if`
   * escondido no.
   */
  exigeAcceso?: boolean;
}

/** Por omisión se exige todo. Lo que no se declara, se cierra. */
export const exigeToken = (d: DefinicionAccion): boolean => d.exigeToken !== false;
export const exigeAcceso = (d: DefinicionAccion): boolean => d.exigeAcceso !== false;

/**
 * El catálogo de acciones.
 *
 * Una acción que no esté aquí devuelve `ACCION_DESCONOCIDA`. Igual que con los
 * verbos en E5: lo que no está escrito no existe.
 */
export const ACCIONES: Record<string, DefinicionAccion> = {
  /**
   * La única acción anónima, y la excepción está medida.
   *
   * `ping` no lee nada y no dice nada: responde que el endpoint está vivo y
   * habla JSON. **No devuelve el correo del titular, ni el identificador de la
   * hoja, ni la revisión**, porque el endpoint es público y cualquiera puede
   * llamarlo. Existe para que la PWA compruebe la URL que acaba de pegar el
   * titular antes de registrarla, y para que la sonda de E0-bis siga sirviendo
   * como prueba de vida.
   */
  ping: { verbo: null, exigeToken: false, exigeAcceso: false },

  obtenerRevision: { verbo: 'LISTAR_PACIENTES' },
  listarPacientes: { verbo: 'LISTAR_PACIENTES' },
  /**
   * Lectura unificada del expediente para cualquier rol activo, filtrando fila
   * a fila según `alcanza(acceso, id)` y entregando `miAcceso` en una sola ida.
   */
  leerExpediente: { verbo: 'LISTAR_PACIENTES' },
  verCatalogos: { verbo: 'VER_CATALOGOS' },
  consultar: { verbo: 'LEER_HISTORIA', campoPaciente: 'pacienteId' },
  /**
   * Fase 2 · Subida soberana de documentos clínicos al Drive privado del titular
   * (`Paté · Salud Familiar/Documentos/<paciente>/<año>`), sin scopes OAuth en
   * el navegador ni enlaces compartidos.
   */
  subirDocumento: { verbo: 'SUBIR_DOCUMENTO', campoPaciente: 'pacienteId', muta: true },
  /**
   * Fase 2 · Lectura segura de documentos clínicos vía proxy. Verifica primero
   * en `DOCUMENTOS` que el registro exista, siga activo y pertenezca a un
   * paciente alcanzado (defensa anti-IDOR).
   */
  descargarDocumento: { verbo: 'LEER_DOCUMENTO', campoPaciente: 'pacienteId' },
  /**
   * Fase 2 · Creación o actualización no bloqueante del evento de una cita en
   * el calendario principal del titular (`TITULAR` y `CUIDADOR` en alcance).
   */
  sincronizarCitaCalendario: {
    verbo: 'SINCRONIZAR_CALENDARIO_TITULAR',
    campoPaciente: 'pacienteId',
  },
  aplicar: { verbo: 'LISTAR_PACIENTES', muta: true },
  /**
   * Constancia auditable de aceptación del aviso de privacidad y tratamiento de
   * datos sensibles de salud (Ley 1581 de 2012).
   */
  registrarConsentimiento: { verbo: 'LISTAR_PACIENTES', muta: true },
  invitar: { verbo: 'ADMINISTRAR_ACCESOS', muta: true },
  cambiarRol: { verbo: 'ADMINISTRAR_ACCESOS', muta: true },
  revocar: { verbo: 'ADMINISTRAR_ACCESOS', muta: true },
  /**
   * Canjear una invitación. La única acción con identidad y sin acceso.
   *
   * No lleva verbo porque no hay rol contra el que comprobarlo: el rol es el
   * resultado de esta llamada, no su requisito. Lo que la protege no es la
   * matriz de E5 sino el token, que es un secreto de 244 bits con caducidad y
   * un solo uso.
   */
  aceptarInvitacion: { verbo: null, exigeAcceso: false, muta: true },
  /**
   * Sesión persistente. Exige token **y** acceso: solo quien hoy puede entrar
   * recibe un ticket. El verbo es el mínimo que tiene cualquier rol.
   */
  abrirSesion: { verbo: 'LISTAR_PACIENTES' },
  /**
   * Revalida en el servidor un token de sesión persistido tras recargar (F5) o
   * reabrir la aplicación y devuelve el perfil básico verificado desde ACCESO.
   */
  validarSesion: { verbo: 'LISTAR_PACIENTES' },
  /**
   * Revoca explícitamente en el servidor el token de sesión actual al pulsar
   * «Cerrar sesión». Usa el verbo mínimo común a todos los roles activos.
   */
  cerrarSesion: { verbo: 'LISTAR_PACIENTES' },

  /**
   * Bloque L · quién tiene acceso y qué invitaciones siguen pendientes, para
   * la lista de Ajustes. Solo quien administra los accesos; sin hashes.
   */
  listarAccesos: { verbo: 'ADMINISTRAR_ACCESOS' },

  verAuditoria: { verbo: 'VER_AUDITORIA' },
  exportar: { verbo: 'EXPORTAR_EXPEDIENTE' },
  /**
   * La dirección de la hoja, para el botón «Abrir la hoja» de Ajustes (cierre
   * de G4). Es lo que `ping` no puede decir, por ser anónimo: aquí hace falta
   * identidad y el verbo del titular. Quien administra los accesos administra
   * la hoja; los demás ven el expediente por la aplicación.
   */
  verHoja: { verbo: 'ADMINISTRAR_ACCESOS' },
};

export const esAccion = (v: unknown): boolean =>
  typeof v === 'string' && Object.prototype.hasOwnProperty.call(ACCIONES, v);

// ─────────────────────────────────────────────────────────────────────────────
// Mutaciones
// ─────────────────────────────────────────────────────────────────────────────

export interface Mutacion {
  /** Pestaña de destino. */
  tabla?: unknown;
  /** A quién afecta, si la tabla cuelga de un paciente. */
  pacienteId?: unknown;
  /** `HUMANO` o `MASCOTA`, para los verbos que distinguen especie. */
  especie?: unknown;
  /** La fila, ya como objeto. El router no interpreta su contenido. */
  fila?: unknown;
}

/**
 * Qué verbo exige escribir en cada pestaña.
 *
 * Una pestaña que no esté aquí **no se puede escribir por `aplicar`**. Es
 * deliberado: `ACCESO` se muta solo por `mutarAcceso`, que lleva su cerrojo y
 * sube la versión, y `AUDITORIA` solo se añade desde dentro. Dejar que el
 * cliente escribiera en cualquiera de las dos sería regalar la llave.
 */
export const VERBO_POR_TABLA: Record<string, Verbo> = {
  PACIENTES: 'EDITAR_PACIENTE',
  PERFIL_HUMANO: 'EDITAR_PACIENTE',
  PERFIL_MASCOTA: 'EDITAR_PACIENTE',
  CITAS: 'ESCRIBIR_CITA',
  VACUNAS: 'ESCRIBIR_VACUNA',
  EXAMENES: 'ESCRIBIR_CONTROL',
  EXAMENES_RESULTADOS: 'ESCRIBIR_CONTROL',
  CONTROLES: 'ESCRIBIR_CONTROL',
  PESOS: 'ESCRIBIR_CONTROL',
  DOCUMENTOS: 'SUBIR_DOCUMENTO',
  MEDICAMENTOS: 'ESCRIBIR_MEDICACION',
  DOSIS: 'MARCAR_DOSIS',
  ORDENES: 'ESCRIBIR_ORDEN',
  RECORDATORIOS: 'ESCRIBIR_CITA',
  // Bloque J · lo mismo que un recordatorio: apuntar qué hay que hacer.
  TAREAS: 'ESCRIBIR_CITA',
  HISTORIAL: 'ESCRIBIR_HISTORIAL',
};

/**
 * Bloque O · La especie de cada mutación la dice la hoja, no el cliente.
 *
 * `puede()` concede verbos según la especie (órdenes solo a personas; el
 * cuidado diario de una mascota también a un MIEMBRO). Si se fiara de lo que
 * manda el navegador, bastaría con decir «MASCOTA» sobre una persona para
 * editar su identidad. Aquí se sustituye por el `tipo` de `PACIENTES`.
 *
 * Un paciente que todavía no existe en la hoja (se está dando de alta en este
 * mismo lote) conserva la especie que trae: crear sigue siendo del titular, y
 * un rol parcial no alcanza a un identificador que no conoce.
 */
export function fijarEspecies(
  mutaciones: readonly Mutacion[],
  especieDe: (pacienteId: string) => string | null,
): Mutacion[] {
  const salida: Mutacion[] = [];
  for (let i = 0; i < (mutaciones || []).length; i++) {
    const m = mutaciones[i] || {};
    const id = typeof m.pacienteId === 'string' ? m.pacienteId.trim() : '';
    const real = id ? especieDe(id) : null;
    salida.push({
      tabla: m.tabla,
      pacienteId: m.pacienteId,
      especie: real === 'HUMANO' || real === 'MASCOTA' ? real : m.especie,
      fila: m.fila,
    });
  }
  return salida;
}

/** Pestañas que `aplicar` nunca toca, por mucho permiso que se tenga. */
export const TABLAS_PROHIBIDAS = ['ACCESO', 'AUDITORIA', 'CONFIG'];

export function verboDeTabla(tabla: unknown): Verbo | null {
  if (typeof tabla !== 'string') return null;
  if (TABLAS_PROHIBIDAS.indexOf(tabla) !== -1) return null;
  return Object.prototype.hasOwnProperty.call(VERBO_POR_TABLA, tabla)
    ? VERBO_POR_TABLA[tabla]
    : null;
}

export interface ResultadoValidacion {
  ok: boolean;
  /** Índice de la mutación que falló. `-1` si el lote entero está bien. */
  indice: number;
  error?: CodigoError;
}

/**
 * Valida el lote **entero antes de escribir nada**.
 *
 * Es la parte transaccional que de verdad importa. Escribir las tres primeras
 * mutaciones y descubrir en la cuarta que falta permiso deja el expediente a
 * medias, y un expediente a medias es peor que uno sin cambiar: nadie sabe qué
 * entró y qué no.
 */
export function validarLote(
  acceso: Acceso,
  mutaciones: readonly Mutacion[],
  puede: (a: Acceso, v: Verbo, p?: unknown, e?: unknown) => boolean,
): ResultadoValidacion {
  if (!Array.isArray(mutaciones) || mutaciones.length === 0) {
    return { ok: false, indice: -1, error: 'ERROR_PAYLOAD' };
  }

  for (let i = 0; i < mutaciones.length; i++) {
    const m = mutaciones[i] || {};
    const verbo = verboDeTabla(m.tabla);
    if (!verbo) return { ok: false, indice: i, error: 'ERROR_PAYLOAD' };
    if (!puede(acceso, verbo, m.pacienteId, m.especie)) {
      return { ok: false, indice: i, error: 'PERMISO_INSUFICIENTE' };
    }
  }

  return { ok: true, indice: -1 };
}

/** Propiedad donde vive la revisión del documento. */
export const CLAVE_REVISION = 'REVISION_DOCUMENTO';

export function revisionDesde(crudo: unknown): number {
  const n = typeof crudo === 'number' ? crudo : Number(String(crudo ?? '').trim());
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

/**
 * La siguiente revisión.
 *
 * Sube **una vez por lote**, no una por mutación: la revisión sirve para que un
 * cliente sepa si su copia se quedó vieja, y un lote es un solo cambio desde
 * fuera.
 */
export function siguienteRevision(crudo: unknown): number {
  return revisionDesde(crudo) + 1;
}

// ─────────────────────────────────────────────────────────────────────────────
// El despacho
// ─────────────────────────────────────────────────────────────────────────────

/** Lo que devuelve E3: quién llama, según Google. */
export interface Identidad {
  email: string;
  sub: string;
}

export interface Dependencias {
  /** E3. Lanza si el token no vale. */
  verificarIdentidad: (idToken: unknown) => Identidad;
  /** E4. Lanza si el correo no tiene acceso activo. */
  resolverAcceso: (email: string) => Acceso;
  /** E5. */
  puede: (a: Acceso, v: Verbo, p?: unknown, e?: unknown) => boolean;
  /**
   * Lo que hace cada acción, ya autorizada.
   *
   * Reciben también la **identidad**, porque `aceptarInvitacion` no tiene
   * acceso del que sacar el correo: el suyo sale del `id_token` y de ningún
   * otro sitio. Los demás manejadores la ignoran.
   */
  manejadores: Record<
    string,
    (payload: Record<string, unknown>, acceso: Acceso, identidad: Identidad | null) => unknown
  >;
  /** Para dejar constancia. Si lanza, se ignora: ver `despacharPeticion`. */
  registrar?: (evento: string, detalle: string) => void;
}

const respuestaError = (error: CodigoError): Respuesta => ({ ok: false, error });

/**
 * La cadena completa, de la solicitud a la respuesta.
 *
 * Nunca lanza: cualquier fallo sale como `{ ok: false, error }`. Una excepción
 * que se escapara dejaría que Apps Script respondiera con su propia página de
 * error, que además de inútil para el cliente enseña la traza.
 */
export function despacharPeticion(solicitud: Solicitud, deps: Dependencias): Respuesta {
  // El registro es lo menos importante de la cadena y no puede tumbar una
  // petición. Se envuelve en vez de confiar en que quien lo pase se porte
  // bien: `console.warn` no falla, pero un día alguien inyectará algo que
  // escribe en la hoja, y ese día sí.
  const anotar = (evento: string, detalle: string): void => {
    if (!deps.registrar) return;
    try {
      deps.registrar(evento, detalle);
    } catch {
      /* que un registro roto no cueste una respuesta */
    }
  };

  // 1 · El cuerpo.
  if (!solicitud || typeof solicitud !== 'object') return respuestaError('ERROR_PAYLOAD');

  const nombre = solicitud.accion;
  if (!esAccion(nombre)) {
    anotar('accion_desconocida', String(nombre));
    return respuestaError('ACCION_DESCONOCIDA');
  }
  const definicion = ACCIONES[nombre as string];

  const payload =
    solicitud.payload && typeof solicitud.payload === 'object' && !Array.isArray(solicitud.payload)
      ? (solicitud.payload as Record<string, unknown>)
      : {};

  // 2 · Identidad. `ping` se salta esto, y al saltárselo se salta también los
  //     dos pasos siguientes: no hay forma de tener verbo sin identidad.
  let acceso: Acceso | null = null;
  let identidad: Identidad | null = null;

  if (exigeToken(definicion)) {
    try {
      identidad = deps.verificarIdentidad(solicitud.idToken);
    } catch {
      anotar('token_rechazado', nombre as string);
      return respuestaError('TOKEN_INVALIDO');
    }
  }

  // 3 · Acceso. `aceptarInvitacion` se salta ESTE paso y solo este: llegó con
  //     identidad verificada y viene justo a conseguir el acceso que no tiene.
  if (exigeAcceso(definicion)) {
    if (!identidad) {
      // Imposible por construcción —una prueba lo fija—, pero el orden de la
      // cadena no puede depender de que nadie se equivoque editando la tabla.
      anotar('configuracion_incoherente', nombre as string);
      return respuestaError('TOKEN_INVALIDO');
    }
    try {
      acceso = deps.resolverAcceso(identidad.email);
    } catch {
      anotar('acceso_denegado', nombre as string);
      return respuestaError('ACCESO_DENEGADO');
    }

    // 4 · Permiso.
    if (definicion.verbo) {
      const pacienteId = definicion.campoPaciente ? payload[definicion.campoPaciente] : undefined;
      const especie = definicion.campoPaciente ? payload.especie : undefined;
      if (!deps.puede(acceso, definicion.verbo, pacienteId, especie)) {
        anotar('permiso_insuficiente', nombre as string);
        return respuestaError('PERMISO_INSUFICIENTE');
      }
    }
  }

  // 5 · Despacho.
  const manejador = deps.manejadores ? deps.manejadores[nombre as string] : undefined;
  if (typeof manejador !== 'function') {
    anotar('sin_manejador', nombre as string);
    return respuestaError('ACCION_DESCONOCIDA');
  }

  try {
    return { ok: true, data: manejador(payload, acceso as Acceso, identidad) };
  } catch (err) {
    const codigo = codigoDeExcepcion(err);
    anotar('fallo_manejador', (nombre as string) + ':' + codigo);
    return respuestaError(codigo);
  }
}

/**
 * Traduce una excepción a un código del contrato.
 *
 * Nunca devuelve el mensaje original: una traza de Apps Script puede llevar
 * nombres de función, identificadores de hoja y trozos de datos. Lo que sale es
 * una palabra; el detalle se queda en el registro de ejecuciones.
 */
export function codigoDeExcepcion(err: unknown): CodigoError {
  const mensaje = err && (err as Error).message ? String((err as Error).message) : '';

  // Los de invitación van primero: `INVITACION_DESTINATARIO_INVALIDO` no debe
  // caer en ninguna de las reglas de abajo por contener una subcadena suya.
  for (const codigo of CODIGOS_ERROR) {
    if (codigo.indexOf('INVITACION_') === 0 && mensaje.indexOf(codigo) !== -1) return codigo;
  }

  if (mensaje.indexOf('OCUPADO') !== -1 || mensaje.indexOf('Lock') !== -1) return 'ERROR_CERROJO';
  if (mensaje.indexOf('ACCESO_DENEGADO') !== -1) return 'ACCESO_DENEGADO';
  if (mensaje.indexOf('TOKEN_INVALIDO') !== -1) return 'TOKEN_INVALIDO';
  if (mensaje.indexOf('PERMISO') !== -1) return 'PERMISO_INSUFICIENTE';
  if (mensaje.indexOf('PAYLOAD') !== -1) return 'ERROR_PAYLOAD';
  return 'ERROR_DESPACHO';
}

/**
 * Lee el cuerpo de la petición.
 *
 * Llega como `text/plain` por costumbre prudente —E0-bis midió que
 * `application/json` también cruza—, así que el contenido es JSON de todas
 * formas y se lee igual.
 */
export function leerSolicitud(crudo: unknown): Solicitud | null {
  if (typeof crudo !== 'string' || crudo.length === 0) return null;
  try {
    const objeto = JSON.parse(crudo) as unknown;
    if (!objeto || typeof objeto !== 'object' || Array.isArray(objeto)) return null;
    return objeto as Solicitud;
  } catch {
    return null;
  }
}

/**
 * Traza anonimizada para `AUDITORIA`.
 *
 * Deja qué se tocó y cuántas filas, **nunca el contenido**. Una auditoría que
 * copia los datos que audita duplica el problema que intenta vigilar.
 */
export function trazaDeLote(mutaciones: readonly Mutacion[]): string {
  const cuenta: Record<string, number> = {};
  for (let i = 0; i < (mutaciones || []).length; i++) {
    const tabla = String((mutaciones[i] || {}).tabla || 'DESCONOCIDA');
    cuenta[tabla] = (cuenta[tabla] || 0) + 1;
  }
  const partes: string[] = [];
  const tablas = Object.keys(cuenta).sort();
  for (let j = 0; j < tablas.length; j++) partes.push(tablas[j] + ':' + cuenta[tablas[j]]);
  return partes.join(' ');
}

// ─────────────────────────────────────────────────────────────────────────────
// Sanitización OWASP anti-Formula Injection para Google Sheets
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Prefijos que Google Sheets (y hojas de cálculo al exportar) interpretan como
 * fórmula, directiva o prefijo de escape de texto.
 *
 *   · `=`, `+`, `-`, `@`, `|`, `\t`, `\r` — vectores clásicos OWASP CSV/Sheets
 *     Injection (también si llevan espacios o saltos de línea delante).
 *   · `'` (apóstrofo inicial) — en `Range.setValues()`, Google Sheets consume
 *     UN apóstrofo líder como marca interna de texto literal y no lo devuelve
 *     en `Range.getValues()`. Duplicarlo al escribir (`''Nota`) hace que Sheets
 *     consuma el primero y `getValues()` devuelva `'Nota` íntegro, mientras que
 *     `'+57 3001234567`, `'-2 kg` y `'=IMPORTDATA(...)` quedan neutralizados
 *     como texto plano y se leen de vuelta sin apóstrofo extra.
 */
const PATRON_PREFIJO_FORMULA = /^(?:[=+\-@'\t\r|]|\s+[=+\-@|])/;

export function necesitaEscapeFormula(valor: unknown): boolean {
  return typeof valor === 'string' && valor.length > 0 && PATRON_PREFIJO_FORMULA.test(valor);
}

/**
 * Neutraliza cualquier cadena susceptible de evaluarse como fórmula o perder su
 * apóstrofo inicial al pasar por `setValues()` / `appendRow()` de Sheets.
 */
export function sanitizarCeldaHoja(valor: unknown): unknown {
  if (valor === null || valor === undefined) return '';
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : '';
  if (typeof valor === 'boolean') return valor;
  if (typeof valor === 'string') {
    return necesitaEscapeFormula(valor) ? "'" + valor : valor;
  }
  const cadena = String(valor);
  return necesitaEscapeFormula(cadena) ? "'" + cadena : cadena;
}

/** Sanitiza todas las celdas de una fila antes de escribirla en la hoja. */
export function sanitizarFilaHoja(fila: readonly unknown[], tabla?: string, encabezados?: readonly string[]): unknown[] {
  const salida: unknown[] = [];
  for (let i = 0; i < (fila || []).length; i++) {
    const columna = encabezados && i < encabezados.length ? encabezados[i] : '';
    if (tabla && columna) {
      salida.push(prepararCeldaParaHoja(tabla, columna, fila[i]));
    } else {
      salida.push(sanitizarCeldaHoja(fila[i]));
    }
  }
  return salida;
}

/**
 * Columnas textuales propensas a autoconversión de fecha, hora o rango en
 * Google Sheets (`es_CO`) que deben guardarse como texto literal bajo formato
 * `General` (consumiendo un apóstrofo líder `'` sin dejar apóstrofos fantasma).
 */
export const COLUMNAS_TEXTO_LITERAL_HOJA: readonly string[] = [
  'rango_referencia',
  'fecha_nacimiento',
  'fecha',
  'proxima_dosis',
  'fecha_programada',
  'fecha_realizada',
  'proxima_fecha',
  'solicitada_en',
  'emitida_en',
  'vence_en',
  'autorizacion_fecha',
  'autorizacion_vence_en',
  'fecha_inicio',
  'fecha_fin',
  'fecha_limite',
  'fecha_evento',
  'hora',
  'documento_numero',
  'telefono_emergencia',
];

/**
 * Prepara una celda antes de `Range.setValues()` manteniendo `General` + OWASP:
 *   1. En `EXAMENES_RESULTADOS.valor`, todo número estricto (`14.4`, `"14,4"`)
 *      se convierte en `number` JS real para impedir la autoconversión regional
 *      a fecha en Sheets, mientras los textos cualitativos/razones conservan
 *      texto literal (`'1:160`, `'=...'`).
 *   2. En `COLUMNAS_TEXTO_LITERAL_HOJA`, antepone `'` cuando no inicia ya por
 *      prefijo OWASP (para que `"2026-04-14"`, `"<= 20"`, `"70 - 100"`, `"4-6"`
 *      se lean íntegros sin apóstrofo fantasma bajo formato `General`).
 */
export function prepararCeldaParaHoja(
  tabla: string,
  columna: string,
  valor: unknown,
): unknown {
  if (valor === null || valor === undefined) return '';

  if (tabla === 'EXAMENES_RESULTADOS' && columna === 'valor') {
    if (typeof valor === 'number') return Number.isFinite(valor) ? valor : '';
    if (typeof valor === 'string') {
      const t = valor.trim();
      if (/^-?\d+(?:[.,]\d+)?$/.test(t)) {
        const n = Number(t.replace(',', '.'));
        if (Number.isFinite(n)) return n;
      }
      if (necesitaEscapeFormula(valor)) return sanitizarCeldaHoja(valor);
      if (
        /^\d+:\d+(?::\d+)?$/.test(t) ||
        /^\d{1,4}[/-]\d{1,2}(?:[/-]\d{1,4})?$/.test(t)
      ) {
        return "'" + t;
      }
      return sanitizarCeldaHoja(valor);
    }
  }

  if (
    COLUMNAS_TEXTO_LITERAL_HOJA.indexOf(columna) !== -1 &&
    typeof valor === 'string' &&
    valor.length > 0
  ) {
    if (necesitaEscapeFormula(valor)) return sanitizarCeldaHoja(valor);
    return "'" + valor;
  }

  return sanitizarCeldaHoja(valor);
}

// ─────────────────────────────────────────────────────────────────────────────
// Auditoría con atribución real del actor y consentimiento Ley 1581 de 2012
// ─────────────────────────────────────────────────────────────────────────────

/** Versión vigente del aviso de tratamiento de datos sensibles (Ley 1581). */
export const VERSION_AVISO_DATOS = '2026-11-v1';

/** Extrae una etiqueta limpia de versión de aviso, sin permitir texto arbitrario. */
export function detalleConsentimientoDatos(
  payload: Record<string, unknown> | null | undefined,
  rolActor: string,
): string {
  const cruda = payload && typeof payload.versionAviso === 'string' ? payload.versionAviso.trim() : '';
  const version = /^[A-Za-z0-9._-]{1,24}$/.test(cruda) ? cruda : VERSION_AVISO_DATOS;
  const rol = String(rolActor || 'DESCONOCIDO').trim().toUpperCase();
  return 'rol=' + rol + ' aviso=' + version;
}

export interface EntradaAuditoria {
  id: string;
  momento: string;
  /** Correo verificado del actor real (`acceso.email` o `identidad.email`). */
  emailActor?: unknown;
  /** Respaldo solo para menú o disparadores donde no hay petición HTTP. */
  emailEjecutor?: unknown;
  accion: string;
  entidad?: string;
  entidadId?: string;
  resultado: string;
  detalle?: string;
}

/**
 * Construye una fila lista para `AUDITORIA` atribuyendo siempre al actor
 * autenticado cuando existe y aplicando `sanitizarFilaHoja`.
 */
export function construirFilaAuditoria(entrada: EntradaAuditoria): unknown[] {
  const actor = normalizarEmail(entrada.emailActor) || normalizarEmail(entrada.emailEjecutor) || '';
  const encabezados = encabezadosDe('AUDITORIA') ?? [
    'id',
    'momento',
    'email',
    'accion',
    'entidad',
    'entidad_id',
    'resultado',
    'detalle',
  ];
  const valores: Record<string, string> = {
    id: String(entrada.id || ''),
    momento: String(entrada.momento || ''),
    email: actor,
    accion: String(entrada.accion || ''),
    entidad: String(entrada.entidad || 'SISTEMA'),
    entidad_id: String(entrada.entidadId || ''),
    resultado: String(entrada.resultado || ''),
    detalle: String(entrada.detalle || ''),
  };
  const fila: unknown[] = [];
  for (let i = 0; i < encabezados.length; i++) {
    fila.push(valores[encabezados[i]] ?? '');
  }
  return sanitizarFilaHoja(fila);
}

// ─────────────────────────────────────────────────────────────────────────────
// `leerExpediente` · lectura unificada filtrada en servidor + `miAcceso`
// ─────────────────────────────────────────────────────────────────────────────

/** Las 16 pestañas clínicas y operativas cuyas filas cuelgan de `paciente_id`. */
export const TABLAS_CLINICAS_POR_PACIENTE: readonly string[] = [
  'PERFIL_HUMANO',
  'PERFIL_MASCOTA',
  'CITAS',
  'VACUNAS',
  'EXAMENES',
  'EXAMENES_RESULTADOS',
  'DOCUMENTOS',
  'MEDICAMENTOS',
  'DOSIS',
  'CONTROLES',
  'PESOS',
  'ORDENES',
  'RECORDATORIOS',
  'TAREAS',
  'SEGUIMIENTOS',
  'HISTORIAL',
];

/** Catálogos de referencia sin datos clínicos individuales. */
export const TABLAS_CATALOGO_EXPEDIENTE: readonly string[] = [
  'CATALOGO_VACUNAS',
  'DOMINIOS_AUTORIZADOS',
];

export interface ResumenFamiliaExpediente {
  familiaId: string;
  nombre: string;
}

export interface MiAccesoExpediente {
  email: string;
  rol: Acceso['rol'];
  alcanceTotal: boolean;
  pacientesPermitidos: string[];
  pacientePropio: string | null;
}

export interface RespuestaLeerExpediente {
  esquema: number;
  revision: number;
  familia: ResumenFamiliaExpediente;
  miAcceso: MiAccesoExpediente;
  tablas: Record<string, unknown[][]>;
}

/** Extrae solo `familiaId` y `nombre` de `CONFIG` (sin correos del titular ni sucesor). */
export function extraerResumenFamilia(
  filasConfig: readonly unknown[][],
  encabezados?: readonly string[],
): ResumenFamiliaExpediente {
  const cols = encabezados ?? encabezadosDe('CONFIG') ?? [];
  const iId = cols.indexOf('familia_id');
  const iNombre = cols.indexOf('nombre_familia');
  const primera = filasConfig && filasConfig.length > 0 ? filasConfig[0] || [] : [];
  return {
    familiaId: iId !== -1 && primera[iId] != null ? String(primera[iId]).trim() : '',
    nombre: iNombre !== -1 && primera[iNombre] != null ? String(primera[iNombre]).trim() : '',
  };
}

/** Proyección pública y segura del acceso resuelto para hidratar la interfaz. */
export function construirMiAcceso(acceso: Acceso): MiAccesoExpediente {
  return {
    email: acceso.email,
    rol: acceso.rol,
    alcanceTotal: acceso.alcanceTotal,
    pacientesPermitidos: acceso.pacientesPermitidos.slice(),
    pacientePropio: acceso.pacientePropio,
  };
}

/**
 * Filtra todas las pestañas de datos según el alcance real de quien consulta.
 *
 *   · `CONFIG`, `ACCESO` y `AUDITORIA` jamás salen en `tablas`.
 *   · `PACIENTES` solo incluye filas cuyo `id` satisface `alcanza(acceso, id)`.
 *   · Las 16 pestañas con `paciente_id` incluyen las filas de pacientes dentro
 *     del alcance **y** las filas de baja lógica (`borrado_en` con `paciente_id`
 *     vacío) cuyo `id` pertenezca a un registro ya alcanzado en esa pestaña,
 *     evitando que registros borrados resuciten en roles parciales sin revelar
 *     jamás identificadores ajenos.
 *   · Los catálogos se incluyen únicamente si `puede(acceso, 'VER_CATALOGOS')`.
 */
export function filtrarTablasPorAlcance(
  acceso: Acceso,
  leerTabla: (nombre: string) => readonly unknown[][],
): Record<string, unknown[][]> {
  const salida: Record<string, unknown[][]> = {};

  // 1 · PACIENTES
  const encPacientes = encabezadosDe('PACIENTES') ?? [];
  const colPacId = encPacientes.indexOf('id');
  const filasPacientes = leerTabla('PACIENTES') || [];
  const pacientesVisibles: unknown[][] = [];
  if (colPacId !== -1) {
    for (let i = 0; i < filasPacientes.length; i++) {
      const fila = filasPacientes[i] || [];
      const id = fila[colPacId] != null ? String(fila[colPacId]).trim() : '';
      if (id.length > 0 && alcanza(acceso, id)) pacientesVisibles.push(fila as unknown[]);
    }
  }
  salida.PACIENTES = pacientesVisibles;

  // 2 · Pestañas clínicas y operativas por `paciente_id`
  const tieneLecturaHistoria =
    acceso.rol === 'TITULAR' ||
    puede(acceso, 'LISTAR_PACIENTES');
  for (let t = 0; t < TABLAS_CLINICAS_POR_PACIENTE.length; t++) {
    const nombre = TABLAS_CLINICAS_POR_PACIENTE[t];
    if (!tieneLecturaHistoria) {
      salida[nombre] = [];
      continue;
    }
    const enc = encabezadosDe(nombre) ?? [];
    const iId = enc.indexOf('id');
    const iPac = enc.indexOf('paciente_id');
    const iBaja = enc.indexOf('borrado_en');
    const filas = leerTabla(nombre) || [];

    if (acceso.alcanceTotal) {
      salida[nombre] = filas.slice() as unknown[][];
      continue;
    }

    if (iPac === -1) {
      salida[nombre] = [];
      continue;
    }

    const idsAlcanzados: Record<string, true> = {};
    for (let i = 0; i < filas.length; i++) {
      const f = filas[i] || [];
      const pacId = f[iPac] != null ? String(f[iPac]).trim() : '';
      if (pacId.length > 0 && alcanza(acceso, pacId)) {
        const regId = iId !== -1 && f[iId] != null ? String(f[iId]).trim() : '';
        if (regId.length > 0) idsAlcanzados[regId] = true;
      }
    }

    const visibles: unknown[][] = [];
    for (let j = 0; j < filas.length; j++) {
      const f = filas[j] || [];
      const pacId = f[iPac] != null ? String(f[iPac]).trim() : '';
      if (pacId.length > 0) {
        if (alcanza(acceso, pacId)) visibles.push(f as unknown[]);
        continue;
      }
      // Baja lógica anexada solo con `{ id, borrado_en }` sobre un registro propio
      const regId = iId !== -1 && f[iId] != null ? String(f[iId]).trim() : '';
      const baja = iBaja !== -1 && f[iBaja] != null ? String(f[iBaja]).trim() : '';
      if (regId.length > 0 && baja.length > 0 && idsAlcanzados[regId]) {
        visibles.push(f as unknown[]);
      }
    }
    salida[nombre] = visibles;
  }

  // 3 · Catálogos de referencia
  const verCatalogos = puede(acceso, 'VER_CATALOGOS');
  for (let c = 0; c < TABLAS_CATALOGO_EXPEDIENTE.length; c++) {
    const cat = TABLAS_CATALOGO_EXPEDIENTE[c];
    salida[cat] = verCatalogos ? ((leerTabla(cat) || []).slice() as unknown[][]) : [];
  }

  return salida;
}

/** Construye la respuesta completa de `leerExpediente`. */
export function armarExpedienteLeido(
  acceso: Acceso,
  revision: number,
  leerTabla: (nombre: string) => readonly unknown[][],
): RespuestaLeerExpediente {
  return {
    esquema: VERSION_ESQUEMA,
    revision: revisionDesde(revision),
    familia: extraerResumenFamilia(leerTabla('CONFIG') || []),
    miAcceso: construirMiAcceso(acceso),
    tablas: filtrarTablasPorAlcance(acceso, leerTabla),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Fase 2 · Proxy soberano de documentos (binarios, magic bytes y anti-IDOR)
// ─────────────────────────────────────────────────────────────────────────────

/** Tope estricto de bytes originales por documento clínico (10 MB). */
export const MAX_DOCUMENTO_BYTES = 10 * 1024 * 1024;

/**
 * Tope de caracteres base64 comprobado ANTES de decodificar, protegiendo la
 * memoria de Apps Script frente a cuerpos desmesurados.
 */
export const MAX_BASE64_CARACTERES = Math.ceil((MAX_DOCUMENTO_BYTES * 4) / 3) + 4;

export const MIMES_DOCUMENTO_PERMITIDOS = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;
export type MimeDocumentoPermitido = (typeof MIMES_DOCUMENTO_PERMITIDOS)[number];

const EXTENSION_POR_MIME_DOCUMENTO: Record<MimeDocumentoPermitido, string> = {
  'application/pdf': '.pdf',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

export type MotivoRechazoDocumento =
  | 'BASE64_VACIO'
  | 'BASE64_DEMASIADO_GRANDE'
  | 'BASE64_MAL_FORMADO'
  | 'ARCHIVO_VACIO'
  | 'ARCHIVO_DEMASIADO_GRANDE'
  | 'MIME_NO_PERMITIDO'
  | 'MAGIC_BYTES_INVALIDOS'
  | 'MIME_NO_COINCIDE_CON_CONTENIDO';

/**
 * Valida longitud y alfabeto de la cadena base64 **antes** de reservar memoria
 * para decodificarla. Admite prefijo opcional `data:...;base64,`.
 */
export function limpiarBase64Documento(
  crudo: unknown,
): { ok: true; base64: string } | { ok: false; motivo: MotivoRechazoDocumento } {
  if (typeof crudo !== 'string') return { ok: false, motivo: 'BASE64_VACIO' };
  let limpio = crudo.trim();
  const coma = limpio.indexOf(';base64,');
  if (limpio.indexOf('data:') === 0 && coma !== -1) {
    limpio = limpio.slice(coma + 8).trim();
  }
  limpio = limpio.replace(/\s+/g, '');
  if (limpio.length === 0) return { ok: false, motivo: 'BASE64_VACIO' };
  if (limpio.length > MAX_BASE64_CARACTERES) {
    return { ok: false, motivo: 'BASE64_DEMASIADO_GRANDE' };
  }
  if (limpio.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(limpio)) {
    return { ok: false, motivo: 'BASE64_MAL_FORMADO' };
  }
  // Estimación exacta de bytes antes de decodificar
  const relleno = limpio.endsWith('==') ? 2 : limpio.endsWith('=') ? 1 : 0;
  const bytesEstimados = (limpio.length * 3) / 4 - relleno;
  if (bytesEstimados <= 0) return { ok: false, motivo: 'ARCHIVO_VACIO' };
  if (bytesEstimados > MAX_DOCUMENTO_BYTES) {
    return { ok: false, motivo: 'BASE64_DEMASIADO_GRANDE' };
  }
  return { ok: true, base64: limpio };
}

/**
 * Inspecciona la cabecera real (*magic bytes*) de los bytes ya decodificados.
 *
 * Normaliza cada byte con `((b % 256) + 256) % 256` porque `Utilities.base64Decode`
 * en Apps Script devuelve bytes con signo (−128..127), mientras que `Uint8Array`
 * en navegador o Node entrega enteros sin signo (0..255).
 */
export function detectarMimePorMagicBytes(
  bytes: ArrayLike<number> | null | undefined,
): MimeDocumentoPermitido | null {
  if (!bytes || bytes.length < 3) return null;
  const u8 = (i: number): number => ((Number(bytes[i]) % 256) + 256) % 256;

  // PDF: "%PDF-" (25 50 44 46 2D)
  if (
    bytes.length >= 5 &&
    u8(0) === 0x25 &&
    u8(1) === 0x50 &&
    u8(2) === 0x44 &&
    u8(3) === 0x46 &&
    u8(4) === 0x2d
  ) {
    return 'application/pdf';
  }

  // JPEG: FF D8 FF
  if (u8(0) === 0xff && u8(1) === 0xd8 && u8(2) === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    u8(0) === 0x89 &&
    u8(1) === 0x50 &&
    u8(2) === 0x4e &&
    u8(3) === 0x47 &&
    u8(4) === 0x0d &&
    u8(5) === 0x0a &&
    u8(6) === 0x1a &&
    u8(7) === 0x0a
  ) {
    return 'image/png';
  }

  // WEBP: "RIFF" (52 49 46 46) + tamaño (4 bytes) + "WEBP" (57 45 42 50)
  if (
    bytes.length >= 12 &&
    u8(0) === 0x52 &&
    u8(1) === 0x49 &&
    u8(2) === 0x46 &&
    u8(3) === 0x46 &&
    u8(8) === 0x57 &&
    u8(9) === 0x45 &&
    u8(10) === 0x42 &&
    u8(11) === 0x50
  ) {
    return 'image/webp';
  }

  return null;
}

/**
 * Valida tamaño real decodificado, lista blanca de MIME y correspondencia
 * estricta entre el MIME declarado y los *magic bytes* reales del archivo.
 */
export function validarBinarioDocumento(
  bytes: ArrayLike<number> | null | undefined,
  mimeDeclarado: unknown,
):
  | { ok: true; mime: MimeDocumentoPermitido; tamanoBytes: number }
  | { ok: false; motivo: MotivoRechazoDocumento } {
  if (!bytes || bytes.length === 0) return { ok: false, motivo: 'ARCHIVO_VACIO' };
  if (bytes.length > MAX_DOCUMENTO_BYTES) {
    return { ok: false, motivo: 'ARCHIVO_DEMASIADO_GRANDE' };
  }

  const mime = typeof mimeDeclarado === 'string' ? mimeDeclarado.trim().toLowerCase() : '';
  if ((MIMES_DOCUMENTO_PERMITIDOS as readonly string[]).indexOf(mime) === -1) {
    return { ok: false, motivo: 'MIME_NO_PERMITIDO' };
  }

  const detectado = detectarMimePorMagicBytes(bytes);
  if (!detectado) return { ok: false, motivo: 'MAGIC_BYTES_INVALIDOS' };
  if (detectado !== mime) return { ok: false, motivo: 'MIME_NO_COINCIDE_CON_CONTENIDO' };

  return { ok: true, mime: detectado, tamanoBytes: bytes.length };
}

/**
 * Normaliza el nombre del archivo: conserva solo el basename, elimina rutas
 * relativas (`../`), caracteres de control y separadores peligrosos, acota la
 * longitud a ≤120 caracteres y asegura una extensión coherente con el MIME.
 */
export function sanitizarNombreArchivoDocumento(
  nombreCrudo: unknown,
  mime: MimeDocumentoPermitido,
): string {
  const crudo = typeof nombreCrudo === 'string' ? nombreCrudo : '';
  const partesRuta = crudo.split(/[\\/]+/);
  let base = partesRuta.length > 0 ? partesRuta[partesRuta.length - 1] : '';

  base = base
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\.\.+/g, '_')
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '');

  const extCanonica = EXTENSION_POR_MIME_DOCUMENTO[mime] || '.pdf';
  // Retirar extensión previa conocida para no duplicarla ni dejar `.exe.pdf`
  const sinExt = base.replace(/\.(?:pdf|jpe?g|png|webp)$/i, '').replace(/\.[A-Za-z0-9]{1,8}$/, '');
  const troncoLimpio = (sinExt.trim().replace(/^[._-]+|[._-]+$/g, '') || 'documento').slice(
    0,
    120 - extCanonica.length,
  );
  return troncoLimpio + extCanonica;
}

/** Limpia un nombre de subcarpeta para Drive sin comillas ni barras. */
export function sanitizarSegmentoCarpetaDrive(segmento: unknown, respaldo: string): string {
  const crudo = typeof segmento === 'string' ? segmento : '';
  const limpio = crudo
    .replace(/[\u0000-\u001f\u007f'\\/<>:"|?*]/g, '_')
    .replace(/\.\.+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  return limpio.length > 0 ? limpio : respaldo;
}

export interface DocumentoAutorizado {
  idDocumento: string;
  pacienteId: string;
  archivoDriveId: string;
  nombreArchivo: string;
  mime: string;
}

export type ResultadoDocumentoAutorizado =
  | { ok: true; documento: DocumentoAutorizado }
  | { ok: false; error: 'ERROR_PAYLOAD' | 'PERMISO_INSUFICIENTE' };

/**
 * Defensa anti-IDOR obligatoria para `descargarDocumento`.
 *
 * Jamás se descarga un `fileId` suelto enviado por el cliente: primero se
 * colapsa la tabla `DOCUMENTOS` respetando bajas lógicas (`borrado_en`), se
 * exige que el `idDocumento` exista y conserve `archivo_drive_id`, que coincida
 * con `archivoDriveId` / `pacienteId` si el payload los trajo, y que el
 * `paciente_id` **de la hoja** esté autorizado por `alcanza()` y `puede()`.
 */
export function resolverDocumentoAutorizado(
  acceso: Acceso,
  peticion: Record<string, unknown> | null | undefined,
  filasDocumentos: readonly unknown[][],
  encabezadosDocumentos?: readonly string[],
): ResultadoDocumentoAutorizado {
  const carga = peticion || {};
  const docIdPedido = typeof carga.idDocumento === 'string' ? carga.idDocumento.trim() : '';
  if (docIdPedido.length === 0) return { ok: false, error: 'ERROR_PAYLOAD' };

  const driveIdPedido =
    typeof carga.archivoDriveId === 'string' ? carga.archivoDriveId.trim() : '';
  const pacienteIdPedido =
    typeof carga.pacienteId === 'string' ? carga.pacienteId.trim() : '';

  const cols = encabezadosDocumentos ?? encabezadosDe('DOCUMENTOS') ?? [];
  const iId = cols.indexOf('id');
  const iPac = cols.indexOf('paciente_id');
  const iTitulo = cols.indexOf('titulo');
  const iDriveId = cols.indexOf('archivo_drive_id');
  const iMime = cols.indexOf('mime');
  const iBaja = cols.indexOf('borrado_en');
  if (iId === -1 || iPac === -1 || iDriveId === -1) {
    return { ok: false, error: 'ERROR_PAYLOAD' };
  }

  // Colapso en orden: `aplicar()` solo anexa, y una fila con `borrado_en` da de baja.
  const vivos: Record<string, DocumentoAutorizado | null> = {};
  for (let i = 0; i < (filasDocumentos || []).length; i++) {
    const f = filasDocumentos[i] || [];
    const id = f[iId] != null ? String(f[iId]).trim() : '';
    if (!id) continue;

    if (iBaja !== -1 && f[iBaja] != null && String(f[iBaja]).trim().length > 0) {
      vivos[id] = null;
      continue;
    }

    const previo = vivos[id] || null;
    const pac = f[iPac] != null ? String(f[iPac]).trim() : '';
    const driveId = f[iDriveId] != null ? String(f[iDriveId]).trim() : '';
    const titulo = iTitulo !== -1 && f[iTitulo] != null ? String(f[iTitulo]).trim() : '';
    const mime = iMime !== -1 && f[iMime] != null ? String(f[iMime]).trim() : '';

    vivos[id] = {
      idDocumento: id,
      pacienteId: pac || (previo ? previo.pacienteId : ''),
      archivoDriveId: driveId || (previo ? previo.archivoDriveId : ''),
      nombreArchivo: titulo || (previo ? previo.nombreArchivo : 'documento'),
      mime: mime || (previo ? previo.mime : 'application/pdf'),
    };
  }

  const encontrado = Object.prototype.hasOwnProperty.call(vivos, docIdPedido)
    ? vivos[docIdPedido]
    : null;
  if (!encontrado || !encontrado.archivoDriveId || !encontrado.pacienteId) {
    return { ok: false, error: 'ERROR_PAYLOAD' };
  }

  // Si el cliente envió además pacienteId o archivoDriveId, deben cuadrar con la hoja:
  // impide cruzar un `idDocumento` propio con el `archivoDriveId` de otro paciente.
  if (driveIdPedido.length > 0 && driveIdPedido !== encontrado.archivoDriveId) {
    return { ok: false, error: 'PERMISO_INSUFICIENTE' };
  }
  if (pacienteIdPedido.length > 0 && pacienteIdPedido !== encontrado.pacienteId) {
    return { ok: false, error: 'PERMISO_INSUFICIENTE' };
  }

  if (
    !alcanza(acceso, encontrado.pacienteId) ||
    !puede(acceso, 'LEER_DOCUMENTO', encontrado.pacienteId)
  ) {
    return { ok: false, error: 'PERMISO_INSUFICIENTE' };
  }

  return { ok: true, documento: encontrado };
}

// ─────────────────────────────────────────────────────────────────────────────
// Fase 2 · Eventos de citas en el Google Calendar del titular (no bloqueante)
// ─────────────────────────────────────────────────────────────────────────────

export const ZONA_HORARIA_POR_DEFECTO = 'America/Bogota';

export interface RecursoEventoCalendario {
  citaId: string;
  pacienteId: string;
  eventoIdExistente: string | null;
  cuerpo: {
    summary: string;
    location?: string;
    description: string;
    start: { dateTime: string; timeZone: string };
    end: { dateTime: string; timeZone: string };
    reminders: {
      useDefault: boolean;
      overrides: Array<{ method: 'popup'; minutes: number }>;
    };
  };
}

/**
 * Valida y construye el recurso de evento para `Calendar.Events` del titular.
 * Usa hora local explícita (`YYYY-MM-DDTHH:mm:00`) con `timeZone` para no
 * desplazar citas por diferencias de huso horario entre servidor y navegador.
 */
export function prepararEventoCalendarioCita(
  payload: Record<string, unknown> | null | undefined,
): { ok: true; evento: RecursoEventoCalendario } | { ok: false; error: 'ERROR_PAYLOAD' } {
  const p = payload || {};
  const limpiarTexto = (v: unknown, max: number): string =>
    (typeof v === 'string' ? v : '')
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
      .trim()
      .slice(0, max);

  const citaId = limpiarTexto(p.citaId, 80);
  const pacienteId = limpiarTexto(p.pacienteId, 80);
  if (!citaId || !pacienteId) return { ok: false, error: 'ERROR_PAYLOAD' };

  // Acepta `fecha` (`YYYY-MM-DD`) + `hora` (`HH:mm`), o `programadaEn` (`YYYY-MM-DDTHH:mm`)
  let fecha = limpiarTexto(p.fecha, 10);
  let hora = limpiarTexto(p.hora, 5);
  const programadaEn = limpiarTexto(p.programadaEn, 25);
  if ((!fecha || !hora) && programadaEn.indexOf('T') !== -1) {
    const trozos = programadaEn.split('T');
    if (!fecha) fecha = trozos[0].slice(0, 10);
    if (!hora) hora = trozos[1].slice(0, 5);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return { ok: false, error: 'ERROR_PAYLOAD' };
  if (!/^\d{2}:\d{2}$/.test(hora)) hora = '09:00';

  const [anio, mes, dia] = fecha.split('-').map(Number);
  const [hh, mm] = hora.split(':').map(Number);
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31 || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return { ok: false, error: 'ERROR_PAYLOAD' };
  }

  const duracionCruda = Number(p.duracionMinutos);
  const duracion =
    Number.isFinite(duracionCruda) && duracionCruda >= 10 && duracionCruda <= 240
      ? Math.floor(duracionCruda)
      : 30;

  const inicioUtc = Date.UTC(anio, mes - 1, dia, hh, mm, 0);
  const finUtc = new Date(inicioUtc + duracion * 60 * 1000);
  const dos = (n: number): string => (n < 10 ? '0' + String(n) : String(n));
  const inicioLocal = `${anio}-${dos(mes)}-${dos(dia)}T${dos(hh)}:${dos(mm)}:00`;
  const finLocal =
    `${finUtc.getUTCFullYear()}-${dos(finUtc.getUTCMonth() + 1)}-${dos(finUtc.getUTCDate())}` +
    `T${dos(finUtc.getUTCHours())}:${dos(finUtc.getUTCMinutes())}:00`;

  const zonaCruda = limpiarTexto(p.zonaHoraria, 60);
  const zonaHoraria = /^[A-Za-z_]+\/[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+)?$/.test(zonaCruda)
    ? zonaCruda
    : ZONA_HORARIA_POR_DEFECTO;

  const especialidad = limpiarTexto(p.especialidad, 80) || 'Consulta';
  const nombrePaciente = limpiarTexto(p.nombrePaciente, 80) || 'Familiar';
  const profesional = limpiarTexto(p.profesional, 100);
  const lugar = limpiarTexto(p.institucion, 160);
  const consultorio = limpiarTexto(p.consultorio, 80);
  const direccion = limpiarTexto(p.direccion, 160);
  const cups = limpiarTexto(p.cups, 32);
  const motivo = limpiarTexto(p.motivo, 240);
  const notas = limpiarTexto(p.notas, 400);
  const eventoIdExistente = limpiarTexto(p.eventoIdExistente, 128) || null;

  const lugarMin = lugar.toLowerCase();
  const partesLugar: string[] = [];
  if (lugar) partesLugar.push(lugar);
  if (direccion && !lugarMin.includes(direccion.toLowerCase())) {
    partesLugar.push(direccion);
  }
  if (consultorio && !lugarMin.includes(consultorio.toLowerCase())) {
    const etiquetaCons = /^(?:consultorio|sala|m[oó]dulo|torre|oficina)\b/i.test(consultorio)
      ? consultorio
      : 'Consultorio ' + consultorio;
    partesLugar.push(etiquetaCons);
  }
  const ubicacion = partesLugar.join(' · ');

  const lineas = [
    'Paciente: ' + nombrePaciente,
    profesional ? 'Profesional: ' + profesional : '',
    'Especialidad: ' + especialidad,
    consultorio ? 'Consultorio: ' + consultorio : '',
    direccion ? 'Dirección: ' + direccion : '',
    cups ? 'CUPS: ' + cups : '',
    motivo ? 'Motivo: ' + motivo : '',
    notas ? 'Indicaciones: ' + notas : '',
    'Registrado desde Paté · Salud Familiar',
  ].filter(Boolean);

  const cuerpo: RecursoEventoCalendario['cuerpo'] = {
    summary: 'Cita médica · ' + especialidad + ' · ' + nombrePaciente,
    description: lineas.join('\n'),
    start: { dateTime: inicioLocal, timeZone: zonaHoraria },
    end: { dateTime: finLocal, timeZone: zonaHoraria },
    reminders: {
      useDefault: false,
      overrides: [
        { method: 'popup', minutes: 1440 },
        { method: 'popup', minutes: 120 },
      ],
    },
  };
  if (ubicacion) cuerpo.location = ubicacion;

  return {
    ok: true,
    evento: {
      citaId,
      pacienteId,
      eventoIdExistente,
      cuerpo,
    },
  };
}
