/**
 * Instalador.gs — crear el expediente de una familia (Bloque E, E2)
 * ════════════════════════════════════════════════════════════════════════════
 *
 * Se ejecuta desde el menú de la hoja, por el titular. Es el único momento en
 * que el script corre **desde el documento**, y de ahí salen dos cosas que
 * después no se podrían conseguir:
 *
 *   · `Session.getEffectiveUser().getEmail()`, el correo del titular. En una
 *     ejecución de Web App vendría vacío.
 *   · `SpreadsheetApp.getActive().getId()`, el identificador de la hoja. En una
 *     ejecución de Web App no hay documento activo. Sin guardarlo aquí, el
 *     router no sabría a qué hoja hablar.
 *
 * LAS DECISIONES NO ESTÁN AQUÍ
 * ────────────────────────────
 * Qué pestañas faltan, qué carpetas crear y qué disparadores borrar antes de
 * cuáles se decide en `Instalacion.gs`, que se genera desde TypeScript y tiene
 * pruebas. Este fichero es la parte que solo se puede comprobar ejecutándola:
 * las llamadas a Google.
 *
 * IDEMPOTENTE
 * ───────────
 * Se puede ejecutar dos veces. Crea solo lo que falta y **borra sus propios
 * disparadores antes de crearlos**. Un instalador que añade uno por invocación
 * agota los 20 de cuota sin decir nada, y el síntoma aparece semanas después,
 * cuando algo deja de programarse.
 */

/** Clave donde se guarda cuándo y cuánto tardó la última instalación. */
var CLAVE_ULTIMA_INSTALACION = 'ULTIMA_INSTALACION';

/** Clave donde queda constancia de la versión de aviso aceptada por el titular al instalar. */
var CLAVE_CONSENTIMIENTO_TITULAR = 'CONSENTIMIENTO_LEY_1581_TITULAR';

// ─────────────────────────────────────────────────────────────────────────────
// Menú
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Menú de la hoja.
 *
 * Es un disparador **simple**: Apps Script lo ejecuta solo, sin autorización
 * previa. Por eso el titular ve «Paté ▸ Instalar» nada más abrir su copia, que
 * es justo lo que necesita para empezar.
 *
 * No se instala un disparador encima de esta función: lo haría correr dos veces
 * por apertura y el menú se construiría por duplicado.
 */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Paté')
    .addItem('Instalar o actualizar', 'instalar')
    .addItem('Conectar con la aplicación', 'conectarConLaAplicacion')
    .addItem('Diagnóstico', 'mostrarDiagnostico')
    .addSeparator()
    .addItem('Quitar disparadores', 'desinstalar')
    .addToUi();
}

// ─────────────────────────────────────────────────────────────────────────────
// Instalación
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Crea o completa el expediente de esta familia.
 *
 * Devuelve el resumen y lo escribe además en `AUDITORIA`, para que quede
 * constancia de cuánto tardó. El tiempo no es una curiosidad: el límite de una
 * ejecución son 6 minutos, y de lo que mida depende que la próxima versión vaya
 * de una pasada o nazca partida en fases.
 */
function instalar() {
  // Un cerrojo de documento. `instalar()` se puede lanzar desde el menú y desde
  // el editor a la vez, y dos pasadas simultáneas crearían las pestañas por
  // duplicado: las dos leerían la lista de existentes antes de que ninguna
  // hubiera escrito. La idempotencia protege de repetir, no de solaparse.
  var cerrojo = LockService.getDocumentLock();
  if (!cerrojo.tryLock(30000)) {
    SpreadsheetApp.getActive().toast('Ya hay una instalación en curso.', 'Paté', 8);
    return null;
  }
  try {
    return instalarConCerrojo_();
  } finally {
    cerrojo.releaseLock();
  }
}

