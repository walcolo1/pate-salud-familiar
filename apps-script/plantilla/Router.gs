/**
 * Router.gs — la puerta única (Bloque E, E6)
 * ════════════════════════════════════════════════════════════════════════════
 *
 * Todo entra por `doPost` y pasa por la misma cadena, sin saltos:
 *
 *   cuerpo → verificarIdentidad (E3) → resolverAccesoLocal (E4) → puede (E5)
 *
 * Una sola puerta es una sola puerta que auditar. No hay función expuesta al
 * exterior que se salte un eslabón.
 *
 * QUÉ HAY AQUÍ Y QUÉ NO
 * ─────────────────────
 * Aquí están las llamadas a la hoja, el cerrojo y las propiedades. La cadena en
 * sí vive en `Despacho.gs`, generado desde `src/lib/router.ts`, donde se puede
 * provocar con dobles lo que aquí no: un token rechazado, un acceso revocado,
 * un cerrojo ocupado.
 *
 * EL CUERPO LLEGA COMO `text/plain`
 * ─────────────────────────────────
 * Por costumbre prudente, no por necesidad: E0-bis midió que `application/json`
 * también cruza. Se lee con `JSON.parse` igual.
 */

/*
 * La versión del contrato NO se declara aquí: viene de `Despacho.gs`, generado
 * desde `src/lib/router.ts`. Dos copias de un número de versión divergen, y la
 * que miente es siempre la que alguien consulta para saber qué hay desplegado.
 */

/** Cuánto espera el cerrojo de un lote antes de rendirse. */
var ESPERA_LOTE_MS = 15000;
/** Token crudo de la petición en curso, para `validarSesion` y `cerrarSesion`. */
var TOKEN_EN_CURSO_ = null;

// ─────────────────────────────────────────────────────────────────────────────
// Entrada
// ─────────────────────────────────────────────────────────────────────────────

function doPost(e) {
  var solicitud = leerSolicitud(e && e.postData ? e.postData.contents : null);
  if (!solicitud) return responder({ ok: false, error: 'ERROR_PAYLOAD' });

  limpiarCacheHojaEnCurso_();
  TOKEN_EN_CURSO_ = typeof solicitud.idToken === 'string' ? solicitud.idToken : null;
  try {
    var respuesta = despacharPeticion(solicitud, dependencias_());
    return responder(respuesta);
  } finally {
    TOKEN_EN_CURSO_ = null;
    limpiarCacheHojaEnCurso_();
  }
}

/**
 * `doGet` solo dice que hay algo vivo aquí.
 *
 * No recibe token, así que **no puede contar nada**: ni el correo del titular,
 * ni el identificador de la hoja, ni la revisión. Sirve para abrir la URL en el
 * navegador y ver que la implementación responde.
 */
function doGet() {
  return responder({ ok: true, data: { version: VERSION_CONTRATO } });
}

function responder(objeto) {
  return ContentService.createTextOutput(JSON.stringify(objeto)).setMimeType(
    ContentService.MimeType.JSON,
  );
}

