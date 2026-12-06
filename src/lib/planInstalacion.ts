/**
 * Plan de instalación — Paté · Salud Familiar (Bloque E, E2)
 * ════════════════════════════════════════════════════════════════════════════
 *
 * QUÉ ES ESTO Y QUÉ NO
 * ────────────────────
 * Aquí viven las **decisiones** de la instalación: qué pestañas faltan, qué
 * carpetas hay que crear, qué disparadores borrar antes de crear cuáles, y qué
 * filas siembran los catálogos. Todo puro, todo probable sin abrir un navegador.
 *
 * Lo que NO vive aquí son las llamadas a Google. Esas están en
 * `apps-script/plantilla/Instalador.gs` y solo las puede comprobar una
 * ejecución real; de ahí que E2 tenga también una validación manual.
 *
 * Este fichero se **genera** a `Instalacion.gs` igual que el esquema, así que
 * el instalador ejecuta exactamente las funciones que estas pruebas verifican,
 * no una segunda versión escrita a mano que se parezca.
 *
 * LA IDEMPOTENCIA NO ES UN ADORNO
 * ───────────────────────────────
 * `instalar()` se va a ejecutar más de una vez: para completar una instalación
 * a medias, para migrar de versión de esquema, o sencillamente porque alguien
 * pulsa dos veces. Un instalador que añade un disparador por invocación agota
 * los 20 de cuota sin decir nada, y el síntoma aparece semanas después cuando
 * algo deja de programarse.
 *
 * Por eso el plan de disparadores es «borrar los míos y crearlos todos», nunca
 * «crear los que falten»: comparar disparadores existentes con los deseados es
 * más frágil que rehacerlos, y rehacerlos cuesta milisegundos.
 */

import { PESTANAS } from './esquemaHoja';
import { normalizarEmail } from './autenticacion';

// ─────────────────────────────────────────────────────────────────────────────
// Pestañas
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Las pestañas que hay que crear, dadas las que ya existen.
 *
 * Devuelve nombres en el orden del esquema, no en el de la hoja: una
 * instalación a medias se completa dejando las pestañas en su sitio, no al
 * final.
 */
export function pestanasQueFaltan(existentes: readonly string[]): string[] {
  const hay = new Set(existentes ?? []);
  return PESTANAS.filter((p) => !hay.has(p.nombre)).map((p) => p.nombre);
}

/** Los encabezados de una pestaña, o `null` si no está en el esquema. */
export function encabezadosDe(nombre: string): string[] | null {
  const p = PESTANAS.filter((x) => x.nombre === nombre)[0];
  return p ? p.encabezados.slice() : null;
}

/**
 * Qué hacer con la fila de encabezados de una pestaña que YA existe (E10).
 *
 * `instalar()` solo crea las pestañas que faltan, así que una hoja instalada
 * con el esquema v1 conserva sus encabezados para siempre. Cuando el esquema
 * crece, esa hoja sigue funcionando —los datos se leen y se escriben por la
 * posición que fija el esquema— pero **las etiquetas mienten**: el titular abre
 * su expediente y ve columnas sin nombre al final, o peor, nombres que ya no
 * corresponden.
 *
 * Que la hoja se pueda leer a simple vista es media razón de que sea una hoja
 * de cálculo. Un encabezado desactualizado se la come.
 *
 * QUÉ SE REPARA Y QUÉ NO
 * ──────────────────────
 * Se reescribe la fila 1 **solo si el esquema es una extensión por el final de
 * lo que hay**. Si los encabezados existentes divergen en cualquier posición,
 * NO se toca nada y se avisa: eso no es una hoja vieja, es una hoja que alguien
 * editó a mano, y reescribir su fila 1 renombraría columnas con datos dentro
 * sin moverlos.
 */
export type VeredictoEncabezados =
  | { accion: 'NADA' }
  | { accion: 'REESCRIBIR'; encabezados: string[]; columnasNuevas: string[] }
  | { accion: 'DIVERGEN'; posicion: number; esperado: string; encontrado: string };