function instalarConCerrojo_() {
  var t0 = Date.now();
  var hoja = SpreadsheetApp.getActive();
  var resumen = {
    pestanasCreadas: 0,
    encabezadosReparados: 0,
    carpetasCreadas: 0,
    disparadoresBorrados: 0,
    disparadoresCreados: 0,
    semillasEscritas: 0,
  };

  // 1 · Pestañas. Se crean en el orden del esquema, con su fila de encabezados
  //     congelada para que no se pierda al desplazarse.
  var existentes = hoja.getSheets().map(function (h) {
    return h.getName();
  });
  var faltan = pestanasQueFaltan(existentes);
  for (var i = 0; i < faltan.length; i++) {
    crearPestana_(hoja, faltan[i]);
    resumen.pestanasCreadas++;
  }

  // 1-bis · Encabezados de las pestañas que YA existían (E10).
  //
  // Crear las que faltan no basta cuando el esquema crece: una hoja instalada
  // con una versión anterior conserva su fila 1 para siempre. Los datos se
  // siguen leyendo y escribiendo bien —la posición la fija el esquema— pero
  // las etiquetas mienten, y que la hoja se pueda leer a simple vista es media
  // razón de que sea una hoja de cálculo.
  resumen.encabezadosReparados += repararEncabezadosExistentes_(hoja, existentes);

  // 2 · Identidad de la familia y del documento. Antes que nada de lo que
  //     venga después, porque todo lo demás se apoya en esto.
  var propiedades = PropertiesService.getScriptProperties();
  propiedades.setProperty(CLAVE_ID_HOJA, hoja.getId());
  // Normalizado desde el minuto cero: es lo que se compara después contra el
  // correo del `id_token`, que llega normalizado siempre (E6-bis).
  var emailTitular = normalizarEmail(Session.getEffectiveUser().getEmail());
  escribirConfig_(hoja, emailTitular);
  asegurarTitular_(hoja, emailTitular);
  // Bloque M · la audiencia de los `id_token` y la dirección de la PWA, sin
  // pedírselas al titular. Antes había que crear la propiedad a mano y nada lo
  // decía: el primer inicio de sesión fallaba con «sesión no válida».
  resumen.clienteOAuth = configurarAplicacion_(propiedades);

  // 3 · Semillas. Solo si la pestaña está vacía: reejecutar no debe duplicar
  //     catálogos ni resucitar dominios que el titular quitó a propósito.
  resumen.semillasEscritas += sembrarSiVacia_(hoja, 'DOMINIOS_AUTORIZADOS', filasDominios(ahoraISO_()));
  resumen.semillasEscritas += sembrarSiVacia_(hoja, 'CATALOGO_VACUNAS', filasCatalogoVacunas());

  // 4 · Árbol de Drive.
  var raiz = carpetaRaiz_();
  var subcarpetas = listarSubcarpetas_(raiz);
  var porCrear = carpetasQueFaltan(subcarpetas);
  for (var j = 0; j < porCrear.length; j++) {
    crearCarpeta_(porCrear[j], raiz);
    resumen.carpetasCreadas++;
  }

  // 5 · Disparadores. Borrar los nuestros y crearlos todos: comparar lo que hay
  //     con lo que debería haber es más frágil que rehacerlos, y rehacerlos
  //     cuesta milisegundos.
  var cambios = instalarDisparadores();
  resumen.disparadoresBorrados = cambios.borrados;
  resumen.disparadoresCreados = cambios.creados;

  var ms = Date.now() - t0;
  resumen.msTotal = ms;
  resumen.veredicto = veredictoDuracion(ms);

  propiedades.setProperty(
    CLAVE_ULTIMA_INSTALACION,
    JSON.stringify({ cuando: ahoraISO_(), ms: ms, veredicto: resumen.veredicto }),
  );
  auditar_('INSTALAR', 'OK', JSON.stringify(resumen), emailTitular, 'SISTEMA', '');

  if (emailTitular && propiedades.getProperty(CLAVE_CONSENTIMIENTO_TITULAR) !== VERSION_AVISO_DATOS) {
    auditar_(
      'CONSENTIMIENTO_LEY_1581',
      'OK',
      detalleConsentimientoDatos({ versionAviso: VERSION_AVISO_DATOS }, 'TITULAR'),
      emailTitular,
      'ACCESO',
      emailTitular,
    );
    propiedades.setProperty(CLAVE_CONSENTIMIENTO_TITULAR, VERSION_AVISO_DATOS);
  }

  SpreadsheetApp.getActive().toast(
    'Instalación terminada en ' + (ms / 1000).toFixed(1) + ' s',
    'Paté',
    8,
  );
  return resumen;
}

/**
 * Crea los disparadores del proyecto, borrando antes los propios.
 *
 * Los ajenos se dejan en paz: borrar un disparador que puso otra persona es
 * tomar una decisión sobre su proyecto.
 */
function instalarDisparadores() {
  var actuales = ScriptApp.getProjectTriggers();
  var nombres = actuales.map(function (t) {
    return t.getHandlerFunction();
  });
  var plan = planDeDisparadores(nombres);

  var borrados = 0;
  for (var i = 0; i < actuales.length; i++) {
    if (plan.aBorrar.indexOf(actuales[i].getHandlerFunction()) === -1) continue;
    ScriptApp.deleteTrigger(actuales[i]);
    borrados++;
  }

  var creados = 0;
  for (var j = 0; j < plan.aCrear.length; j++) {
    crearDisparador_(plan.aCrear[j]);
    creados++;
  }

  return { borrados: borrados, creados: creados, ajenos: plan.ajenos };
}

/** Quita los disparadores de Paté y deja el resto del expediente intacto. */
function desinstalar() {
  var actuales = ScriptApp.getProjectTriggers();
  var nombres = actuales.map(function (t) {
    return t.getHandlerFunction();
  });
  var plan = planDeDisparadores(nombres);

  var borrados = 0;
  for (var i = 0; i < actuales.length; i++) {
    if (plan.aBorrar.indexOf(actuales[i].getHandlerFunction()) === -1) continue;
    ScriptApp.deleteTrigger(actuales[i]);
    borrados++;
  }

  auditar_('DESINSTALAR', 'OK', 'disparadores borrados: ' + borrados);
  SpreadsheetApp.getActive().toast(borrados + ' disparadores retirados', 'Paté', 5);
  return borrados;
}

