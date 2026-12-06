/**
 * Auth.gs — verificación del id_token y sesiones persistentes (Bloque E, E3)
 * ════════════════════════════════════════════════════════════════════════════
 *
 * El endpoint es público y anónimo por diseño (`ANYONE_ANONYMOUS`), así que
 * **esta es la única puerta**. No es una buena práctica añadida: es el muro.
 *
 * QUIÉN COMPRUEBA LA FIRMA DEL ID_TOKEN
 * ─────────────────────────────────────
 * Google, en `tokeninfo`. Validar RS256 a mano exigiría rotar claves públicas
 * en un entorno sin biblioteca criptográfica nativa para RSA. Una llamada con
 * caché de cinco minutos es mínima y auditable.
 *
 * SESIÓN PERSISTENTE EN EL SERVIDOR (30 DÍAS CONFIGURABLES)
 * ─────────────────────────────────────────────────────────
 * Al validar una cuenta autorizada (`abrirSesion`), el servidor genera un
 * identificador aleatorio opaco (`Utilities.getUuid()`), lo almacena en
 * `PropertiesService.getScriptProperties()` + `CacheService.getScriptCache()`
 * (sin crear pestañas nuevas ni mezclar con datos clínicos en Google Sheets) y
 * devuelve un token opaco firmado con HMAC-SHA256 (`pt1.<carga>.<firma>`).
 *
 *   · `validarSesion`: verifica siempre el token en el servidor + `ACCESO` y
 *     devuelve el perfil básico verificado (nunca confía en correos enviados
 *     por el cliente).
 *   · `cerrarSesion`: elimina la sesión activa y registra su revocación en el
 *     servidor para invalidar el token de inmediato.
 */

/** Cuánto espera a Google antes de rendirse, en milisegundos. */
var TIEMPO_ESPERA_TOKENINFO_MS = 10000;

/**
 * Verifica un `id_token` o un ticket de sesión y devuelve la identidad.
 *
 * @param {string} idToken  El token que envió la PWA.
 * @return {{email: string, sub: string}}  Correo **ya normalizado** y el
 *     identificador estable de esa cuenta.
 * @throws {Error} `TOKEN_INVALIDO` ante cualquier fallo, sin distinguir cuál.
 */
function verificarIdentidad(idToken) {
  // Sesión persistente: un ticket firmado y registrado en este backend
  // sustituye al `id_token` efímero de una hora. Ver `verificarTicketSesion_`.
  if (esTicketSesion(idToken)) return verificarTicketSesion_(idToken);

  var ahora = Date.now();
  var clave = claveCache(idToken); // lanza TOKEN_INVALIDO si no es un JWT
  var cache = CacheService.getScriptCache();

  // 1 · ¿Ya se verificó hace poco?
  var enCache = leerCache(cache.get(clave), ahora);
  if (enCache) return enCache;

  // 2 · La audiencia. Sin ella no se valida nada y se rechaza.
  var audiencia = PropertiesService.getScriptProperties().getProperty(CLAVE_CLIENTE_OAUTH);
  if (!audiencia) {
    registrarFalloAuth_('sin OAUTH_CLIENT_ID configurado');
    throw new Error(ERROR_TOKEN);
  }

  // 3 · Que lo verifique Google.
  var datos = consultarTokenInfo_(idToken);

  // 4 · Las tres validaciones sobre la respuesta de Google.
  var identidad = validarClaims(datos, audiencia, ahora);

  // 5 · Guardar el resultado en caché, nunca el token.
  var exp = Number(datos.exp);
  cache.put(clave, serializarCache(identidad, exp), CACHE_TOKEN_SEGUNDOS);

  return identidad;
}

/**
 * Pregunta a Google si el `id_token` es suyo y sigue vivo.
 */
function consultarTokenInfo_(idToken) {
  var respuesta;
  try {
    respuesta = UrlFetchApp.fetch(urlTokenInfo(idToken), {
      method: 'get',
      muteHttpExceptions: true,
      followRedirects: false,
      validateHttpsCertificates: true,
      timeout: TIEMPO_ESPERA_TOKENINFO_MS,
    });
  } catch (err) {
    registrarFalloAuth_('tokeninfo no respondió');
    throw new Error(ERROR_TOKEN);
  }

  if (respuesta.getResponseCode() !== 200) {
    registrarFalloAuth_('tokeninfo devolvió ' + respuesta.getResponseCode());
    throw new Error(ERROR_TOKEN);
  }

  try {
    var datos = JSON.parse(respuesta.getContentText());
    if (!datos || typeof datos !== 'object') throw new Error('cuerpo inesperado');
    return datos;
  } catch (err) {
    registrarFalloAuth_('tokeninfo devolvió algo que no es JSON');
    throw new Error(ERROR_TOKEN);
  }
}