export function repararEncabezados(
  nombre: string,
  actuales: readonly unknown[],
): VeredictoEncabezados {
  const esperados = encabezadosDe(nombre);
  if (!esperados) return { accion: 'NADA' };

  const hay = (actuales ?? []).map((c) => String(c ?? '').trim()).filter((c) => c.length > 0);

  for (let i = 0; i < hay.length; i++) {
    if (i >= esperados.length || hay[i] !== esperados[i]) {
      return {
        accion: 'DIVERGEN',
        posicion: i + 1,
        esperado: i < esperados.length ? esperados[i] : '(ninguna)',
        encontrado: hay[i],
      };
    }
  }

  if (hay.length === esperados.length) return { accion: 'NADA' };

  return {
    accion: 'REESCRIBIR',
    encabezados: esperados.slice(),
    columnasNuevas: esperados.slice(hay.length),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Árbol de Drive
// ─────────────────────────────────────────────────────────────────────────────

/** Carpeta raíz en el Drive del titular. */
export const CARPETA_RAIZ = 'Paté · Salud Familiar';

/**
 * Las tres subcarpetas.
 *
 * `Temporal` es la única que acumula sin que nadie la mire, así que nace con
 * una regla escrita: lo que entre ahí lo borra el mantenimiento diario. Una
 * carpeta temporal sin política de vaciado en una aplicación clínica es un
 * sitio donde se quedan documentos de pacientes para siempre.
 */
export const SUBCARPETAS = ['Documentos', 'Respaldos', 'Temporal'] as const;

/** Días que sobrevive un fichero en `Temporal` antes de que el aseo lo retire. */
export const DIAS_RETENCION_TEMPORAL = 7;

/** Las que hay que crear, dadas las que ya existen. Respeta el orden. */
export function carpetasQueFaltan(existentes: readonly string[]): string[] {
  const hay = new Set(existentes ?? []);
  return SUBCARPETAS.filter((c) => !hay.has(c));
}

// ─────────────────────────────────────────────────────────────────────────────
// Disparadores
// ─────────────────────────────────────────────────────────────────────────────

export type TipoDisparador = 'ALAPERTURA' | 'DIARIO' | 'HORARIO';

export interface EspecificacionDisparador {
  /** Función que ejecuta. Es además su identidad: no hay dos con la misma. */
  funcion: string;
  tipo: TipoDisparador;
  /** Hora local a la que corre un disparador diario. */
  hora?: number;
  /** Para qué está, en una línea. */
  motivo: string;
}

/**
 * Los tres disparadores del backend.
 *
 * Tres, no veinte: la cuota son 20 por script y un disparador por cada orden
 * médica los agotaría en una familia activa. Las tareas concretas viven en la
 * pestaña `SEGUIMIENTOS` y las consume el disparador diario.
 */
export const DISPARADORES: readonly EspecificacionDisparador[] = [
  {
    funcion: 'registrarApertura',
    tipo: 'ALAPERTURA',
    motivo:
      'Deja constancia en AUDITORIA de cada apertura de la hoja. Es además la ' +
      'forma rápida de comprobar que un disparador instalado de verdad se ejecuta.',
  },
  {
    funcion: 'tareaDiaria',
    tipo: 'DIARIO',
    hora: 6,
    motivo:
      'Seguimientos vencidos, alertas de vacunas y aseo de la carpeta Temporal. ' +
      'A las 6 para que lo del día esté listo antes de que nadie abra la app.',
  },
  {
    funcion: 'tareaHoraria',
    tipo: 'HORARIO',
    motivo:
      'Escaneo de correo entrante. Hasta E11 no hace nada: el manifiesto no ' +
      'declara ámbito de Gmail a propósito.',
  },
];

/**
 * El `onOpen` simple NO se instala.
 *
 * `Instalador.gs` ya define un `onOpen` que Apps Script ejecuta solo, sin
 * disparador y sin autorización. Añadir encima un disparador instalable sobre
 * la misma función haría que el menú se construyera dos veces en cada apertura.
 * Por eso el disparador de apertura apunta a `registrarApertura`, que hace otra
 * cosa.
 */
export const FUNCION_MENU_SIMPLE = 'onOpen';

export interface PlanDisparadores {
  /** Los nuestros que hay ahora mismo. Se borran antes de crear. */
  aBorrar: string[];
  /** Los que se crean después. Siempre todos. */
  aCrear: EspecificacionDisparador[];
  /** Los que había y no son nuestros. Se dejan en paz. */
  ajenos: string[];
}

/**
 * Qué hacer con los disparadores, dado lo que ya hay.
 *
 * @param existentes Nombres de función de los disparadores del proyecto.
 */
export function planDeDisparadores(existentes: readonly string[]): PlanDisparadores {
  const nuestros = new Set(DISPARADORES.map((d) => d.funcion));
  const hay = existentes ?? [];

  return {
    // Se borran TODAS las apariciones, no una: si una instalación anterior
    // duplicó uno, esta pasada lo deja en uno.
    aBorrar: hay.filter((f) => nuestros.has(f)),
    aCrear: [...DISPARADORES],
    // Un disparador que no reconocemos lo puso alguien por su cuenta. Borrarlo
    // sería tomar una decisión sobre el proyecto de otra persona.
    ajenos: hay.filter((f) => !nuestros.has(f)),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Semillas
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Dominios de confianza para la automatización de correo.
 *
 * Son los más comunes en Colombia y el titular los ajusta desde la aplicación.
 * Sembrarlos no autoriza nada por sí solo: `DOMINIOS_AUTORIZADOS` decide de
 * quién se acepta un mensaje, y un mensaje aceptado sigue pasando por la
 * bandeja de candidatos antes de tocar el expediente.
 */
export const SEMILLA_DOMINIOS: ReadonlyArray<readonly [string, string]> = [
  ['sura.com.co', 'EPS Sura'],
  ['colsanitas.com', 'Colsanitas'],
  ['compensar.com', 'Compensar'],
  ['famisanar.com.co', 'Famisanar'],
  ['nuevaeps.com.co', 'Nueva EPS'],
  ['salud-total.com.co', 'Salud Total'],
  ['sanitas.es', 'Sanitas'],
  ['colmedica.com', 'Colmédica'],
  ['synlab.co', 'Laboratorio Synlab'],
  ['labcolsanitas.com', 'Laboratorio Colsanitas'],
];

/**
 * Catálogo de vacunas caninas y felinas.
 *
 * Es una referencia para no escribir el nombre a mano cada vez, **no una pauta
 * clínica**: los meses son los de uso corriente y el veterinario manda. Por eso
 * ninguna fila dice «obligatoria» sin más: la columna existe, pero el criterio
 * es del profesional, no del catálogo.
 */
export const SEMILLA_CATALOGO_VACUNAS: ReadonlyArray<
  readonly [string, string, number, number, string]
> = [
  ['PERRO', 'Parvovirus', 2, 12, 'Refuerzo anual habitual'],
  ['PERRO', 'Moquillo', 2, 12, 'Suele ir en la polivalente'],
  ['PERRO', 'Hepatitis infecciosa', 2, 12, 'Suele ir en la polivalente'],
  ['PERRO', 'Leptospirosis', 3, 12, 'Refuerzo anual habitual'],
  ['PERRO', 'Rabia', 3, 12, 'Obligatoria en la mayoría de municipios'],
  ['PERRO', 'Tos de las perreras', 3, 12, 'Recomendada si convive con otros perros'],
  ['GATO', 'Panleucopenia', 2, 12, 'Suele ir en la trivalente'],
  ['GATO', 'Calicivirus', 2, 12, 'Suele ir en la trivalente'],
  ['GATO', 'Rinotraqueítis', 2, 12, 'Suele ir en la trivalente'],
  ['GATO', 'Leucemia felina', 3, 12, 'Recomendada si sale al exterior'],
  ['GATO', 'Rabia', 3, 12, 'Obligatoria en la mayoría de municipios'],
];

/** Una fila de `DOMINIOS_AUTORIZADOS` lista para escribir. */
export function filasDominios(ahora: string): string[][] {
  return SEMILLA_DOMINIOS.map((d, i) => [
    `dom-semilla-${i + 1}`,
    d[0],
    d[1],
    'SI',
    ahora,
    ahora,
    '',
  ]);
}

/** Una fila de `CATALOGO_VACUNAS` lista para escribir. */
export function filasCatalogoVacunas(): string[][] {
  return SEMILLA_CATALOGO_VACUNAS.map((v, i) => [
    `vac-semilla-${i + 1}`,
    v[0],
    v[1],
    String(v[2]),
    String(v[3]),
    'NO',
    v[4],
  ]);
}

// ─────────────────────────────────────────────────────────────────────────────
// Propiedades del script
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Identificador de la hoja, guardado durante la instalación.
 *
 * En una ejecución de Web App no hay documento activo, así que
 * `getActiveSpreadsheet()` devuelve null y el router no sabría a qué hoja
 * hablar. La instalación es el único momento en que se puede capturar.
 */
export const CLAVE_ID_HOJA = 'ID_HOJA';

/** Cliente OAuth contra el que se valida el `aud` de cada `id_token`. */
export const CLAVE_CLIENTE_OAUTH = 'OAUTH_CLIENT_ID';

// `CLAVE_VERSION_ACCESO` la declara `acceso.ts` (E4), que es quien la usa y
// quien la incrementa. Aquí solo estorbaría: dos `var` con el mismo nombre en
// dos ficheros de Apps Script no dan error, gana el último cargado, y un
// cambio en el perdedor se ignora sin decir nada.

/** Límite de una ejecución de Apps Script, en milisegundos. */
export const LIMITE_EJECUCION_MS = 6 * 60 * 1000;

/**
 * A partir de aquí, la instalación va demasiado apretada.
 *
 * No es el límite: es el punto en el que conviene partirla en fases antes de
 * que una familia con más datos se lo encuentre de golpe.
 */
export const UMBRAL_ALERTA_MS = 180 * 1000;

export type VeredictoDuracion = 'HOLGADO' | 'ACEPTABLE' | 'PARTIR';

/** Qué decir del tiempo que tardó una instalación. */
export function veredictoDuracion(ms: number): VeredictoDuracion {
  if (ms < 60_000) return 'HOLGADO';
  if (ms < UMBRAL_ALERTA_MS) return 'ACEPTABLE';
  return 'PARTIR';
}

// ─────────────────────────────────────────────────────────────────────────────
// Bloque M · alta de una familia nueva sin pasos técnicos
// ─────────────────────────────────────────────────────────────────────────────

/**
 * La aplicación de la que esta plantilla es el backend.
 *
 * No es una credencial ni es distinta por familia: es la misma PWA para todos,
 * y es a donde llevan los enlaces de invitación y de conexión. De ella se lee
 * el Client ID (ver `esClienteOAuthValido`), que así no viaja en la plantilla.
 */
export const URL_APP_PATE = 'https://pate-salud-familiar.vercel.app';

/** La ruta pública de la PWA que dice con qué Client ID se identifica. */
export const RUTA_CONFIGURACION_PUBLICA = '/api/configuracion';

/** El formato de un Client ID de OAuth de Google, sin ningún valor concreto. */
export function esClienteOAuthValido(valor: unknown): boolean {
  return typeof valor === 'string' && /^\d{6,}-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(valor.trim());
}

/**
 * Lee la respuesta de `/api/configuracion` y devuelve el Client ID solo si es
 * de Paté y tiene la forma de uno. Cualquier otra cosa es `null`: un backend
 * sin audiencia falla cerrado, que es lo que tiene que pasar.
 */
export function clienteDeConfiguracion(cuerpo: unknown): string | null {
  let datos: unknown = cuerpo;
  if (typeof cuerpo === 'string') {
    try {
      datos = JSON.parse(cuerpo);
    } catch (e) {
      return null;
    }
  }
  const d = (datos || {}) as { app?: unknown; clientId?: unknown };
  if (d.app !== 'pate' || !esClienteOAuthValido(d.clientId)) return null;
  return String(d.clientId).trim();
}

/** El enlace que abre la PWA ya conectada a esta hoja (`?hoja=`, Bloque L). */
export function enlaceDeConexion(urlApp: string, urlBackend: string): string {
  return urlApp.replace(/\/+$/, '') + '/?hoja=' + encodeURIComponent(urlBackend);
}

/** Texto seguro para meterlo en HTML. */
export function escaparHtml(texto: unknown): string {
  return String(texto == null ? '' : texto)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const ESTILO_DIALOGO =
  'body{font-family:Arial,sans-serif;color:#0f172a;font-size:14px;line-height:1.55;margin:0}' +
  'ol{padding-left:20px}li{margin:7px 0}code{background:#f1f5f9;padding:1px 5px;border-radius:4px}' +
  '.boton{display:inline-block;background:#0f766e;color:#fff;font-weight:bold;padding:10px 16px;' +
  'border-radius:10px;text-decoration:none;margin:8px 0;border:0;cursor:pointer;font-size:14px}' +
  '.secundario{background:#fff;color:#0f766e;border:1px solid #0f766e}.nota{color:#334155;font-size:13px}' +
  '.alerta{background:#fffbeb;border:1px solid #f59e0b;border-radius:10px;padding:10px 12px;margin:10px 0;font-size:13px;color:#78350f}' +
  '.peligro{background:#fef2f2;border:1px solid #ef4444;border-radius:10px;padding:10px 12px;margin:10px 0;font-size:13px;color:#7f1d1d}';

/** La /exec de una aplicación web de Apps Script, como literal de regex para el diálogo. */
export const PATRON_EXEC_DIALOGO = '/^https:\\/\\/script\\.google\\.com\\/macros\\/s\\/[A-Za-z0-9_-]{20,}\\/exec$/';

/**
 * ¿Lo que devolvió un GET a una /exec es Paté?
 *
 * Bloque M2 · el diálogo ya no se fía de `ScriptApp.getService().getUrl()`:
 * en una copia recién hecha devuelve una dirección aunque no haya ninguna
 * implementación publicada, y el botón «Abrir Paté ya conectado» llevaba a un
 * sitio que no contestaba. Solo vale una dirección que responde como `doGet`.
 */
export function esRespuestaDePate(cuerpo: unknown): boolean {
  let datos: unknown = cuerpo;
  if (typeof cuerpo === 'string') {
    try {
      datos = JSON.parse(cuerpo);
    } catch (e) {
      return false;
    }
  }
  const d = (datos || {}) as { ok?: unknown; data?: { version?: unknown } };
  return d.ok === true && !!d.data && typeof d.data.version === 'string' && d.data.version.length > 0;
}

const PASOS_PUBLICAR =
  '<div class="alerta"><strong>Si aparece «Google no ha verificado esta aplicación»:</strong> ' +
  'es completamente normal porque el script vive en tu propia cuenta de Google. Pulsa ' +
  '<strong>Configuración avanzada ▸ Ir a … (no seguro) ▸ Permitir</strong>.</div>' +
  '<ol>' +
  '<li>Menú <strong>Extensiones ▸ Apps Script</strong>.</li>' +
  '<li>Arriba a la derecha: <strong>Implementar ▸ Nueva implementación</strong> (o, si ya existe, ' +
  '<strong>Gestionar implementaciones ▸ ✏️ ▸ Versión: nueva versión</strong>).</li>' +
  '<li>En el engranaje ⚙ elige <strong>Aplicación web</strong>. ' +
  '<em>Ejecutar como:</em> <strong>Yo</strong>. ' +
  '<em>Quién tiene acceso:</em> <strong>Cualquier usuario</strong>.</li>' +
  '<li>Pulsa <strong>Implementar</strong>, copia la <strong>URL de la aplicación web</strong> (termina en ' +
  '<code>/exec</code>) y pégala abajo.</li>' +
  '</ol>' +
  '<div class="peligro"><strong>¡Cuidado en «Quién tiene acceso»!</strong> ' +
  'Elige <strong>Cualquier usuario</strong> (correcto). ' +
  '<strong>NO elijas «Cualquier usuario con una cuenta de Google»</strong>: esa opción hace que Google devuelva ' +
  'una redirección 302 y bloquea la aplicación. Tu expediente sigue protegido por tu lista <code>ACCESO</code>.</div>';

/**
 * El campo para pegar la /exec. La comprueba el servidor (`verificarDespliegueDesdeDialogo`)
 * con una petición real; solo si contesta como Paté aparece el botón.
 */
function formularioDireccion(): string {
  return (
    '<p><label for="exec"><strong>Dirección de la aplicación web</strong> (termina en <code>/exec</code>):</label></p>' +
    '<input id="exec" style="width:100%;box-sizing:border-box;padding:8px;border:1px solid #94a3b8;border-radius:8px" ' +
    'placeholder="Termina en /exec">' +
    '<button class="boton secundario" id="comprobar" onclick="comprobar()">Comprobar y conectar</button>' +
    '<p id="salida" class="nota" aria-live="polite"></p>' +
    '<script>function comprobar(){var v=document.getElementById("exec").value.trim();var s=document.getElementById("salida");' +
    'var b=document.getElementById("comprobar");' +
    'if(!' + PATRON_EXEC_DIALOGO + '.test(v)){s.textContent="Esa dirección no es la de una aplicación web: tiene que terminar en /exec.";return;}' +
    'b.disabled=true;s.textContent="Comprobando que responde…";' +
    'google.script.run.withSuccessHandler(function(r){b.disabled=false;if(!r||!r.ok){s.textContent=(r&&r.mensaje)||"No responde.";return;}' +
    'var a=document.createElement("a");a.className="boton";a.target="_blank";a.rel="noopener";a.href=r.enlace;' +
    'a.textContent="Abrir Paté ya conectado";s.textContent="Responde y quedó guardada. ";s.appendChild(a);})' +
    '.withFailureHandler(function(){b.disabled=false;s.textContent="No se pudo comprobar. Inténtalo otra vez.";})' +
    '.verificarDespliegueDesdeDialogo(v);}</script>'
  );
}

/**
 * El diálogo de «Paté ▸ Conectar con la aplicación».
 *
 * `urlVerificada`: una /exec que **ya respondió** como Paté (o `null`).
 * `detectadaSinResponder`: la que dio Google pero no contestó, para decirlo.
 *
 * Siempre lleva los pasos para publicar y el campo para pegar o corregir la
 * dirección: si la implementación cambia, se arregla desde aquí.
 */
export function htmlConexion(
  urlApp: string,
  urlVerificada: string | null,
  detectadaSinResponder?: string | null,
): string {
  const ayuda = PASOS_PUBLICAR + formularioDireccion();
  if (!urlVerificada) {
    return (
      '<style>' + ESTILO_DIALOGO + '</style>' +
      '<p><strong>Falta un paso: publicar tu expediente para la aplicación.</strong></p>' +
      (detectadaSinResponder
        ? '<p class="nota">Google indica una dirección para este proyecto, pero no responde como Paté: ' +
          'todavía no está publicada como aplicación web, o su acceso no es «Cualquier usuario».</p>'
        : '') +
      ayuda
    );
  }
  const enlace = escaparHtml(enlaceDeConexion(urlApp, urlVerificada));
  return (
    '<style>' + ESTILO_DIALOGO + '</style>' +
    '<p><strong>Tu expediente está listo.</strong> Su dirección respondió. Ábrelo en la aplicación y entra con ' +
    'esta misma cuenta de Google.</p>' +
    '<a class="boton" href="' + enlace + '" target="_blank" rel="noopener">Abrir Paté ya conectado</a> ' +
    '<button class="boton secundario" id="correo" onclick="enviar()">Enviarme el enlace por correo</button>' +
    '<p class="nota" id="estado">Para el celular: pídelo por correo y ábrelo allí. Después invita a tu familia ' +
    'desde Ajustes ▸ Invitaciones.</p>' +
    '<details><summary><strong>¿No conecta? Ver pasos para publicar o pegar la dirección /exec</strong></summary>' +
    ayuda +
    '</details>' +
    '<script>function enviar(){var b=document.getElementById("correo");b.disabled=true;' +
    'google.script.run.withSuccessHandler(function(){document.getElementById("estado").textContent=' +
    '"Enviado a tu correo.";}).withFailureHandler(function(){b.disabled=false;' +
    'document.getElementById("estado").textContent="No se pudo enviar. Usa el botón de arriba.";})' +
    '.enviarmeEnlaceDeConexion();}</script>'
  );
}

export const ASUNTO_CONEXION = 'Tu enlace a Paté · Salud Familiar';

/** El correo con el enlace de conexión. Solo el enlace: nada clínico. */
export function cuerpoConexion(urlApp: string, urlBackend: string): string {
  return [
    'Abre este enlace en el dispositivo donde quieras usar Paté y entra con tu cuenta de Google:',
    '',
    enlaceDeConexion(urlApp, urlBackend),
    '',
    'Quien tenga este enlace solo ve la pantalla de entrada: el expediente solo se abre a las cuentas que tú invites.',
  ].join('\n');
}

// ─────────────────────────────────────────────────────────────────────────────
// Fase 5 · URL_PWA parametrizable y automatización idempotente (`tareaDiaria`)
// ─────────────────────────────────────────────────────────────────────────────

/** Copias de seguridad semanales automáticas que se conservan en Drive/Respaldos. */
export const MAX_RESPALDOS_AUTOMATICOS = 8;

/** Días entre respaldos automáticos cuando el disparador no corrió un domingo. */
export const DIAS_ENTRE_RESPALDOS = 7;

/** Margen diario mínimo de cuota `MailApp` reservado antes de avisos rutinarios. */
export const MARGEN_CUOTA_CORREO_DIARIO = 10;

/** Clave en `PropertiesService` con la fecha `AAAA-MM-DD` del último respaldo exitoso. */
export const CLAVE_ULTIMO_RESPALDO = 'ULTIMO_RESPALDO_FECHA';

/** Clave en `PropertiesService` con el registro diario idempotente de avisos D-1. */
export const CLAVE_RECORDATORIOS_D1 = 'RECORDATORIOS_ENVIADOS_D1';

/** Desfase horario de `America/Bogota` (UTC-5) en minutos, igual que `appsscript.json`. */
export const OFFSET_BOGOTA_MINUTOS = -300;

/** Columnas sensibles de sesión/invitación que jamás se exportan en un respaldo JSON. */
export const COLUMNAS_EXCLUIDAS_RESPALDO_ACCESO: readonly string[] = ['token_hash', 'token_expira'];

/** Comprueba si una cadena es un origen HTTPS limpio utilizable como `URL_PWA`. */
export function esOrigenPwaValido(valor: unknown): boolean {
  if (typeof valor !== 'string') return false;
  const limpia = valor.trim().replace(/\/+$/, '');
  if (!/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(limpia)) return false;
  if (limpia.indexOf('@') !== -1 || limpia.indexOf('..') !== -1) return false;
  return true;
}

/**
 * Resuelve la `URL_PWA` parametrizable sin quedar atada rígidamente a un único dominio:
 * 1) propiedad guardada en `PropertiesService` (`URL_PWA`), si es un origen HTTPS válido;
 * 2) origen detectado dinámicamente en la PWA del cliente, si es válido;
 * 3) respaldo oficial (`URL_APP_PATE`).
 */
export function urlPwaEfectiva(urlConfigurada: unknown, origenCliente?: unknown): string {
  if (esOrigenPwaValido(urlConfigurada)) {
    return String(urlConfigurada).trim().replace(/\/+$/, '');
  }
  if (esOrigenPwaValido(origenCliente)) {
    return String(origenCliente).trim().replace(/\/+$/, '');
  }
  return URL_APP_PATE;
}

/** Fecha local `AAAA-MM-DD` desplazada según `offsetMinutos` (por omisión Colombia UTC-5). */
export function fechaIsoDia(ahoraMs: number, offsetMinutos: number = OFFSET_BOGOTA_MINUTOS): string {
  const desplazada = new Date(ahoraMs + offsetMinutos * 60_000);
  const a = desplazada.getUTCFullYear();
  const m = String(desplazada.getUTCMonth() + 1).padStart(2, '0');
  const d = String(desplazada.getUTCDate()).padStart(2, '0');
  return a + '-' + m + '-' + d;
}

/** Nombre canónico del archivo de respaldo semanal en Drive. */
export function nombreArchivoRespaldo(fechaDia: string): string {
  return 'respaldo-' + fechaDia + '.json';
}

/** Reconoce únicamente los respaldos generados por `tareaDiaria` (no archivos manuales). */
export function esNombreRespaldoAutomatico(nombre: unknown): boolean {
  return typeof nombre === 'string' && /^respaldo-\d{4}-\d{2}-\d{2}\.json$/.test(nombre.trim());
}

export interface ArchivoDriveLigero {
  id: string;
  name?: string;
  modifiedTime?: string;
}

/**
 * IDs de archivos en `Temporal` cuya fecha de modificación excede `diasRetencion` días.
 * Ignora entradas sin fecha válida para no borrar por error archivos recién creados.
 */
export function archivosTemporalesVencidos(
  archivos: readonly ArchivoDriveLigero[],
  ahoraMs: number,
  diasRetencion: number = DIAS_RETENCION_TEMPORAL,
): string[] {
  const umbralMs = Math.max(1, diasRetencion) * 86_400_000;
  const vencidos: string[] = [];
  for (let i = 0; i < (archivos || []).length; i++) {
    const a = archivos[i];
    if (!a || !a.id || !a.modifiedTime) continue;
    const modificadoMs = Date.parse(String(a.modifiedTime));
    if (Number.isNaN(modificadoMs)) continue;
    if (ahoraMs - modificadoMs > umbralMs) {
      vencidos.push(String(a.id));
    }
  }
  return vencidos;
}

export interface DecisionRespaldoSemanal {
  ejecutar: boolean;
  fechaDia: string;
  motivo: 'YA_HECHO_HOY' | 'DOMINGO' | 'INTERVALO_VENCIDO' | 'NO_TOCA';
}

/**
 * Decide de forma 100 % idempotente si corresponde crear el respaldo semanal hoy:
 * - Si ya se hizo hoy (`ultimaFecha === fechaDia`), nunca duplica.
 * - Si nunca se hizo o pasaron >= 7 días desde `ultimaFecha`, toca respaldo.
 * - Si hoy es domingo en la zona horaria del titular, toca respaldo.
 */
export function debeCrearRespaldoSemanal(
  ahoraMs: number,
  ultimaFecha: string | null | undefined,
  offsetMinutos: number = OFFSET_BOGOTA_MINUTOS,
): DecisionRespaldoSemanal {
  const fechaDia = fechaIsoDia(ahoraMs, offsetMinutos);
  const previa = typeof ultimaFecha === 'string' ? ultimaFecha.trim() : '';

  if (previa === fechaDia) {
    return { ejecutar: false, fechaDia, motivo: 'YA_HECHO_HOY' };
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(previa)) {
    return { ejecutar: true, fechaDia, motivo: 'INTERVALO_VENCIDO' };
  }

  const msHoy = Date.parse(fechaDia + 'T00:00:00Z');
  const msPrevia = Date.parse(previa + 'T00:00:00Z');
  const diasTranscurridos = Math.floor((msHoy - msPrevia) / 86_400_000);
  if (diasTranscurridos >= DIAS_ENTRE_RESPALDOS) {
    return { ejecutar: true, fechaDia, motivo: 'INTERVALO_VENCIDO' };
  }

  const diaSemana = new Date(ahoraMs + offsetMinutos * 60_000).getUTCDay();
  if (diaSemana === 0) {
    return { ejecutar: true, fechaDia, motivo: 'DOMINGO' };
  }

  return { ejecutar: false, fechaDia, motivo: 'NO_TOCA' };
}

export interface EntradaRespaldoRestaurable {
  fechaDia: string;
  creadoEnIso: string;
  versionEsquema: number;
  versionContrato?: string;
  tablas: Record<string, unknown[][]>;
}

export interface RespaldoRestaurable {
  formato: 'pate-respaldo-v1';
  fecha: string;
  creadoEn: string;
  versionEsquema: number;
  versionContrato: string;
  tablas: Record<string, unknown[][]>;
}

/**
 * Construye el JSON restaurable de respaldo semanal con metadatos de esquema y
 * todas las pestañas de datos, excluyendo siempre hashes/tokens de invitación
 * (`token_hash`, `token_expira`) y sin incluir secretos de `PropertiesService`.
 */
export function construirRespaldoRestaurable(
  entrada: EntradaRespaldoRestaurable,
): RespaldoRestaurable {
  const tablasLimpias: Record<string, unknown[][]> = {};
  const origen = entrada.tablas || {};
  const nombres = Object.keys(origen);

  for (let i = 0; i < nombres.length; i++) {
    const nombre = nombres[i];
    const filas = Array.isArray(origen[nombre]) ? origen[nombre] : [];
    if (nombre !== 'ACCESO') {
      tablasLimpias[nombre] = filas.map((f) => (Array.isArray(f) ? f.slice() : []));
      continue;
    }

    const encEsquema = encabezadosDe('ACCESO') || [];
    const primeraEsEncabezado =
      filas.length > 0 &&
      Array.isArray(filas[0]) &&
      String(filas[0][0] ?? '').trim().toLowerCase() === 'email';
    const columnas = primeraEsEncabezado
      ? filas[0].map((c) => String(c ?? '').trim().toLowerCase())
      : encEsquema;

    const indicesExcluidos: Record<number, boolean> = {};
    for (let c = 0; c < columnas.length; c++) {
      if (COLUMNAS_EXCLUIDAS_RESPALDO_ACCESO.indexOf(columnas[c]) !== -1) {
        indicesExcluidos[c] = true;
      }
    }

    tablasLimpias[nombre] = filas.map((fila) => {
      if (!Array.isArray(fila)) return [];
      const depurada: unknown[] = [];
      for (let c = 0; c < fila.length; c++) {
        if (!indicesExcluidos[c]) depurada.push(fila[c]);
      }
      return depurada;
    });
  }

  return {
    formato: 'pate-respaldo-v1',
    fecha: entrada.fechaDia,
    creadoEn: entrada.creadoEnIso,
    versionEsquema: entrada.versionEsquema,
    versionContrato: String(entrada.versionContrato || ''),
    tablas: tablasLimpias,
  };
}

/**
 * Retención automática de respaldos: conserva las `conservar` copias automáticas
 * más recientes (`respaldo-AAAA-MM-DD.json`) y devuelve los IDs de las copias
 * más antiguas excedentes. Jamás toca archivos manuales del titular.
 */
export function respaldosExcedentesABorrar(
  archivos: readonly ArchivoDriveLigero[],
  conservar: number = MAX_RESPALDOS_AUTOMATICOS,
): string[] {
  const automaticos = (archivos || [])
    .filter((a) => a && a.id && esNombreRespaldoAutomatico(a.name))
    .slice();

  automaticos.sort((a, b) => {
    const na = String(a.name || '');
    const nb = String(b.name || '');
    if (na !== nb) return nb.localeCompare(na);
    const ta = Date.parse(String(a.modifiedTime || '')) || 0;
    const tb = Date.parse(String(b.modifiedTime || '')) || 0;
    return tb - ta;
  });

  const limite = Math.max(1, conservar);
  if (automaticos.length <= limite) return [];
  return automaticos.slice(limite).map((a) => String(a.id));
}

/** Fecha `AAAA-MM-DD` correspondiente a mañana en `America/Bogota` (UTC-5). */
export function fechaMananaBogota(
  ahoraMs: number,
  offsetMinutos: number = OFFSET_BOGOTA_MINUTOS,
): string {
  return fechaIsoDia(ahoraMs + 86_400_000, offsetMinutos);
}

export interface EntradaRecordatoriosD1 {
  fechaObjetivo: string;
  filasPacientes: unknown[][];
  filasCitas: unknown[][];
  filasControles: unknown[][];
  filasAcceso: unknown[][];
  emailTitular: unknown;
  yaEnviados?: readonly string[];
  offsetMinutos?: number;
  urlPwa?: string;
}

export interface ItemRecordatorioD1 {
  tipo: 'CITA' | 'CONTROL';
  id: string;
  pacienteNombre: string;
  etiqueta: string;
  hora: string;
  lugar: string;
}

export interface EnvioRecordatorioD1 {
  destinatario: string;
  asunto: string;
  cuerpo: string;
  claves: string[];
  items: ItemRecordatorioD1[];
}

export interface PlanRecordatoriosD1 {
  fechaObjetivo: string;
  envios: EnvioRecordatorioD1[];
  omitidosPorDuplicado: number;
}

/**
 * Fase 5 · Planifica los correos consolidados `D-1` (solo para citas `SCHEDULED` y
 * controles humanos por agendar con fecha exacta igual a `fechaObjetivo`).
 *
 * Garantías:
 *   - Cero spam: nunca incluye medicamentos y no genera envíos si mañana no hay agenda.
 *   - Privacidad (Ley 1581): solo fecha, hora, especialidad/control, primer nombre y
 *     sede/consultorio; jamás diagnósticos ni notas clínicas libres.
 *   - Autorización: notifica al titular + `responsable_email` solo si está `ACTIVO` en `ACCESO`,
 *     con deduplicación de correos normalizados e idempotencia por clave `tipo:id|destinatario`.
 */
export function planificarRecordatoriosDiaAntes(
  entrada: EntradaRecordatoriosD1,
): PlanRecordatoriosD1 {
  const fechaObjetivo = String(entrada.fechaObjetivo || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaObjetivo)) {
    return { fechaObjetivo, envios: [], omitidosPorDuplicado: 0 };
  }

  const offsetMin =
    typeof entrada.offsetMinutos === 'number' && Number.isFinite(entrada.offsetMinutos)
      ? entrada.offsetMinutos
      : OFFSET_BOGOTA_MINUTOS;

  const mapaColumnasD1 = (nombrePestana: string, filas: unknown[][], columnaClave: string) => {
    const porDefecto = encabezadosDe(nombrePestana) || [];
    const primera = Array.isArray(filas[0]) ? filas[0] : [];
    const primeraNorm = primera.map((c) => String(c ?? '').trim().toLowerCase());
    const tieneEncabezado =
      primeraNorm.length > 0 && primeraNorm.indexOf(columnaClave.toLowerCase()) !== -1;
    const cols = tieneEncabezado ? primeraNorm : porDefecto;
    const idx: Record<string, number> = {};
    for (let i = 0; i < cols.length; i++) {
      if (cols[i]) idx[cols[i]] = i;
    }
    return { inicio: tieneEncabezado ? 1 : 0, idx };
  };

  const celdaTextoD1 = (fila: unknown[], idx: Record<string, number>, col: string): string => {
    const pos = idx[col];
    if (pos === undefined || pos < 0 || pos >= fila.length) return '';
    const v = fila[pos];
    return v === null || v === undefined ? '' : String(v).trim();
  };

  const tieneBajaD1 = (fila: unknown[], idx: Record<string, number>): boolean => {
    const pos = idx['borrado_en'];
    if (pos === undefined || pos < 0 || pos >= fila.length) return false;
    const v = fila[pos];
    if (v === null || v === undefined) return false;
    return String(v).trim().length > 0;
  };

  const normalizarFechaD1 = (val: unknown): string => {
    if (val instanceof Date && !Number.isNaN(val.getTime())) {
      return fechaIsoDia(val.getTime(), offsetMin);
    }
    const s = String(val ?? '').trim();
    const m = /^(\d{4}-\d{2}-\d{2})/.exec(s);
    return m ? m[1] : '';
  };

  const normalizarHoraD1 = (val: unknown): string => {
    if (val instanceof Date && !Number.isNaN(val.getTime())) {
      const desp = new Date(val.getTime() + offsetMin * 60_000);
      const hh = String(desp.getUTCHours()).padStart(2, '0');
      const mm = String(desp.getUTCMinutes()).padStart(2, '0');
      return `${hh}:${mm}`;
    }
    const s = String(val ?? '').trim();
    const m = /^(\d{1,2}):(\d{2})/.exec(s);
    if (!m) return '';
    return `${m[1].padStart(2, '0')}:${m[2]}`;
  };

  const extraerLogisticaSeguraD1 = (notas: string): string => {
    if (!notas) return '';
    const partes: string[] = [];
    const cons = notas.match(/\bConsultorio\s*:\s*([^·\n;|]+)/i);
    if (cons && cons[1]) partes.push('Consultorio ' + cons[1].trim().slice(0, 40));
    const dir = notas.match(/\bDirecci[oó]n\s*:\s*([^·\n;|]+)/i);
    if (dir && dir[1]) partes.push(dir[1].trim().slice(0, 70));
    const ant = notas.match(/\bLlegar\s+\d{1,3}\s*(?:min(?:utos)?)\s+antes\b/i);
    if (ant && ant[0]) partes.push(ant[0].trim());
    return partes.join(' · ');
  };

  // 1. Acceso activo (única fuente para validar `responsable_email`)
  const accesoMeta = mapaColumnasD1('ACCESO', entrada.filasAcceso || [], 'email');
  const correosActivos: Record<string, boolean> = {};
  for (let i = accesoMeta.inicio; i < (entrada.filasAcceso || []).length; i++) {
    const f = entrada.filasAcceso[i];
    if (!Array.isArray(f)) continue;
    const correo = normalizarEmail(celdaTextoD1(f, accesoMeta.idx, 'email'));
    if (!correo) continue;
    const est = celdaTextoD1(f, accesoMeta.idx, 'estado').toUpperCase();
    correosActivos[correo] = est === 'ACTIVO';
  }

  // 2. Pacientes humanos activos (última fila gana; solo primer nombre)
  const pacMeta = mapaColumnasD1('PACIENTES', entrada.filasPacientes || [], 'id');
  const pacientesPorId: Record<string, { tipo: string; primerNombre: string; activo: boolean }> = {};
  for (let i = pacMeta.inicio; i < (entrada.filasPacientes || []).length; i++) {
    const f = entrada.filasPacientes[i];
    if (!Array.isArray(f)) continue;
    const id = celdaTextoD1(f, pacMeta.idx, 'id');
    if (!id) continue;
    if (tieneBajaD1(f, pacMeta.idx)) {
      delete pacientesPorId[id];
      continue;
    }
    const posActivo = pacMeta.idx['activo'];
    const rawActivo = posActivo !== undefined ? f[posActivo] : true;
    const activo =
      rawActivo !== false && String(rawActivo ?? 'TRUE').trim().toUpperCase() !== 'FALSE';
    const nombreBruto = celdaTextoD1(f, pacMeta.idx, 'nombre').replace(/\s+/g, ' ');
    const primerNombre = nombreBruto ? nombreBruto.split(' ')[0].slice(0, 40) : 'Familiar';
    pacientesPorId[id] = {
      tipo: celdaTextoD1(f, pacMeta.idx, 'tipo').toUpperCase() || 'HUMANO',
      primerNombre,
      activo,
    };
  }

  // 3. Citas (`CITAS`, última fila gana)
  const citasMeta = mapaColumnasD1('CITAS', entrada.filasCitas || [], 'id');
  const citasPorId: Record<
    string,
    {
      pacienteId: string;
      fecha: string;
      hora: string;
      estado: string;
      especialidad: string;
      institucion: string;
      notas: string;
      responsableEmail: string;
    }
  > = {};
  for (let i = citasMeta.inicio; i < (entrada.filasCitas || []).length; i++) {
    const f = entrada.filasCitas[i];
    if (!Array.isArray(f)) continue;
    const id = celdaTextoD1(f, citasMeta.idx, 'id');
    if (!id) continue;
    if (tieneBajaD1(f, citasMeta.idx)) {
      delete citasPorId[id];
      continue;
    }
    const posFecha = citasMeta.idx['fecha'];
    const posHora = citasMeta.idx['hora'];
    citasPorId[id] = {
      pacienteId: celdaTextoD1(f, citasMeta.idx, 'paciente_id'),
      fecha: normalizarFechaD1(posFecha !== undefined ? f[posFecha] : ''),
      hora: normalizarHoraD1(posHora !== undefined ? f[posHora] : ''),
      estado: celdaTextoD1(f, citasMeta.idx, 'estado').toUpperCase(),
      especialidad: celdaTextoD1(f, citasMeta.idx, 'especialidad'),
      institucion: celdaTextoD1(f, citasMeta.idx, 'institucion'),
      notas: celdaTextoD1(f, citasMeta.idx, 'notas'),
      responsableEmail: celdaTextoD1(f, citasMeta.idx, 'responsable_email'),
    };
  }

  // 4. Controles humanos pendientes (`CONTROLES`, última fila gana)
  const ctrlMeta = mapaColumnasD1('CONTROLES', entrada.filasControles || [], 'id');
  const controlesPorId: Record<
    string,
    {
      pacienteId: string;
      fecha: string;
      estado: string;
      tipo: string;
      responsableEmail: string;
    }
  > = {};
  for (let i = ctrlMeta.inicio; i < (entrada.filasControles || []).length; i++) {
    const f = entrada.filasControles[i];
    if (!Array.isArray(f)) continue;
    const id = celdaTextoD1(f, ctrlMeta.idx, 'id');
    if (!id) continue;
    if (tieneBajaD1(f, ctrlMeta.idx)) {
      delete controlesPorId[id];
      continue;
    }
    const posFecha = ctrlMeta.idx['fecha_programada'];
    controlesPorId[id] = {
      pacienteId: celdaTextoD1(f, ctrlMeta.idx, 'paciente_id'),
      fecha: normalizarFechaD1(posFecha !== undefined ? f[posFecha] : ''),
      estado: celdaTextoD1(f, ctrlMeta.idx, 'estado').toUpperCase(),
      tipo: celdaTextoD1(f, ctrlMeta.idx, 'tipo'),
      responsableEmail: celdaTextoD1(f, ctrlMeta.idx, 'responsable_email'),
    };
  }

  const yaEnviadasMap: Record<string, boolean> = {};
  for (let i = 0; i < (entrada.yaEnviados || []).length; i++) {
    const k = String(entrada.yaEnviados![i] || '').trim();
    if (k) yaEnviadasMap[k] = true;
  }

  const titularNorm = normalizarEmail(entrada.emailTitular);
  const destinatariosDe = (responsableRaw: string): string[] => {
    const mapa: Record<string, boolean> = {};
    const lista: string[] = [];
    if (titularNorm && titularNorm.indexOf('@') !== -1) {
      mapa[titularNorm] = true;
      lista.push(titularNorm);
    }
    const respNorm = normalizarEmail(responsableRaw);
    if (respNorm && respNorm.indexOf('@') !== -1 && correosActivos[respNorm] === true && !mapa[respNorm]) {
      mapa[respNorm] = true;
      lista.push(respNorm);
    }
    return lista;
  };

  interface EntradaPendienteD1 {
    clave: string;
    item: ItemRecordatorioD1;
  }
  const porDestinatario: Record<string, EntradaPendienteD1[]> = {};
  let omitidosPorDuplicado = 0;

  const citaIds = Object.keys(citasPorId);
  for (let i = 0; i < citaIds.length; i++) {
    const id = citaIds[i];
    const c = citasPorId[id];
    if (c.estado !== 'SCHEDULED' || c.fecha !== fechaObjetivo) continue;
    const pac = pacientesPorId[c.pacienteId];
    if (!pac || !pac.activo || pac.tipo === 'MASCOTA') continue;

    const logistica = extraerLogisticaSeguraD1(c.notas);
    const lugarPartes = [c.institucion.slice(0, 90), logistica].filter(Boolean);
    const item: ItemRecordatorioD1 = {
      tipo: 'CITA',
      id,
      pacienteNombre: pac.primerNombre,
      etiqueta: (c.especialidad || 'Consulta médica').slice(0, 80),
      hora: c.hora,
      lugar: lugarPartes.join(' · '),
    };

    const dests = destinatariosDe(c.responsableEmail);
    for (let d = 0; d < dests.length; d++) {
      const dest = dests[d];
      const clave = `CITA:${id}|${dest}`;
      if (yaEnviadasMap[clave]) {
        omitidosPorDuplicado++;
        continue;
      }
      if (!porDestinatario[dest]) porDestinatario[dest] = [];
      porDestinatario[dest].push({ clave, item });
    }
  }

  const ctrlIds = Object.keys(controlesPorId);
  for (let i = 0; i < ctrlIds.length; i++) {
    const id = ctrlIds[i];
    const k = controlesPorId[id];
    if (k.fecha !== fechaObjetivo) continue;
    if (k.estado === 'COMPLETED' || k.estado === 'CANCELLED') continue;
    if (k.tipo.toUpperCase().indexOf('VET_') === 0) continue;
    const pac = pacientesPorId[k.pacienteId];
    if (!pac || !pac.activo || pac.tipo === 'MASCOTA') continue;

    const item: ItemRecordatorioD1 = {
      tipo: 'CONTROL',
      id,
      pacienteNombre: pac.primerNombre,
      etiqueta: (k.tipo || 'Control pendiente por agendar').slice(0, 80),
      hora: '',
      lugar: '',
    };

    const dests = destinatariosDe(k.responsableEmail);
    for (let d = 0; d < dests.length; d++) {
      const dest = dests[d];
      const clave = `CONTROL:${id}|${dest}`;
      if (yaEnviadasMap[clave]) {
        omitidosPorDuplicado++;
        continue;
      }
      if (!porDestinatario[dest]) porDestinatario[dest] = [];
      porDestinatario[dest].push({ clave, item });
    }
  }

  const destinatarios = Object.keys(porDestinatario).sort();
  const envios: EnvioRecordatorioD1[] = [];
  const enlaceApp = esOrigenPwaValido(entrada.urlPwa) ? String(entrada.urlPwa).trim().replace(/\/+$/, '') : '';

  for (let i = 0; i < destinatarios.length; i++) {
    const destinatario = destinatarios[i];
    const entradas = porDestinatario[destinatario].slice().sort((a, b) => {
      if (a.item.tipo !== b.item.tipo) return a.item.tipo === 'CITA' ? -1 : 1;
      if (a.item.hora !== b.item.hora) return (a.item.hora || '99:99').localeCompare(b.item.hora || '99:99');
      return a.item.etiqueta.localeCompare(b.item.etiqueta);
    });

    const claves = entradas.map((e) => e.clave);
    const items = entradas.map((e) => e.item);
    const lineasCuerpo: string[] = [
      'Hola,',
      '',
      `Este es tu recordatorio consolidado para mañana (${fechaObjetivo}):`,
      '',
    ];
    for (let j = 0; j < items.length; j++) {
      const it = items[j];
      if (it.tipo === 'CITA') {
        const horaTxt = it.hora ? ` a las ${it.hora}` : '';
        const lugarTxt = it.lugar ? ` · Lugar: ${it.lugar}` : '';
        lineasCuerpo.push(
          `• Cita${horaTxt} — ${it.etiqueta} (Paciente: ${it.pacienteNombre})${lugarTxt}`,
        );
      } else {
        lineasCuerpo.push(
          `• Control por agendar — ${it.etiqueta} (Paciente: ${it.pacienteNombre})`,
        );
      }
    }
    lineasCuerpo.push('');
    lineasCuerpo.push(
      'Por privacidad, este aviso no incluye diagnósticos ni notas clínicas. Revisa los detalles en Paté · Salud Familiar.',
    );
    if (enlaceApp) {
      lineasCuerpo.push(`Abrir expediente: ${enlaceApp}`);
    }

    envios.push({
      destinatario,
      asunto: `Paté · Recordatorio de agenda para mañana (${fechaObjetivo})`,
      cuerpo: lineasCuerpo.join('\n'),
      claves,
      items,
    });
  }

  return { fechaObjetivo, envios, omitidosPorDuplicado };
}

/** Lee las claves ya notificadas para `fechaObjetivo` desde `PropertiesService`. */
export function parsearRegistroEnviadosD1(
  crudo: string | null | undefined,
  fechaObjetivo: string,
): string[] {
  if (!crudo || !/^\d{4}-\d{2}-\d{2}$/.test(String(fechaObjetivo || '').trim())) return [];
  try {
    const obj = JSON.parse(String(crudo));
    if (!obj || typeof obj !== 'object') return [];
    const lista = (obj as Record<string, unknown>)[fechaObjetivo];
    if (!Array.isArray(lista)) return [];
    return lista.map((v) => String(v || '').trim()).filter(Boolean);
  } catch {
    return [];
  }
}

/** Combina claves notificadas para `fechaObjetivo`, depurando automáticamente fechas anteriores. */
export function actualizarRegistroEnviadosD1(
  previos: readonly string[],
  fechaObjetivo: string,
  nuevasClaves: readonly string[],
): string {
  const mapa: Record<string, boolean> = {};
  const unicas: string[] = [];
  const agregar = (lista: readonly string[]) => {
    for (let i = 0; i < (lista || []).length; i++) {
      const k = String(lista[i] || '').trim();
      if (!k || mapa[k]) continue;
      mapa[k] = true;
      unicas.push(k);
    }
  };
  agregar(previos);
  agregar(nuevasClaves);
  return JSON.stringify({ [fechaObjetivo]: unicas });
}

/**
 * Comprueba si `MailApp.getRemainingDailyQuota()` permite enviar un aviso
 * rutinario conservando siempre al menos `margenMinimo` (10) correos libres
 * para invitaciones y acciones del titular.
 */
export function puedeEnviarCorreoRutinario(
  cuotaRestante: number,
  margenMinimo: number = MARGEN_CUOTA_CORREO_DIARIO,
): boolean {
  return typeof cuotaRestante === 'number' && Number.isFinite(cuotaRestante) && cuotaRestante > margenMinimo;
}