// ─────────────────────────────────────────────────────────────────────────────
// Bloque M · conectar la hoja con la aplicación
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Resuelve la URL de la PWA desde `PropertiesService` (`URL_PWA`) usando
 * `urlPwaEfectiva`, persistiendo el valor por defecto solo si aún no existe.
 */
function urlPwaInstalador_(propiedades) {
  var actual = propiedades.getProperty(CLAVE_URL_PWA);
  var efectiva = urlPwaEfectiva(actual);
  if (!actual) propiedades.setProperty(CLAVE_URL_PWA, efectiva);
  return efectiva;
}

/**
 * Deja escritas la audiencia (`OAUTH_CLIENT_ID`) y la dirección de la PWA.
 *
 * El Client ID no viaja en la plantilla (E8: va en las propiedades, no en el
 * código): se le pregunta a la propia PWA, por HTTPS, en `/api/configuracion`.
 * Si ya estaba, no se toca —una instalación configurada a mano manda—. Si no
 * se puede leer, se dice y el backend sigue fallando cerrado.
 *
 * @return {string} 'ya estaba' | 'configurado' | 'no se pudo'
 */
function configurarAplicacion_(propiedades) {
  var urlPwa = urlPwaInstalador_(propiedades);
  if (propiedades.getProperty(CLAVE_CLIENTE_OAUTH)) return 'ya estaba';
  try {
    var respuesta = UrlFetchApp.fetch(urlPwa + RUTA_CONFIGURACION_PUBLICA, {
      muteHttpExceptions: true,
      followRedirects: false,
    });
    if (respuesta.getResponseCode() !== 200) return 'no se pudo';
    var cliente = clienteDeConfiguracion(respuesta.getContentText());
    if (!cliente) return 'no se pudo';
    propiedades.setProperty(CLAVE_CLIENTE_OAUTH, cliente);
    return 'configurado';
  } catch (e) {
    console.warn('instalar: no se pudo leer la configuración pública de la PWA');
    return 'no se pudo';
  }
}

/**
 * ¿Esta /exec está publicada y es Paté? Un GET real a `doGet`.
 *
 * Bloque M2 · `ScriptApp.getService().getUrl()` da una dirección aunque no haya
 * ninguna implementación publicada, y el diálogo ofrecía un botón que llevaba
 * a un sitio muerto. Solo vale lo que contesta.
 */
function verificarDespliegue_(url) {
  var limpia = String(url || '').trim();
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{20,}\/exec$/.test(limpia)) return false;
  try {
    var respuesta = UrlFetchApp.fetch(limpia, { muteHttpExceptions: true, followRedirects: true });
    return respuesta.getResponseCode() === 200 && esRespuestaDePate(respuesta.getContentText());
  } catch (e) {
    return false;
  }
}

/**
 * La /exec que hay que usar: la guardada (pegada o comprobada antes) o la que
 * dice Google, pero solo si responde. `detectada` es la que no contestó.
 */
function despliegueVerificado_() {
  var propiedades = PropertiesService.getScriptProperties();
  var candidatas = [propiedades.getProperty(CLAVE_URL_BACKEND), urlDeEsteDespliegue_()];
  var detectada = null;
  for (var i = 0; i < candidatas.length; i++) {
    var c = candidatas[i];
    if (!c) continue;
    if (verificarDespliegue_(c)) {
      if (propiedades.getProperty(CLAVE_URL_BACKEND) !== c) propiedades.setProperty(CLAVE_URL_BACKEND, c);
      return { url: c, detectada: null };
    }
    detectada = detectada || c;
  }
  return { url: null, detectada: detectada };
}

/**
 * Paté ▸ Conectar con la aplicación.
 *
 * Instala primero si hace falta (una copia recién hecha no tiene nada), deja la
 * audiencia escrita y enseña el diálogo de `htmlConexion`: siempre con los
 * pasos para publicar y el campo para pegar la /exec; el botón «Abrir Paté ya
 * conectado» solo si la dirección respondió.
 */
function conectarConLaAplicacion() {
  var propiedades = PropertiesService.getScriptProperties();
  if (!propiedades.getProperty(CLAVE_ID_HOJA)) instalar();
  var urlPwa = urlPwaInstalador_(propiedades);
  var cliente = configurarAplicacion_(propiedades);
  var ui = SpreadsheetApp.getUi();
  if (cliente === 'no se pudo') {
    ui.alert(
      'Paté',
      'No se pudo leer la configuración de la aplicación (' + urlPwa + '). ' +
        'Comprueba la conexión y vuelve a intentarlo.',
      ui.ButtonSet.OK,
    );
    return;
  }
  var estado = despliegueVerificado_();
  var salida = HtmlService.createHtmlOutput(htmlConexion(urlPwa, estado.url, estado.detectada))
    .setWidth(520)
    .setHeight(620);
  ui.showModalDialog(salida, 'Conectar con la aplicación');
}