/**
 * Deja constancia diagnóstica en el registro de ejecuciones, sin datos personales.
 */
function registrarFalloAuth_(motivo) {
  console.warn('auth rechazada: ' + motivo);
}

// ─────────────────────────────────────────────────────────────────────────────
// Sesión persistente opaca respaldada en servidor (PropertiesService + Cache)
// ─────────────────────────────────────────────────────────────────────────────

var CLAVE_SECRETO_SESION = 'SESION_SECRETO';
var CLAVE_DIAS_SESION = 'SESION_DIAS_VIGENCIA';
var DIAS_SESION_POR_DEFECTO = 30;
var MAX_DIAS_SESION = 365;

var CLAVE_SESIONES_ACTIVAS = 'SESIONES_ACTIVAS_V1';
var CLAVE_SESIONES_REVOCADAS = 'SESIONES_REVOCADAS_V1';
var PREFIJO_SESION_OPACA = 's1_';

var PREFIJO_CACHE_HUELLA = 'hue_';
var PREFIJO_CACHE_SESION_ACTIVA = 'sact_';
var PREFIJO_CACHE_SESION_REVOCADA = 'srev_';

var MAX_SESIONES_GUARDADAS = 40;
var MAX_REVOCACIONES_GUARDADAS = 60;
var CACHE_SESION_SEGUNDOS = 600;
var CACHE_REVOCACION_SEGUNDOS = 21600;

function diasVigenciaSesion_() {
  var crudo = PropertiesService.getScriptProperties().getProperty(CLAVE_DIAS_SESION);
  if (!crudo) return DIAS_SESION_POR_DEFECTO;
  var dias = Number(String(crudo).trim());
  if (!isFinite(dias) || dias < 1) return DIAS_SESION_POR_DEFECTO;
  if (dias > MAX_DIAS_SESION) return MAX_DIAS_SESION;
  return Math.floor(dias);
}

function secretoSesion_() {
  var propiedades = PropertiesService.getScriptProperties();
  var secreto = propiedades.getProperty(CLAVE_SECRETO_SESION);
  if (secreto) return secreto;

  var cerrojo = LockService.getScriptLock();
  if (!cerrojo.tryLock(10000)) throw new Error(ERROR_TOKEN);
  try {
    secreto = propiedades.getProperty(CLAVE_SECRETO_SESION);
    if (!secreto) {
      secreto = Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid();
      propiedades.setProperty(CLAVE_SECRETO_SESION, secreto);
    }
    return secreto;
  } finally {
    cerrojo.releaseLock();
  }
}

/** HMAC-SHA256 con la clave de sesión, en base64url sin relleno. */
function firmadorSesion_() {
  var secreto = secretoSesion_();
  return function (texto) {
    var bytes = Utilities.computeHmacSha256Signature(texto, secreto, Utilities.Charset.UTF_8);
    return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, '');
  };
}