/** Ata las funciones reales a la cadena pura. */
function dependencias_() {
  return {
    verificarIdentidad: verificarIdentidad,
    // Bloque O · el alcance incluye las mascotas a cargo de quien ya alcanza.
    resolverAcceso: function (email) {
      return ampliarConMascotasACargo(resolverAccesoLocal(email), mascotasACargo_());
    },
    puede: puede,
    manejadores: MANEJADORES,
    registrar: function (evento, detalle) {
      console.warn('router: ' + evento + ' · ' + detalle);
    },
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Manejadores
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Qué hace cada acción, **ya autorizada**.
 *
 * Todos reciben `(payload, acceso, identidad)`. Solo `aceptarInvitacion` usa el
 * tercer argumento, y no le queda otra: llega con el acceso en `null`.
 *
 * Ninguno de estos vuelve a comprobar identidad ni rol: para cuando se les
 * llama, la cadena ya pasó. Lo que sí hacen las mutaciones es revalidar el
 * alcance mutación a mutación, porque un lote puede tocar a varios pacientes y
 * el permiso de la acción solo autorizó el verbo de entrada.
 */
var MANEJADORES = {
  /** Prueba de vida. No lee nada y no cuenta nada. */
  ping: function () {
    return { version: VERSION_CONTRATO, esquema: VERSION_ESQUEMA };
  },

  obtenerRevision: function () {
    return { revision: revisionActual_() };
  },

  listarPacientes: function (payload, acceso) {
    registrarAcceso(acceso.email);
    var filas = leerPestana_('PACIENTES');
    var cols = columnasDe_('PACIENTES');
    var visibles = [];
    for (var i = 0; i < filas.length; i++) {
      var id = String(filas[i][cols.id] || '').trim();
      // El alcance se aplica aquí también: listar es una lectura, y una lista
      // completa ya dice quién existe en esta familia.
      if (id && alcanza(acceso, id)) visibles.push(filas[i]);
    }
    return { filas: visibles, revision: revisionActual_() };
  },

  /**
   * Expediente completo en una sola llamada para cualquier rol activo, con
   * filtrado fila a fila en servidor (`armarExpedienteLeido`) y `miAcceso`.
   */
  leerExpediente: function (payload, acceso) {
    registrarAcceso(acceso.email);
    return armarExpedienteLeido(acceso, revisionActual_(), leerPestana_);
  },

  verCatalogos: function () {
    return {
      vacunas: leerPestana_('CATALOGO_VACUNAS'),
      dominios: leerPestana_('DOMINIOS_AUTORIZADOS'),
    };
  },

  consultar: function (payload, acceso) {
    var tabla = String(payload.tabla || '');
    if (!verboDeTabla(tabla)) throw new Error('PAYLOAD: tabla no consultable');

    var pacienteId = String(payload.pacienteId || '').trim();
    if (!alcanza(acceso, pacienteId)) throw new Error('PERMISO');

    var cols = columnasDe_(tabla);
    var filas = leerPestana_(tabla);
    var suyas = [];
    for (var i = 0; i < filas.length; i++) {
      if (String(filas[i][cols.paciente_id] || '').trim() === pacienteId) suyas.push(filas[i]);
    }
    return { tabla: tabla, filas: suyas, revision: revisionActual_() };
  },

  /**
   * Fase 2 · Sube un archivo clínico al Drive soberano del titular y registra
   * su fila en `DOCUMENTOS` sin exponer enlaces públicos ni permisos en Drive.
   */
  subirDocumento: function (payload, acceso) {
    return ejecutarSubidaDocumento_(payload, acceso);
  },

  /**
   * Fase 2 · Descarga un archivo clínico verificando antes su pertenencia y
   * vigencia en `DOCUMENTOS` (blindaje anti-IDOR).
   */
  descargarDocumento: function (payload, acceso) {
    return ejecutarDescargaDocumento_(payload, acceso);
  },

  /**
   * Fase 2 · Crea o actualiza de forma no bloqueante el evento de una cita en
   * el calendario principal del titular.
   */
  sincronizarCitaCalendario: function (payload, acceso) {
    return ejecutarSincronizacionCalendario_(payload, acceso);
  },

  aplicar: function (payload, acceso) {
    return aplicar(acceso, payload.mutaciones);
  },

  /**
   * Registra en `AUDITORIA` la aceptación informada del tratamiento de datos
   * sensibles de salud (Ley 1581 de 2012) con el correo verificado del actor.
   */
  registrarConsentimiento: function (payload, acceso) {
    var detalle = detalleConsentimientoDatos(payload, acceso.rol);
    auditar_('CONSENTIMIENTO_LEY_1581', 'OK', detalle, acceso.email, 'ACCESO', acceso.email);
    registrarAcceso(acceso.email);
    return { registrado: true, detalle: detalle };
  },

  /**
   * Invitar genera el token, escribe la fila y manda el correo (E7).
   *
   * Ya no es un `mutarAcceso` pelado: una fila con estado INVITADO y sin token
   * no deja entrar a nadie, así que invitar sin enviar nada no invitaba.
   */
  invitar: function (payload, acceso) {
    return invitar(payload, acceso);
  },

  /**
   * Canjear una invitación. La única acción con identidad y sin acceso.
   *
   * Recibe la identidad porque no tiene acceso del que sacar el correo: el
   * suyo sale del `id_token` y de ningún otro sitio.
   */
  aceptarInvitacion: function (payload, acceso, identidad) {
    return aceptarInvitacion(payload, acceso, identidad);
  },

  /**
   * Sesión persistente: cambia un `id_token` (o un ticket a punto de
   * caducar) por un ticket de 30 días. Ver `Auth.gs`.
   */
  abrirSesion: function (payload, acceso, identidad) {
    registrarAcceso(acceso.email);
    return abrirSesion(payload, acceso, identidad);
  },
  validarSesion: function (payload, acceso, identidad) {
    registrarAcceso(acceso.email);
    return validarSesion(payload, acceso, identidad, TOKEN_EN_CURSO_);
  },
  cerrarSesion: function (payload, acceso, identidad) {
    return cerrarSesion(payload, acceso, identidad, TOKEN_EN_CURSO_);
  },
  cambiarRol: function (payload, acceso) {
    return mutarAcceso('CAMBIAR_ROL', payload, acceso);
  },
  revocar: function (payload, acceso) {
    return mutarAcceso('REVOCAR', payload, acceso);
  },

  /**
   * Bloque L · la lista de Ajustes: `ACCESO` sin los hashes de los tokens.
   * `resumenAccesos` (de `invitaciones.ts`) decide qué sale y cómo.
   */
  listarAccesos: function () {
    var encabezados = encabezadosDe('ACCESO') || [];
    var filas = leerPestana_('ACCESO');
    var objetos = [];
    for (var i = 0; i < filas.length; i++) {
      var o = {};
      for (var c = 0; c < encabezados.length; c++) o[encabezados[c]] = filas[i][c];
      objetos.push(o);
    }
    return { accesos: resumenAccesos(objetos, Date.now()) };
  },

  verAuditoria: function () {
    return { filas: leerPestana_('AUDITORIA') };
  },

  exportar: function (payload, acceso) {
    registrarAcceso(acceso.email);
    var salida = {};
    for (var i = 0; i < PESTANAS.length; i++) {
      salida[PESTANAS[i].nombre] = leerPestana_(PESTANAS[i].nombre);
    }
    return { esquema: VERSION_ESQUEMA, revision: revisionActual_(), tablas: salida };
  },

  /**
   * La dirección de la hoja, para el botón de Ajustes. Solo el titular.
   *
   * Se arma con el ID que guardó `instalar()` en vez de abrir la hoja: abrirla
   * cuesta segundos para devolver una cadena que ya se tiene.
   */
  verHoja: function () {
    var id = PropertiesService.getScriptProperties().getProperty(CLAVE_ID_HOJA);
    if (!id) throw new Error('sin ID_HOJA: la instalación no terminó');
    return { url: 'https://docs.google.com/spreadsheets/d/' + id + '/edit' };
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// aplicar: el lote transaccional
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Aplica un lote de mutaciones, o ninguna.
 *
 * EL ORDEN ES LO QUE LO HACE TRANSACCIONAL
 *
 *   1. Validar el lote **entero** con `puede()`, antes de tocar nada. Escribir
 *      tres mutaciones y descubrir en la cuarta que falta permiso deja el
 *      expediente a medias, y un expediente a medias es peor que uno sin
 *      cambiar: nadie sabe qué entró y qué no.
 *   2. Tomar el cerrojo.
 *   3. Escribir, agrupando por pestaña con un solo `setValues` cada una. Una
 *      llamada por fila sería el camino más rápido a los 6 minutos.
 *   4. Subir la revisión **una vez por lote**, no una por fila.
 *   5. Dejar traza anonimizada.
 *
 * Apps Script no tiene transacciones sobre una hoja, así que esto no es
 * atómico de verdad: si falla a mitad del paso 3, quedan filas escritas. Lo que
 * sí garantiza es que **nunca se escribe nada sin haber autorizado todo**, que
 * es el fallo que importa.
 */
function aplicar(acceso, mutaciones) {
  // Bloque O · la especie la dice `PACIENTES`, no el cliente.
  mutaciones = fijarEspecies(mutaciones || [], especiePorPaciente_());
  var validacion = validarLote(acceso, mutaciones, puede);
  if (!validacion.ok) {
    registrarDenegacion_('lote rechazado en la posición ' + validacion.indice);
    throw new Error(validacion.error === 'PERMISO_INSUFICIENTE' ? 'PERMISO' : 'PAYLOAD');
  }

  var cerrojo = LockService.getScriptLock();
  if (!cerrojo.tryLock(ESPERA_LOTE_MS)) throw new Error('OCUPADO');

  try {
    var porTabla = agruparPorTabla_(mutaciones);
    var escritas = 0;

    var tablas = Object.keys(porTabla);
    for (var i = 0; i < tablas.length; i++) {
      escritas += anexarFilas_(tablas[i], porTabla[tablas[i]]);
    }

    var revision = subirRevision_();
    auditar_('APLICAR', 'OK', trazaDeLote(mutaciones), acceso.email, 'EXPEDIENTE', '');
    registrarAcceso(acceso.email);

    return { aplicadas: escritas, revision: revision };
  } finally {
    cerrojo.releaseLock();
  }
}

function agruparPorTabla_(mutaciones) {
  var porTabla = {};
  for (var i = 0; i < mutaciones.length; i++) {
    var m = mutaciones[i];
    var tabla = String(m.tabla);
    if (!porTabla[tabla]) porTabla[tabla] = [];
    porTabla[tabla].push(m.fila || {});
  }
  return porTabla;
}

/**
 * Escribe varias filas de una pestaña en una sola llamada.
 *
 * Los valores se colocan **por nombre de columna**, nunca por el orden en que
 * vinieran en el objeto: un cliente que mandara las claves en otro orden
 * desplazaría las columnas sin que nada fallara. Toda celda pasa por
 * `sanitizarFilaHoja` para impedir inyección de fórmulas en Sheets.
 */
function anexarFilas_(tabla, objetos) {
  var encabezados = encabezadosDe(tabla);
  if (!encabezados) throw new Error('PAYLOAD: pestaña desconocida');

  var hoja = abrirHoja_();
  var pestana = hoja.getSheetByName(tabla);
  if (!pestana) throw new Error('PAYLOAD: pestaña ausente');

  var ahora = new Date().toISOString();
  var matriz = [];
  for (var i = 0; i < objetos.length; i++) {
    var fila = [];
    for (var c = 0; c < encabezados.length; c++) {
      var columna = encabezados[c];
      var valor = objetos[i][columna];
      if (columna === 'creado_en' || columna === 'actualizado_en') valor = valor || ahora;
      if (columna === 'borrado_en' && valor === undefined) valor = '';
      var crudo = valor === undefined || valor === null ? '' : valor;
      fila.push(crudo);
    }
    matriz.push(sanitizarFilaHoja(fila, tabla, encabezados));
  }

  if (matriz.length === 0) return 0;
  var filaInicial = pestana.getLastRow() + 1;
  // Limpiar antes de escribir cualquier formato de fecha heredado en `valor`
  // manteniendo `General` (no `@`) para preservar números reales y el escape `'`.
  if (tabla === 'EXAMENES_RESULTADOS') {
    var colValor = encabezados.indexOf('valor');
    if (colValor !== -1) {
      pestana.getRange(filaInicial, colValor + 1, matriz.length, 1).setNumberFormat('General');
    }
  }
  pestana.getRange(filaInicial, 1, matriz.length, encabezados.length).setValues(matriz);
  return matriz.length;
}

// ─────────────────────────────────────────────────────────────────────────────
// Revisión y lectura
// ─────────────────────────────────────────────────────────────────────────────

function revisionActual_() {
  return revisionDesde(PropertiesService.getScriptProperties().getProperty(CLAVE_REVISION));
}

/** Sube la revisión. Se llama una vez por lote, dentro del cerrojo. */
function subirRevision_() {
  var propiedades = PropertiesService.getScriptProperties();
  var siguiente = siguienteRevision(propiedades.getProperty(CLAVE_REVISION));
  propiedades.setProperty(CLAVE_REVISION, String(siguiente));
  return siguiente;
}

/** Las filas de una pestaña, sin la de encabezados. */
function leerPestana_(nombre) {
  var pestana = abrirHoja_().getSheetByName(nombre);
  if (!pestana || pestana.getLastRow() < 2) return [];
  return pestana.getRange(2, 1, pestana.getLastRow() - 1, pestana.getLastColumn()).getValues();
}

/** Posición de cada columna, por nombre. Nunca índices a mano. */
function columnasDe_(tabla) {
  var encabezados = encabezadosDe(tabla) || [];
  var posiciones = {};
  for (var i = 0; i < encabezados.length; i++) posiciones[encabezados[i]] = i;
  return posiciones;
}

/** Bloque O · Mascotas y su responsable, de `PERFIL_MASCOTA`. */
function mascotasACargo_() {
  return mascotasACargoDesdeFilas(leerPestana_('PERFIL_MASCOTA'), encabezadosDe('PERFIL_MASCOTA') || []);
}

/**
 * Bloque O · `id → tipo` de `PACIENTES` (la última fila manda). Devuelve la
 * función que consulta `fijarEspecies`.
 */
function especiePorPaciente_() {
  var cols = columnasDe_('PACIENTES');
  var filas = leerPestana_('PACIENTES');
  var tipos = {};
  for (var i = 0; i < filas.length; i++) {
    var id = String(filas[i][cols.id] || '').trim();
    var tipo = String(filas[i][cols.tipo] || '').trim().toUpperCase();
    if (id && tipo) tipos[id] = tipo;
  }
  return function (pacienteId) {
    return Object.prototype.hasOwnProperty.call(tipos, pacienteId) ? tipos[pacienteId] : null;
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Fase 2 · Proxy soberano de documentos en Drive y calendario del titular
// ─────────────────────────────────────────────────────────────────────────────

function ejecutarSubidaDocumento_(payload, acceso) {
  var datos = payload || {};
  var pacienteId = String(datos.pacienteId || '').trim();
  if (!pacienteId) throw new Error('PAYLOAD: falta pacienteId');

  var hoja = abrirHoja_();
  var mapaPacientes = pacientesEnHoja_(hoja);
  var ficha = Object.prototype.hasOwnProperty.call(mapaPacientes, pacienteId)
    ? mapaPacientes[pacienteId]
    : null;
  if (!ficha || !ficha.activo) throw new Error('PAYLOAD: paciente inexistente o inactivo');
  if (!alcanza(acceso, pacienteId) || !puede(acceso, 'SUBIR_DOCUMENTO', pacienteId, ficha.tipo)) {
    throw new Error('PERMISO');
  }

  // 1 · Validar longitud y forma del base64 ANTES de decodificar en memoria
  var pre = limpiarBase64Documento(datos.contenidoBase64);
  if (!pre.ok) throw new Error('PAYLOAD: ' + pre.motivo);

  // 2 · Decodificar y verificar tope ≤10 MB + magic bytes reales
  var bytes = Utilities.base64Decode(pre.base64);
  var veredictoBinario = validarBinarioDocumento(bytes, datos.mime);
  if (!veredictoBinario.ok) throw new Error('PAYLOAD: ' + veredictoBinario.motivo);

  var mimeVerificado = veredictoBinario.mime;
  var nombreSeguro = sanitizarNombreArchivoDocumento(datos.nombreArchivo, mimeVerificado);
  var anio = String(new Date().getFullYear());

  // 3 · Guardar privado en `Paté · Salud Familiar/Documentos/<paciente>/<año>`
  //     usando el servicio avanzado Drive v3 (`drive.file`). NUNCA se llama a
  //     `Drive.Permissions.create`: el archivo sigue siendo privado del titular.
  var carpetaDestino = asegurarRutaDocumentoDrive_(pacienteId, anio);
  var blob = Utilities.newBlob(bytes, mimeVerificado, nombreSeguro);
  var creado = Drive.Files.create(
    {
      name: nombreSeguro,
      mimeType: mimeVerificado,
      parents: [carpetaDestino.id],
    },
    blob,
  );
  if (!creado || !creado.id) throw new Error('no se pudo crear el archivo en Drive');

  var ahora = new Date().toISOString();
  var docIdCrudo = typeof datos.idDocumento === 'string' ? datos.idDocumento.trim() : '';
  var docId = /^[A-Za-z0-9_-]{3,80}$/.test(docIdCrudo)
    ? docIdCrudo
    : 'doc-' + Utilities.getUuid().slice(0, 12);
  var tipoDoc = String(datos.tipoDocumento || 'PDF').trim().slice(0, 40);
  var notasDoc = typeof datos.notas === 'string' ? datos.notas.slice(0, 500) : '';
  var categoriaClinica =
    typeof datos.categoriaClinica === 'string' ? datos.categoriaClinica.slice(0, 80) : '';
  var entidadRelacionada =
    typeof datos.entidadRelacionada === 'string' ? datos.entidadRelacionada.slice(0, 80) : '';

  // 4 · Anexar fila en `DOCUMENTOS` bajo cerrojo para que `descargarDocumento`
  //     pueda verificar la pertenencia de inmediato sin condiciones de carrera.
  var cerrojo = LockService.getScriptLock();
  if (!cerrojo.tryLock(ESPERA_LOTE_MS)) throw new Error('OCUPADO');
  var revision;
  try {
    anexarFilas_('DOCUMENTOS', [
      {
        id: docId,
        paciente_id: pacienteId,
        titulo: nombreSeguro,
        tipo: tipoDoc,
        archivo_drive_id: String(creado.id),
        mime: mimeVerificado,
        fecha: ahora,
        origen: 'PROXY_GAS',
        entidad_relacionada: entidadRelacionada,
        notas: notasDoc,
        creado_en: ahora,
        actualizado_en: ahora,
        borrado_en: '',
        tamano_bytes: veredictoBinario.tamanoBytes,
        // Vacío a propósito en documentos nuevos: su acceso pasa siempre por el
        // proxy y se revoca al instante en `ACCESO`. Los históricos conservan su URL.
        archivo_drive_url: '',
        categoria_clinica: categoriaClinica,
      },
    ]);
    revision = subirRevision_();
    auditar_(
      'SUBIR_DOCUMENTO',
      'OK',
      'bytes=' + veredictoBinario.tamanoBytes + ' mime=' + mimeVerificado,
      acceso.email,
      'DOCUMENTOS',
      docId,
    );
    registrarAcceso(acceso.email);
  } finally {
    cerrojo.releaseLock();
  }

  return {
    idDocumento: docId,
    archivoDriveId: String(creado.id),
    nombreArchivo: nombreSeguro,
    mime: mimeVerificado,
    tamanoBytes: veredictoBinario.tamanoBytes,
    creadoEn: ahora,
    revision: revision,
  };
}

function ejecutarDescargaDocumento_(payload, acceso) {
  // 1 · Defensa anti-IDOR: resolver contra la tabla `DOCUMENTOS` de la hoja
  var autorizacion = resolverDocumentoAutorizado(
    acceso,
    payload || {},
    leerPestana_('DOCUMENTOS'),
    encabezadosDe('DOCUMENTOS') || [],
  );
  if (!autorizacion.ok) {
    throw new Error(autorizacion.error === 'PERMISO_INSUFICIENTE' ? 'PERMISO' : 'PAYLOAD');
  }

  var doc = autorizacion.documento;
  var bytes = descargarBytesDrive_(doc.archivoDriveId);

  // 2 · Verificar magic bytes y tope ≤10 MB también al leer
  var mimeDetectado = detectarMimePorMagicBytes(bytes);
  if (!mimeDetectado) throw new Error('PAYLOAD: archivo con cabecera no soportada');
  var validacion = validarBinarioDocumento(bytes, mimeDetectado);
  if (!validacion.ok) throw new Error('PAYLOAD: ' + validacion.motivo);

  var nombreSeguro = sanitizarNombreArchivoDocumento(doc.nombreArchivo, validacion.mime);
  auditar_(
    'LEER_DOCUMENTO',
    'OK',
    'bytes=' + validacion.tamanoBytes + ' mime=' + validacion.mime,
    acceso.email,
    'DOCUMENTOS',
    doc.idDocumento,
  );
  registrarAcceso(acceso.email);

  return {
    idDocumento: doc.idDocumento,
    nombreArchivo: nombreSeguro,
    mime: validacion.mime,
    tamanoBytes: validacion.tamanoBytes,
    contenidoBase64: Utilities.base64Encode(bytes),
  };
}

function asegurarRutaDocumentoDrive_(pacienteId, anio) {
  var raiz = carpetaRaiz_();
  var docs = subcarpetaDriveOcrear_(raiz.id, 'Documentos');
  var carpetaPaciente = subcarpetaDriveOcrear_(
    docs.id,
    sanitizarSegmentoCarpetaDrive(pacienteId, 'paciente'),
  );
  return subcarpetaDriveOcrear_(
    carpetaPaciente.id,
    sanitizarSegmentoCarpetaDrive(anio, 'general'),
  );
}

function subcarpetaDriveOcrear_(padreId, nombreSeguro) {
  var consulta =
    "mimeType = 'application/vnd.google-apps.folder' and '" +
    padreId +
    "' in parents and name = '" +
    nombreSeguro +
    "' and trashed = false";
  var encontradas = Drive.Files.list({ q: consulta, fields: 'files(id,name)' });
  if (encontradas && encontradas.files && encontradas.files.length > 0) {
    return encontradas.files[0];
  }
  return crearCarpeta_(nombreSeguro, { id: padreId });
}

function descargarBytesDrive_(archivoDriveId) {
  var idLimpio = String(archivoDriveId || '').trim();
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(idLimpio)) {
    throw new Error('PAYLOAD: identificador de archivo no válido');
  }
  var url = 'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(idLimpio) + '?alt=media';
  var respuesta = UrlFetchApp.fetch(url, {
    method: 'get',
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true,
    followRedirects: true,
    validateHttpsCertificates: true,
  });
  if (respuesta.getResponseCode() !== 200) {
    throw new Error('archivo no disponible en el Drive del titular');
  }
  return respuesta.getContent();
}

function ejecutarSincronizacionCalendario_(payload, acceso) {
  var preparado = prepararEventoCalendarioCita(payload || {});
  if (!preparado.ok) throw new Error('PAYLOAD');

  var ev = preparado.evento;
  var hoja = abrirHoja_();
  var mapa = pacientesEnHoja_(hoja);
  var ficha = Object.prototype.hasOwnProperty.call(mapa, ev.pacienteId) ? mapa[ev.pacienteId] : null;
  if (!ficha || !ficha.activo) throw new Error('PAYLOAD: paciente inexistente');
  if (
    !alcanza(acceso, ev.pacienteId) ||
    !puede(acceso, 'SINCRONIZAR_CALENDARIO_TITULAR', ev.pacienteId, ficha.tipo)
  ) {
    throw new Error('PERMISO');
  }

  // No bloqueante por diseño: si Calendar falla por cuota o servicio, la cita
  // clínica ya guardada no se revierte y se informa con un aviso claro.
  try {
    var resultado;
    if (ev.eventoIdExistente) {
      resultado = Calendar.Events.patch(ev.cuerpo, 'primary', ev.eventoIdExistente);
    } else {
      resultado = Calendar.Events.insert(ev.cuerpo, 'primary');
    }
    var eventoId = resultado && resultado.id ? String(resultado.id) : '';
    var enlaceHtml = resultado && resultado.htmlLink ? String(resultado.htmlLink) : '';
    auditar_('CALENDARIO_CITA', 'OK', 'cita=' + ev.citaId, acceso.email, 'CITAS', ev.citaId);
    return {
      sincronizado: Boolean(eventoId),
      eventoId: eventoId || null,
      enlaceHtml: enlaceHtml || null,
      aviso: null,
    };
  } catch (err) {
    console.warn('calendario del titular no disponible para la cita ' + ev.citaId);
    auditar_('CALENDARIO_CITA', 'AVISO', 'cita=' + ev.citaId, acceso.email, 'CITAS', ev.citaId);
    return {
      sincronizado: false,
      eventoId: null,
      enlaceHtml: null,
      aviso:
        'La cita quedó guardada en el expediente, pero no se pudo reflejar automáticamente en el Google Calendar del titular.',
    };
  }
}