/**
 * Desde el diálogo: comprobar una /exec pegada por el titular. Si responde, se
 * guarda (también la usan las invitaciones) y se devuelve el enlace.
 */
function verificarDespliegueDesdeDialogo(url) {
  var limpia = String(url || '').trim();
  if (!verificarDespliegue_(limpia)) {
    return {
      ok: false,
      mensaje:
        'Esa dirección no responde como Paté. Comprueba que es la URL de la aplicación web de ESTE proyecto, ' +
        'que la implementación es «Aplicación web» y que su acceso es «Cualquier usuario» (NO «Cualquier usuario con una cuenta de Google»).',
    };
  }
  var propiedades = PropertiesService.getScriptProperties();
  propiedades.setProperty(CLAVE_URL_BACKEND, limpia);
  return { ok: true, enlace: enlaceDeConexion(urlPwaInstalador_(propiedades), limpia) };
}

/** Desde el diálogo: el enlace de conexión, al correo del titular. */
function enviarmeEnlaceDeConexion() {
  var url = despliegueVerificado_().url;
  if (!url) throw new Error('todavía no hay una implementación que responda');
  var propiedades = PropertiesService.getScriptProperties();
  MailApp.sendEmail({
    to: Session.getEffectiveUser().getEmail(),
    subject: ASUNTO_CONEXION,
    body: cuerpoConexion(urlPwaInstalador_(propiedades), url),
  });
  return true;
}

/** Qué hay instalado y qué falta. No cambia nada. */
function mostrarDiagnostico() {
  var hoja = SpreadsheetApp.getActive();
  var existentes = hoja.getSheets().map(function (h) {
    return h.getName();
  });
  var propiedades = PropertiesService.getScriptProperties();
  var ultima = propiedades.getProperty(CLAVE_ULTIMA_INSTALACION);

  var lineas = [
    'Pestañas: ' +
      (NOMBRES_PESTANAS.length - pestanasQueFaltan(existentes).length) +
      ' de ' +
      NOMBRES_PESTANAS.length,
    'Disparadores: ' + ScriptApp.getProjectTriggers().length,
    'Identificador de hoja guardado: ' + (propiedades.getProperty(CLAVE_ID_HOJA) ? 'sí' : 'NO'),
    'Cliente OAuth configurado: ' + (propiedades.getProperty(CLAVE_CLIENTE_OAUTH) ? 'sí' : 'NO'),
    'Versión de esquema: ' + VERSION_ESQUEMA,
    'Última instalación: ' + (ultima || 'ninguna'),
  ];

  SpreadsheetApp.getUi().alert('Diagnóstico de Paté', lineas.join('\n'), SpreadsheetApp.getUi().ButtonSet.OK);
}

// ─────────────────────────────────────────────────────────────────────────────
// Lo que ejecutan los disparadores
// ─────────────────────────────────────────────────────────────────────────────

/**
 * NINGUNO DE ESTOS TRES PUEDE LANZAR UNA EXCEPCIÓN.
 *
 * Cuando un disparador falla, Apps Script le manda un correo al dueño del
 * script. Un disparador horario que falla son veinticuatro correos al día
 * diciendo lo mismo, y a la tercera mañana el titular desinstala la aplicación.
 *
 * Así que lo que todavía no existe **no se intenta**: se registra y se sale.
 */

/** Deja constancia de una apertura. Es la prueba de vida de los disparadores. */
function registrarApertura() {
  try {
    auditar_('APERTURA', 'OK', '');
  } catch (err) {
    // Ni siquiera esto puede tumbar el disparador.
  }
}

/**
 * Fase 5 · Mantenimiento diario idempotente (sin añadir ámbitos en `appsscript.json`):
 *   1. Limpieza de archivos en `Paté · Salud Familiar/Temporal` con más de 7 días.
 *   2. Respaldo semanal automático restaurable (`respaldo-AAAA-MM-DD.json`, sin
 *      secretos ni tokens) en `Paté · Salud Familiar/Respaldos`, conservando
 *      únicamente las últimas 8 copias automáticas.
 *   3. Control de cuota `MailApp` (margen mínimo de 10 correos) y registro en
 *      `AUDITORIA` sin PHI, aislando errores por subtarea.
 */