function leerMapaJsonPropiedad_(propiedades, clave) {
  var crudo = propiedades.getProperty(clave);
  if (!crudo) return {};
  try {
    var parsed = JSON.parse(crudo);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (err) {
    return {};
  }
}

function podarMapaSesiones_(mapa, ahoraMs, tope) {
  var vigentes = [];
  var claves = Object.keys(mapa);
  for (var i = 0; i < claves.length; i++) {
    var k = claves[i];
    var item = mapa[k];
    var exp = item && typeof item === 'object' ? Number(item.exp) : Number(item);
    if (isFinite(exp) && exp > ahoraMs) {
      vigentes.push({ clave: k, valor: item, exp: exp });
    }
  }
  vigentes.sort(function (a, b) {
    return b.exp - a.exp;
  });
  var salida = {};
  var limite = Math.min(vigentes.length, tope);
  for (var j = 0; j < limite; j++) {
    salida[vigentes[j].clave] = vigentes[j].valor;
  }
  return salida;
}

function guardarSesionActivaServidor_(sid, registro, ahoraMs) {
  var cerrojo = LockService.getScriptLock();
  if (!cerrojo.tryLock(10000)) throw new Error(ERROR_TOKEN);
  try {
    var propiedades = PropertiesService.getScriptProperties();
    var mapa = leerMapaJsonPropiedad_(propiedades, CLAVE_SESIONES_ACTIVAS);
    mapa[sid] = registro;
    var podado = podarMapaSesiones_(mapa, ahoraMs, MAX_SESIONES_GUARDADAS);
    propiedades.setProperty(CLAVE_SESIONES_ACTIVAS, JSON.stringify(podado));
  } finally {
    cerrojo.releaseLock();
  }
  CacheService.getScriptCache().put(
    PREFIJO_CACHE_SESION_ACTIVA + sid,
    JSON.stringify(registro),
    CACHE_SESION_SEGUNDOS,
  );
}

function leerSesionActivaServidor_(sid, ahoraMs) {
  var cache = CacheService.getScriptCache();
  var enCache = cache.get(PREFIJO_CACHE_SESION_ACTIVA + sid);
  if (enCache) {
    try {
      var regCache = JSON.parse(enCache);
      if (regCache && Number(regCache.exp) > ahoraMs && typeof regCache.eh === 'string') {
        return regCache;
      }
    } catch (err) {
      /* releer de propiedades */
    }
  }

  var propiedades = PropertiesService.getScriptProperties();
  var mapa = leerMapaJsonPropiedad_(propiedades, CLAVE_SESIONES_ACTIVAS);
  var reg = Object.prototype.hasOwnProperty.call(mapa, sid) ? mapa[sid] : null;
  if (!reg || typeof reg !== 'object' || Number(reg.exp) <= ahoraMs || typeof reg.eh !== 'string') {
    return null;
  }
  cache.put(PREFIJO_CACHE_SESION_ACTIVA + sid, JSON.stringify(reg), CACHE_SESION_SEGUNDOS);
  return reg;
}

function huellaRevocacionTicket_(ticket, firmar) {
  return firmar('pate:rev:' + String(ticket)).slice(0, 40);
}

function estaRevocadoEnServidor_(claveRev, ahoraMs) {
  var cache = CacheService.getScriptCache();
  if (cache.get(PREFIJO_CACHE_SESION_REVOCADA + claveRev) === '1') return true;

  var propiedades = PropertiesService.getScriptProperties();
  var revocadas = leerMapaJsonPropiedad_(propiedades, CLAVE_SESIONES_REVOCADAS);
  var exp = Number(revocadas[claveRev]);
  if (isFinite(exp) && exp > ahoraMs) {
    cache.put(PREFIJO_CACHE_SESION_REVOCADA + claveRev, '1', CACHE_REVOCACION_SEGUNDOS);
    return true;
  }
  return false;
}

/**
 * Verifica un ticket en el servidor (firma HMAC, vigencia, almacén de sesiones
 * activas, lista de revocación y presencia vigente en `ACCESO`/`CONFIG`).
 */
function verificarTicketSesion_(ticket) {
  if (!esTicketSesion(ticket)) throw new Error(ERROR_TOKEN);
  var textoTicket = String(ticket);
  var punto = textoTicket.lastIndexOf('.');
  if (punto <= PREFIJO_TICKET.length) throw new Error(ERROR_TOKEN);

  var ahora = Date.now();
  var firmar = firmadorSesion_();
  var cuerpo = textoTicket.slice(0, punto);
  var firma = textoTicket.slice(punto + 1);
  if (!firmasIguales(firmar(cuerpo), firma)) {
    registrarFalloAuth_('firma de ticket inválida');
    throw new Error(ERROR_TOKEN);
  }

  var carga = cargaDeTicket(textoTicket);
  if (!carga || carga.exp <= ahora || carga.iat > ahora + 5 * 60 * 1000) {
    registrarFalloAuth_('ticket vencido o mal formado');
    throw new Error(ERROR_TOKEN);
  }

  // Camino A · Token opaco con UUID aleatorio registrado en servidor (`s1_<uuid>`)
  if (carga.h.indexOf(PREFIJO_SESION_OPACA) === 0) {
    var sid = carga.h.slice(PREFIJO_SESION_OPACA.length);
    if (!sid || estaRevocadoEnServidor_(sid, ahora)) {
      registrarFalloAuth_('sesion revocada');
      throw new Error(ERROR_TOKEN);
    }
    var sesion = leerSesionActivaServidor_(sid, ahora);
    if (!sesion) {
      registrarFalloAuth_('sesion inexistente en servidor');
      throw new Error(ERROR_TOKEN);
    }
    var emailSesion = correoDeHuellaConCache_(sesion.eh, firmar);
    if (!emailSesion) {
      registrarFalloAuth_('sesion de cuenta retirada de ACCESO');
      throw new Error(ERROR_TOKEN);
    }
    return {
      email: emailSesion,
      sub: typeof sesion.sub === 'string' && sesion.sub.length > 0 ? sesion.sub : 'ticket',
    };
  }

  // Camino B · Compatibilidad con tickets `pt1.` emitidos antes de esta versión
  verificarTicket(textoTicket, firmar, ahora);
  var claveLegada = huellaRevocacionTicket_(textoTicket, firmar);
  if (estaRevocadoEnServidor_(claveLegada, ahora)) {
    registrarFalloAuth_('ticket legado revocado');
    throw new Error(ERROR_TOKEN);
  }

  var email = correoDeHuellaConCache_(carga.h, firmar);
  if (!email) {
    registrarFalloAuth_('ticket de una cuenta sin acceso');
    throw new Error(ERROR_TOKEN);
  }
  return { email: email, sub: 'ticket' };
}

function correoDeHuellaConCache_(huella, firmar) {
  var cache = CacheService.getScriptCache();
  var clave = PREFIJO_CACHE_HUELLA + huella.slice(0, 64);
  var enCache = cache.get(clave);
  if (enCache) return enCache;

  var hoja = abrirHoja_();
  var candidatos = [emailTitular_(hoja)];
  var pestana = hoja.getSheetByName('ACCESO');
  if (pestana && pestana.getLastRow() > 1) {
    var columna = (encabezadosDe('ACCESO') || []).indexOf('email');
    if (columna !== -1) {
      var valores = pestana.getRange(2, columna + 1, pestana.getLastRow() - 1, 1).getValues();
      for (var i = 0; i < valores.length; i++) candidatos.push(valores[i][0]);
    }
  }

  var email = correoDeHuella(huella, candidatos, firmar);
  if (email) cache.put(clave, email, CACHE_HUELLA_SEGUNDOS);
  return email;
}

function subEstableParaEmail_(email, subActual, firmar) {
  if (typeof subActual === 'string' && subActual.length > 0 && subActual !== 'ticket') {
    return subActual;
  }
  return 'cuenta-' + huellaDeCorreo(email, firmar).slice(0, 24);
}

function nombrePerfilBasico_(email) {
  var limpio = String(email || '').trim();
  var arroba = limpio.indexOf('@');
  var base = arroba > 0 ? limpio.slice(0, arroba) : limpio;
  var partes = base.replace(/[._+-]+/g, ' ').trim().split(/\s+/);
  var formateadas = [];
  for (var i = 0; i < partes.length; i++) {
    if (!partes[i]) continue;
    formateadas.push(partes[i].charAt(0).toUpperCase() + partes[i].slice(1).toLowerCase());
  }
  return formateadas.length > 0 ? formateadas.join(' ') : 'Usuario';
}

/**
 * Emite un token opaco aleatorio (UUID firmado) con vigencia de 30 días
 * (configurable vía `SESION_DIAS_VIGENCIA`) y lo registra en el servidor.
 */
function abrirSesion(payload, acceso, identidad) {
  if (!identidad || !identidad.email) throw new Error(ERROR_TOKEN);
  var ahora = Date.now();
  var firmar = firmadorSesion_();
  var sid = Utilities.getUuid().replace(/-/g, '').toLowerCase();
  var expira = Math.floor(ahora + diasVigenciaSesion_() * 24 * 60 * 60 * 1000);
  var subGuardado = subEstableParaEmail_(identidad.email, identidad.sub, firmar);

  var carga = {
    v: 1,
    h: PREFIJO_SESION_OPACA + sid,
    iat: Math.floor(ahora),
    exp: expira,
  };
  var cuerpo = PREFIJO_TICKET + asciiABase64Url(JSON.stringify(carga));
  var ticket = cuerpo + '.' + firmar(cuerpo);

  guardarSesionActivaServidor_(
    sid,
    {
      eh: huellaDeCorreo(identidad.email, firmar),
      sub: subGuardado,
      iat: carga.iat,
      exp: expira,
    },
    ahora,
  );

  return { ticket: ticket, expira: expira };
}

/**
 * Revalida el token de sesión en el servidor + `ACCESO` y devuelve el perfil
 * básico verificado sin exponer datos clínicos ni confiar en datos del cliente.
 */
function validarSesion(payload, acceso, identidad, tokenCrudo) {
  if (!acceso || !acceso.email || !identidad) throw new Error(ERROR_TOKEN);
  var firmar = firmadorSesion_();
  var carga = esTicketSesion(tokenCrudo) ? cargaDeTicket(tokenCrudo) : null;
  return {
    valida: true,
    email: acceso.email,
    sub: subEstableParaEmail_(acceso.email, identidad.sub, firmar),
    nombre: nombrePerfilBasico_(acceso.email),
    rol: acceso.rol,
    alcanceTotal: Boolean(acceso.alcanceTotal),
    pacientePropio: acceso.pacientePropio || null,
    expira: carga ? carga.exp : null,
  };
}

/**
 * Revoca en el servidor el token de sesión recibido al cerrar sesión.
 */
function cerrarSesion(payload, acceso, identidad, tokenCrudo) {
  var objetivo =
    payload && typeof payload.token === 'string' && payload.token.trim().length > 0
      ? payload.token.trim()
      : tokenCrudo;

  if (typeof objetivo !== 'string' || objetivo.length === 0) {
    return { cerrada: true };
  }

  var ahora = Date.now();
  var cache = CacheService.getScriptCache();

  if (!esTicketSesion(objetivo)) {
    try {
      cache.remove(claveCache(objetivo));
    } catch (err) {
      /* token no era JWT */
    }
    return { cerrada: true };
  }

  var textoObjetivo = String(objetivo);
  var puntoObj = textoObjetivo.lastIndexOf('.');
  if (puntoObj <= PREFIJO_TICKET.length) return { cerrada: true };

  var firmar = firmadorSesion_();
  var cuerpoObj = textoObjetivo.slice(0, puntoObj);
  var firmaObj = textoObjetivo.slice(puntoObj + 1);
  if (!firmasIguales(firmar(cuerpoObj), firmaObj)) {
    return { cerrada: true };
  }

  var carga = cargaDeTicket(textoObjetivo);
  if (!carga) return { cerrada: true };

  var huellaSolicitante = identidad && identidad.email ? huellaDeCorreo(identidad.email, firmar) : null;
  var expRevocacion = carga.exp > ahora ? carga.exp : ahora + VIGENCIA_TICKET_MS;
  var sid =
    carga.h.indexOf(PREFIJO_SESION_OPACA) === 0
      ? carga.h.slice(PREFIJO_SESION_OPACA.length)
      : null;
  if (!sid && huellaSolicitante && carga.h !== huellaSolicitante) {
    return { cerrada: true };
  }
  var claveRev = sid || huellaRevocacionTicket_(textoObjetivo, firmar);

  var cerrojo = LockService.getScriptLock();
  if (cerrojo.tryLock(10000)) {
    try {
      var propiedades = PropertiesService.getScriptProperties();
      if (sid) {
        var activas = leerMapaJsonPropiedad_(propiedades, CLAVE_SESIONES_ACTIVAS);
        var actual = Object.prototype.hasOwnProperty.call(activas, sid) ? activas[sid] : null;
        if (actual && huellaSolicitante && actual.eh && actual.eh !== huellaSolicitante) {
          return { cerrada: true };
        }
        if (actual) {
          delete activas[sid];
          propiedades.setProperty(
            CLAVE_SESIONES_ACTIVAS,
            JSON.stringify(podarMapaSesiones_(activas, ahora, MAX_SESIONES_GUARDADAS)),
          );
        }
        cache.remove(PREFIJO_CACHE_SESION_ACTIVA + sid);
      }
      var revocadas = leerMapaJsonPropiedad_(propiedades, CLAVE_SESIONES_REVOCADAS);
      revocadas[claveRev] = expRevocacion;
      propiedades.setProperty(
        CLAVE_SESIONES_REVOCADAS,
        JSON.stringify(podarMapaSesiones_(revocadas, ahora, MAX_REVOCACIONES_GUARDADAS)),
      );
    } finally {
      cerrojo.releaseLock();
    }
  }

  cache.put(PREFIJO_CACHE_SESION_REVOCADA + claveRev, '1', CACHE_REVOCACION_SEGUNDOS);
  return { cerrada: true };
}