function tareaDiaria() {
  var ahoraMs = Date.now();
  var resumen = {
    temporalEliminados: 0,
    respaldoEstado: 'OMITIDO',
    respaldosDepurados: 0,
    cuotaCorreoDisponible: false,
    recordatoriosEnviados: 0,
    recordatoriosOmitidos: 0,
    recordatoriosSinCuota: 0,
    errores: [],
  };

  // Subtarea 1 · Limpieza de `Temporal` (> 7 días) vía Drive v3 (`drive.file`).
  try {
    resumen.temporalEliminados = limpiarCarpetaTemporal_(ahoraMs);
  } catch (errTmp) {
    resumen.errores.push('TEMPORAL');
    console.warn('tareaDiaria: fallo en limpieza de Temporal');
  }

  // Subtarea 2 · Respaldo semanal automático idempotente + retención de 8 copias.
  try {
    var rRespaldo = ejecutarRespaldoSemanal_(ahoraMs);
    resumen.respaldoEstado = rRespaldo.estado;
    resumen.respaldosDepurados = rRespaldo.depurados;
  } catch (errResp) {
    resumen.respaldoEstado = 'ERROR';
    resumen.errores.push('RESPALDO');
    console.warn('tareaDiaria: fallo en respaldo semanal');
  }

  // Subtarea 3 · Control de margen mínimo de cuota `MailApp` (>= 10 correos libres).
  try {
    var cuota = MailApp.getRemainingDailyQuota();
    resumen.cuotaCorreoDisponible = puedeEnviarCorreoRutinario(cuota, MARGEN_CUOTA_CORREO_DIARIO);
  } catch (errCuota) {
    resumen.errores.push('CUOTA_CORREO');
  }

  // Subtarea 4 · Recordatorios consolidados D-1 cero spam (citas SCHEDULED y controles humanos).
  try {
    var rD1 = ejecutarRecordatoriosDiaAntes_(ahoraMs);
    resumen.recordatoriosEnviados = rD1.enviados;
    resumen.recordatoriosOmitidos = rD1.omitidos;
    resumen.recordatoriosSinCuota = rD1.sinCuota;
  } catch (errD1) {
    resumen.errores.push('RECORDATORIOS_D1');
    console.warn('tareaDiaria: fallo en recordatorios D-1');
  }

  try {
    auditar_(
      'TAREA_DIARIA',
      resumen.errores.length === 0 ? 'OK' : 'PARCIAL',
      JSON.stringify(resumen),
      '',
      'SISTEMA',
      '',
    );
  } catch (errAud) {
    // Silencio a propósito: nunca lanzar excepciones desde un disparador programado.
  }
}

/** Busca una subcarpeta directa por nombre bajo `padre`, creándola solo si `crearSiFalta` es true. */
function subcarpetaPorNombre_(padre, nombre, crearSiFalta) {
  var q =
    "mimeType = 'application/vnd.google-apps.folder' and name = '" +
    nombre.replace(/'/g, "\\'") +
    "' and '" +
    padre.id +
    "' in parents and trashed = false";
  var res = Drive.Files.list({ q: q, fields: 'files(id,name)' });
  if (res.files && res.files.length > 0) return res.files[0];
  return crearSiFalta ? crearCarpeta_(nombre, padre) : null;
}

/** Lista los archivos (no carpetas) dentro de una carpeta de Drive v3. */
function listarArchivosDeCarpeta_(carpetaId) {
  var archivos = [];
  var pageToken = null;
  do {
    var params = {
      q:
        "'" +
        carpetaId +
        "' in parents and trashed = false and mimeType != 'application/vnd.google-apps.folder'",
      fields: 'nextPageToken,files(id,name,modifiedTime)',
      pageSize: 100,
    };
    if (pageToken) params.pageToken = pageToken;
    var res = Drive.Files.list(params);
    if (res.files && res.files.length > 0) {
      for (var i = 0; i < res.files.length; i++) archivos.push(res.files[i]);
    }
    pageToken = res.nextPageToken || null;
  } while (pageToken);
  return archivos;
}

/** Retira archivos vencidos de `Paté · Salud Familiar/Temporal` (> 7 días). */
function limpiarCarpetaTemporal_(ahoraMs) {
  var raiz = carpetaRaiz_();
  var temporal = subcarpetaPorNombre_(raiz, 'Temporal', false);
  if (!temporal) return 0;
  var archivos = listarArchivosDeCarpeta_(temporal.id);
  var vencidos = archivosTemporalesVencidos(archivos, ahoraMs, DIAS_RETENCION_TEMPORAL);
  var eliminados = 0;
  for (var i = 0; i < vencidos.length; i++) {
    Drive.Files.update({ trashed: true }, vencidos[i]);
    eliminados++;
  }
  return eliminados;
}

/**
 * Respaldo semanal idempotente en `Paté · Salud Familiar/Respaldos`:
 *   - Solo corre los domingos o si pasaron >= 7 días desde `CLAVE_ULTIMO_RESPALDO`.
 *   - Nunca duplica si ya se ejecutó hoy o si ya existe `respaldo-AAAA-MM-DD.json`.
 *   - Excluye secretos/tokens (`construirRespaldoRestaurable`) y aplica retención de 8 copias.
 */
function ejecutarRespaldoSemanal_(ahoraMs) {
  var propiedades = PropertiesService.getScriptProperties();
  var ultimaFecha = propiedades.getProperty(CLAVE_ULTIMO_RESPALDO);
  var decision = debeCrearRespaldoSemanal(ahoraMs, ultimaFecha);
  if (!decision.ejecutar) {
    return { estado: decision.motivo, depurados: 0 };
  }

  var raiz = carpetaRaiz_();
  var carpetaRespaldos = subcarpetaPorNombre_(raiz, 'Respaldos', true);
  var existentes = listarArchivosDeCarpeta_(carpetaRespaldos.id);
  var nombreArchivo = nombreArchivoRespaldo(decision.fechaDia);

  var yaExisteArchivo = false;
  for (var i = 0; i < existentes.length; i++) {
    if (existentes[i].name === nombreArchivo) {
      yaExisteArchivo = true;
      break;
    }
  }

  if (!yaExisteArchivo) {
    var hoja = abrirHoja_();
    var tablas = {};
    for (var p = 0; p < PESTANAS.length; p++) {
      var nombrePestana = PESTANAS[p].nombre;
      var pestana = hoja.getSheetByName(nombrePestana);
      if (!pestana || pestana.getLastRow() === 0 || pestana.getLastColumn() === 0) {
        tablas[nombrePestana] = [];
        continue;
      }
      tablas[nombrePestana] = pestana
        .getRange(1, 1, pestana.getLastRow(), pestana.getLastColumn())
        .getValues();
    }

    var respaldo = construirRespaldoRestaurable({
      fechaDia: decision.fechaDia,
      creadoEnIso: ahoraISO_(),
      versionEsquema: VERSION_ESQUEMA,
      versionContrato: VERSION_CONTRATO,
      tablas: tablas,
    });

    var blob = Utilities.newBlob(JSON.stringify(respaldo), 'application/json', nombreArchivo);
    Drive.Files.create(
      {
        name: nombreArchivo,
        mimeType: 'application/json',
        parents: [carpetaRespaldos.id],
      },
      blob,
    );
  }

  propiedades.setProperty(CLAVE_ULTIMO_RESPALDO, decision.fechaDia);

  // Retención automática: conservar solo las últimas 8 copias automáticas.
  var actualizados = listarArchivosDeCarpeta_(carpetaRespaldos.id);
  var aBorrar = respaldosExcedentesABorrar(actualizados, MAX_RESPALDOS_AUTOMATICOS);
  var depurados = 0;
  for (var j = 0; j < aBorrar.length; j++) {
    Drive.Files.update({ trashed: true }, aBorrar[j]);
    depurados++;
  }

  return { estado: yaExisteArchivo ? 'YA_EXISTIA_ARCHIVO' : 'CREADO', depurados: depurados };
}

/**
 * Envía a lo sumo un correo consolidado por destinatario autorizado (`titular` +
 * `responsable_email` activo en `ACCESO`) cuando mañana hay citas `SCHEDULED` o
 * controles humanos pendientes, respetando idempotencia y cuota diaria `MailApp`.
 */
function ejecutarRecordatoriosDiaAntes_(ahoraMs) {
  var propiedades = PropertiesService.getScriptProperties();
  var fechaObjetivo = fechaMananaBogota(ahoraMs, OFFSET_BOGOTA_MINUTOS);
  var hoja = abrirHoja_();

  var leerTabla = function (nombre) {
    var p = hoja.getSheetByName(nombre);
    if (!p || p.getLastRow() === 0 || p.getLastColumn() === 0) return [];
    return p.getRange(1, 1, p.getLastRow(), p.getLastColumn()).getValues();
  };

  var filasConfig = leerTabla('CONFIG');
  var emailTitular = '';
  if (filasConfig.length >= 2 && Array.isArray(filasConfig[1])) {
    var idxTitular = 2;
    if (Array.isArray(filasConfig[0])) {
      for (var c = 0; c < filasConfig[0].length; c++) {
        if (String(filasConfig[0][c] || '').trim().toLowerCase() === 'email_titular') {
          idxTitular = c;
          break;
        }
      }
    }
    emailTitular = String(filasConfig[1][idxTitular] || '').trim();
  }

  var yaEnviados = parsearRegistroEnviadosD1(
    propiedades.getProperty(CLAVE_RECORDATORIOS_D1),
    fechaObjetivo,
  );

  var plan = planificarRecordatoriosDiaAntes({
    fechaObjetivo: fechaObjetivo,
    filasPacientes: leerTabla('PACIENTES'),
    filasCitas: leerTabla('CITAS'),
    filasControles: leerTabla('CONTROLES'),
    filasAcceso: leerTabla('ACCESO'),
    emailTitular: emailTitular,
    yaEnviados: yaEnviados,
    offsetMinutos: OFFSET_BOGOTA_MINUTOS,
    urlPwa: urlPwaEfectiva(propiedades.getProperty('URL_PWA')),
  });

  if (plan.envios.length === 0) {
    return { enviados: 0, omitidos: plan.omitidosPorDuplicado, sinCuota: 0 };
  }

  var acumuladas = yaEnviados.slice();
  var enviados = 0;
  var sinCuota = 0;

  for (var i = 0; i < plan.envios.length; i++) {
    var envio = plan.envios[i];
    var cuota = MailApp.getRemainingDailyQuota();
    if (!puedeEnviarCorreoRutinario(cuota, MARGEN_CUOTA_CORREO_DIARIO)) {
      sinCuota += plan.envios.length - i;
      break;
    }

    MailApp.sendEmail({
      to: envio.destinatario,
      subject: envio.asunto,
      body: envio.cuerpo,
      name: 'Paté · Salud Familiar',
    });

    propiedades.setProperty(
      CLAVE_RECORDATORIOS_D1,
      actualizarRegistroEnviadosD1(acumuladas, fechaObjetivo, envio.claves),
    );
    acumuladas = acumuladas.concat(envio.claves);
    enviados++;
  }

  return { enviados: enviados, omitidos: plan.omitidosPorDuplicado, sinCuota: sinCuota };
}

/**
 * Escaneo de correo entrante.
 *
 * Hasta E11 no hace nada, y no puede hacerlo: el manifiesto **no declara
 * ámbito de Gmail a propósito**, porque `gmail.readonly` es restringido y
 * obligaría a cada titular a volver a autorizar con una pantalla mucho más
 * seria. Cuando esa función llegue, será una decisión con su propio coste.
 */
function tareaHoraria() {
  try {
    auditar_('TAREA_HORARIA', 'PENDIENTE', 'Se implementa en E11');
  } catch (err) {
    // Silencio a propósito: ver el comentario de arriba.
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Auxiliares
// ─────────────────────────────────────────────────────────────────────────────

function ahoraISO_() {
  return new Date().toISOString();
}

/** Crea una pestaña con sus encabezados y la fila congelada. */
function crearPestana_(hoja, nombre) {
  var encabezados = encabezadosDe(nombre);
  if (!encabezados) throw new Error('PESTANA_DESCONOCIDA: ' + nombre);

  var pestana = hoja.insertSheet(nombre);
  pestana.getRange(1, 1, 1, encabezados.length).setValues([encabezados]);
  pestana.setFrozenRows(1);
  pestana.getRange(1, 1, 1, encabezados.length).setFontWeight('bold');
  return pestana;
}

/**
 * Pone al día la fila 1 de las pestañas que ya estaban (E10).
 *
 * Solo reescribe cuando el esquema **extiende por el final** lo que hay. Si los
 * encabezados divergen en cualquier posición, no toca nada y lo deja dicho en
 * el registro: eso no es una hoja vieja, es una hoja que alguien editó a mano,
 * y reescribir su fila 1 renombraría columnas con datos dentro sin moverlos.
 *
 * La decisión está en `Instalacion.gs`, generado desde `planInstalacion.ts`,
 * donde tiene pruebas. Aquí solo se escribe.
 */
function repararEncabezadosExistentes_(hoja, existentes) {
  var reparadas = 0;

  for (var i = 0; i < existentes.length; i++) {
    var nombre = existentes[i];
    var pestana = hoja.getSheetByName(nombre);
    if (!pestana || pestana.getLastColumn() === 0) continue;

    var actuales = pestana.getRange(1, 1, 1, pestana.getLastColumn()).getValues()[0];
    var veredicto = repararEncabezados(nombre, actuales);

    if (veredicto.accion === 'DIVERGEN') {
      console.warn(
        'encabezados de ' + nombre + ' editados a mano en la columna ' + veredicto.posicion +
          ': se esperaba «' + veredicto.esperado + '» y hay «' + veredicto.encontrado + '». No se toca.',
      );
      continue;
    }

    if (veredicto.accion !== 'REESCRIBIR') continue;

    var fila = veredicto.encabezados;
    pestana.getRange(1, 1, 1, fila.length).setValues([fila]);
    pestana.getRange(1, 1, 1, fila.length).setFontWeight('bold');
    reparadas++;
    console.info(
      nombre + ': ' + veredicto.columnasNuevas.length + ' columnas nuevas (' +
        veredicto.columnasNuevas.join(', ') + ')',
    );
  }

  return reparadas;
}

/** Escribe `CONFIG` conservando el identificador de familia si ya existía. */
function escribirConfig_(hoja, emailTitular) {
  var pestana = hoja.getSheetByName('CONFIG');
  var encabezados = encabezadosDe('CONFIG');
  var existente = pestana.getLastRow() > 1 ? pestana.getRange(2, 1, 1, encabezados.length).getValues()[0] : null;

  var familiaId = existente && existente[0] ? existente[0] : 'fam-' + Utilities.getUuid().slice(0, 8);
  var nombreFamilia = existente && existente[1] ? existente[1] : 'Mi familia';
  var creadaEn = existente && existente[3] ? existente[3] : ahoraISO_();
  var sucesor = existente && existente[5] ? existente[5] : '';

  pestana
    .getRange(2, 1, 1, encabezados.length)
    .setValues([
      sanitizarFilaHoja([familiaId, nombreFamilia, emailTitular, creadaEn, VERSION_ESQUEMA, sucesor]),
    ]);
}

/** Asegura la fila del titular en ACCESO, sin duplicarla ni degradarla. */
function asegurarTitular_(hoja, emailTitular) {
  var pestana = hoja.getSheetByName('ACCESO');
  var encabezados = encabezadosDe('ACCESO');
  var filas = pestana.getLastRow() > 1 ? pestana.getRange(2, 1, pestana.getLastRow() - 1, 1).getValues() : [];

  for (var i = 0; i < filas.length; i++) {
    if (normalizarEmail(filas[i][0]) === normalizarEmail(emailTitular)) return;
  }

  var fila = new Array(encabezados.length).fill('');
  fila[0] = emailTitular;
  fila[1] = 'TITULAR';
  fila[2] = '*';
  fila[4] = 'ACTIVO';
  fila[8] = ahoraISO_();
  pestana.appendRow(sanitizarFilaHoja(fila));
}

/** Siembra una pestaña solo si está vacía. Devuelve cuántas filas escribió. */
function sembrarSiVacia_(hoja, nombre, filas) {
  var pestana = hoja.getSheetByName(nombre);
  if (!pestana || pestana.getLastRow() > 1) return 0;
  if (!filas.length) return 0;
  pestana.getRange(2, 1, filas.length, filas[0].length).setValues(filas);
  return filas.length;
}

/**
 * La carpeta raíz en el Drive del titular, creándola si hace falta.
 *
 * Con `drive.file` el script solo ve lo que él mismo creó, así que esta
 * búsqueda encuentra la carpeta de una instalación anterior y nada más. Es
 * justo lo que hace falta para ser idempotente sin husmear el Drive ajeno.
 */
function carpetaRaiz_() {
  var encontradas = Drive.Files.list({
    q: "mimeType = 'application/vnd.google-apps.folder' and name = '" + CARPETA_RAIZ + "' and trashed = false",
    fields: 'files(id,name)',
  });
  if (encontradas.files && encontradas.files.length > 0) return encontradas.files[0];
  return crearCarpeta_(CARPETA_RAIZ, null);
}

function listarSubcarpetas_(raiz) {
  var hijas = Drive.Files.list({
    q: "mimeType = 'application/vnd.google-apps.folder' and '" + raiz.id + "' in parents and trashed = false",
    fields: 'files(id,name)',
  });
  return (hijas.files || []).map(function (f) {
    return f.name;
  });
}

function crearCarpeta_(nombre, padre) {
  var cuerpo = { name: nombre, mimeType: 'application/vnd.google-apps.folder' };
  if (padre) cuerpo.parents = [padre.id];
  // Un solo argumento: la forma con `media` nula y `optionalArgs` es la que
  // más a menudo falla, y aquí no se sube ningún contenido. La respuesta por
  // defecto de Drive v3 ya trae `id` y `name`, que es todo lo que se usa.
  return Drive.Files.create(cuerpo);
}

/** Traduce una especificación de disparador a la API de `ScriptApp`. */
function crearDisparador_(especificacion) {
  if (especificacion.tipo === 'ALAPERTURA') {
    return ScriptApp.newTrigger(especificacion.funcion)
      .forSpreadsheet(SpreadsheetApp.getActive())
      .onOpen()
      .create();
  }
  if (especificacion.tipo === 'DIARIO') {
    return ScriptApp.newTrigger(especificacion.funcion)
      .timeBased()
      .everyDays(1)
      .atHour(especificacion.hora)
      .create();
  }
  return ScriptApp.newTrigger(especificacion.funcion).timeBased().everyHours(1).create();
}

/**
 * Una línea en `AUDITORIA`.
 *
 * Solo se añade; nunca se edita ni se borra. Y nunca lleva contenido clínico:
 * registra quién hizo qué, no qué le pasó a un paciente. Eso es `HISTORIAL`.
 *
 * Cuando se invoca desde una petición Web App, `emailActor` trae el correo
 * verificado del `id_token` o ticket (`acceso.email` / `identidad.email`), de
 * modo que la fila nunca atribuya por error las acciones de un familiar a la
 * cuenta del titular que desplegó el script.
 */
function auditar_(accion, resultado, detalle, emailActor, entidad, entidadId) {
  var id = PropertiesService.getScriptProperties().getProperty(CLAVE_ID_HOJA);
  var hoja = id ? abrirHoja_() : SpreadsheetApp.getActive();
  if (!hoja) return;
  var pestana = hoja.getSheetByName('AUDITORIA');
  if (!pestana) return;

  var ejecutor = '';
  if (!emailActor) {
    try {
      ejecutor = Session.getEffectiveUser().getEmail();
    } catch (e) {
      ejecutor = '';
    }
  }

  var fila = construirFilaAuditoria({
    id: 'aud-' + Utilities.getUuid().slice(0, 8),
    momento: ahoraISO_(),
    emailActor: emailActor,
    emailEjecutor: ejecutor,
    accion: accion,
    entidad: entidad || 'SISTEMA',
    entidadId: entidadId || '',
    resultado: resultado,
    detalle: detalle || '',
  });
  pestana.appendRow(fila);
}
