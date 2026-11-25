/**
 * Proxy cliente de documentos clínicos (Fase 2)
 * ════════════════════════════════════════════════════════════════════════════
 *
 * Sustituye las llamadas directas del navegador a Google Drive API y elimina el
 * ámbito OAuth `drive.file` en el cliente. Todo archivo clínico sube y baja por
 * el Web App del titular, validando en ambos extremos:
 *
 *   · Tamaño ≤ 10 MB antes y después de codificar/decodificar.
 *   · MIME permitido (`application/pdf`, `image/jpeg`, `image/png`, `image/webp`).
 *   · Cabecera real (*magic bytes*) para impedir archivos ejecutables o HTML
 *     renombrados como PDF o imagen.
 *   · Ciclo de vida estricto de URLs `blob:` con `URL.revokeObjectURL`.
 */

import type { ClinicalDocument } from '../domain/models';
import { sesionDelNavegador, SIN_BACKEND, SIN_IDENTIDAD, type SesionBackend } from './repositorioBackend';
import {
  MAX_DOCUMENTO_BYTES,
  MIMES_DOCUMENTO_PERMITIDOS,
  limpiarBase64Documento,
  sanitizarNombreArchivoDocumento,
  validarBinarioDocumento,
  type MimeDocumentoPermitido,
} from './router';
import { ErrorBackend, pedir, type ContextoTransporte } from './transporteBackend';

export interface SolicitudSubidaProxy {
  idDocumento: string;
  pacienteId: string;
  nombreArchivo: string;
  tipoDocumento: string;
  notas?: string;
  categoriaClinica?: string;
  entidadRelacionada?: string;
}

export interface RespuestaSubidaProxy {
  idDocumento: string;
  archivoDriveId: string;
  nombreArchivo: string;
  mime: MimeDocumentoPermitido;
  tamanoBytes: number;
  creadoEn: string;
  revision: number;
}

export interface RespuestaDescargaProxy {
  idDocumento: string;
  nombreArchivo: string;
  mime: MimeDocumentoPermitido;
  tamanoBytes: number;
  bytes: Uint8Array;
}

/** Convierte `Uint8Array` a base64 por bloques sin desbordar la pila de llamadas. */
export function bytesABase64(bytes: Uint8Array): string {
  const TAMANO_BLOQUE = 0x8000;
  const partes: string[] = [];
  for (let i = 0; i < bytes.length; i += TAMANO_BLOQUE) {
    const trozo = bytes.subarray(i, Math.min(i + TAMANO_BLOQUE, bytes.length));
    let binario = '';
    for (let j = 0; j < trozo.length; j++) {
      binario += String.fromCharCode(trozo[j]);
    }
    partes.push(binario);
  }
  if (typeof btoa === 'function') return btoa(partes.join(''));
  return Buffer.from(bytes).toString('base64');
}

/** Decodifica base64 validado a `Uint8Array`. */
export function base64ABytes(base64: string): Uint8Array {
  const veredicto = limpiarBase64Documento(base64);
  if (!veredicto.ok) {
    throw new ErrorBackend('ERROR_PAYLOAD', veredicto.motivo);
  }
  if (typeof atob === 'function') {
    const binario = atob(veredicto.base64);
    const salida = new Uint8Array(binario.length);
    for (let i = 0; i < binario.length; i++) {
      salida[i] = binario.charCodeAt(i) & 0xff;
    }
    return salida;
  }
  return new Uint8Array(Buffer.from(veredicto.base64, 'base64'));
}

/** Mensaje humano en castellano para cualquier fallo de validación o versión. */
export function mensajeErrorDocumentoProxy(err: unknown): string {
  const codigo = (err as { codigo?: string } | null)?.codigo ?? '';
  const mensaje = (err as Error | null)?.message ?? '';

  if (codigo === 'ACCION_DESCONOCIDA') {
    return (
      'La hoja de tu familia tiene una versión anterior del script que aún no incluye la carga y lectura privada de documentos. ' +
      'Pídele al titular actualizar Pate.gs desde Extensiones ▸ Apps Script e implementar una nueva versión.'
    );
  }
  if (codigo === 'PERMISO_INSUFICIENTE') {
    return 'Tu rol actual en este expediente no tiene permiso para realizar esta acción sobre documentos.';
  }
  if (codigo === 'ACCESO_DENEGADO') {
    return 'Ya no tienes acceso activo a este expediente familiar.';
  }
  if (codigo === SIN_BACKEND) {
    return 'Este dispositivo todavía no tiene conectada la hoja de la familia.';
  }
  if (codigo === SIN_IDENTIDAD || codigo === 'TOKEN_INVALIDO') {
    return 'Tu sesión caducó. Vuelve a iniciar sesión con Google e inténtalo de nuevo.';
  }
  if (mensaje.includes('ARCHIVO_VACIO') || mensaje.includes('BASE64_VACIO')) {
    return 'El archivo seleccionado está vacío.';
  }
  if (mensaje.includes('DEMASIADO_GRANDE')) {
    return 'El archivo supera el tamaño máximo permitido de 10 MB.';
  }
  if (mensaje.includes('MIME_NO_PERMITIDO')) {
    return 'Formato no permitido. Solo se admiten archivos PDF, JPG, PNG o WebP.';
  }
  if (mensaje.includes('MAGIC_BYTES') || mensaje.includes('MIME_NO_COINCIDE')) {
    return 'El contenido real del archivo no coincide con un PDF o imagen válida.';
  }
  return 'No se pudo transferir el documento con la hoja familiar. Verifica tu conexión o vuelve a intentarlo.';
}

/** Deduce el MIME cuando el navegador lo deja vacío según extensión permitida. */
export function resolverMimeCliente(tipoArchivo: string, nombreArchivo: string): string {
  const limpio = (tipoArchivo || '').trim().toLowerCase();
  if ((MIMES_DOCUMENTO_PERMITIDOS as readonly string[]).includes(limpio)) return limpio;
  const n = (nombreArchivo || '').trim().toLowerCase();
  if (n.endsWith('.pdf')) return 'application/pdf';
  if (n.endsWith('.jpg') || n.endsWith('.jpeg')) return 'image/jpeg';
  if (n.endsWith('.png')) return 'image/png';
  if (n.endsWith('.webp')) return 'image/webp';
  return limpio;
}

async function ejecutarConSesion<T>(
  sesion: SesionBackend,
  fn: (ctx: ContextoTransporte) => Promise<T>,
): Promise<T> {
  const url = sesion.url();
  if (!url) throw new ErrorBackend(SIN_BACKEND, 'sin hoja familiar');
  const idToken = await sesion.idToken();
  if (!idToken) throw new ErrorBackend(SIN_IDENTIDAD, 'sin credencial');

  const base: ContextoTransporte = { url, idToken, fetch: sesion.fetch };
  try {
    return await fn(base);
  } catch (err) {
    if ((err as ErrorBackend)?.codigo !== 'TOKEN_INVALIDO' || !sesion.renovar) throw err;
    const nuevo = await sesion.renovar();
    if (!nuevo) throw err;
    return fn({ ...base, idToken: nuevo });
  }
}

/**
 * Valida en cliente tamaño + *magic bytes*, codifica en base64 y sube el
 * documento al Drive del titular mediante `subirDocumento`.
 */
export async function subirDocumentoProxy(
  archivo: { name: string; type: string; size: number; arrayBuffer: () => Promise<ArrayBuffer> },
  meta: SolicitudSubidaProxy,
  sesion: SesionBackend = sesionDelNavegador(),
): Promise<RespuestaSubidaProxy> {
  if (!archivo || archivo.size <= 0) {
    throw new ErrorBackend('ERROR_PAYLOAD', 'ARCHIVO_VACIO');
  }
  if (archivo.size > MAX_DOCUMENTO_BYTES) {
    throw new ErrorBackend('ERROR_PAYLOAD', 'ARCHIVO_DEMASIADO_GRANDE');
  }

  const mimeCandidato = resolverMimeCliente(archivo.type, meta.nombreArchivo || archivo.name);
  const bytes = new Uint8Array(await archivo.arrayBuffer());
  const veredicto = validarBinarioDocumento(bytes, mimeCandidato);
  if (!veredicto.ok) {
    throw new ErrorBackend('ERROR_PAYLOAD', veredicto.motivo);
  }

  const nombreSeguro = sanitizarNombreArchivoDocumento(
    meta.nombreArchivo || archivo.name,
    veredicto.mime,
  );
  const contenidoBase64 = bytesABase64(bytes);

  return ejecutarConSesion(sesion, (ctx) =>
    pedir<RespuestaSubidaProxy>(ctx, 'subirDocumento', {
      idDocumento: meta.idDocumento,
      pacienteId: meta.pacienteId,
      nombreArchivo: nombreSeguro,
      mime: veredicto.mime,
      contenidoBase64,
      tipoDocumento: meta.tipoDocumento,
      notas: meta.notas ?? '',
      categoriaClinica: meta.categoriaClinica ?? '',
      entidadRelacionada: meta.entidadRelacionada ?? '',
    }),
  );
}

/**
 * Descarga un documento autorizado a través de `descargarDocumento` y vuelve a
 * comprobar *magic bytes* antes de entregar los bytes al visor/descarga.
 */
export async function descargarDocumentoProxy(
  doc: Pick<ClinicalDocument, 'id' | 'memberId' | 'driveFileId'>,
  sesion: SesionBackend = sesionDelNavegador(),
): Promise<RespuestaDescargaProxy> {
  const respuesta = await ejecutarConSesion(sesion, (ctx) =>
    pedir<{
      idDocumento: string;
      nombreArchivo: string;
      mime: string;
      tamanoBytes: number;
      contenidoBase64: string;
    }>(ctx, 'descargarDocumento', {
      idDocumento: doc.id,
      pacienteId: doc.memberId,
      ...(doc.driveFileId ? { archivoDriveId: doc.driveFileId } : {}),
    }),
  );

  const bytes = base64ABytes(respuesta.contenidoBase64);
  const validacion = validarBinarioDocumento(bytes, respuesta.mime);
  if (!validacion.ok) {
    throw new ErrorBackend('ERROR_PAYLOAD', validacion.motivo);
  }

  return {
    idDocumento: respuesta.idDocumento,
    nombreArchivo: sanitizarNombreArchivoDocumento(respuesta.nombreArchivo, validacion.mime),
    mime: validacion.mime,
    tamanoBytes: validacion.tamanoBytes,
    bytes,
  };
}

/**
 * Compatibilidad dual: solo acepta enlaces históricos legítimos hacia Google
 * Drive (`drive.google.com` o `docs.google.com`) y jamás esquemas peligrosos
 * ni la portada genérica `https://drive.google.com/drive` que no apunta a un archivo.
 */
export function esUrlDriveHistoricaSegura(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  const limpia = url.trim();
  if (limpia === 'https://drive.google.com/drive' || limpia === 'https://drive.google.com/drive/') {
    return false;
  }
  return /^https:\/\/(?:drive|docs)\.google\.com\/[A-Za-z0-9/_?=&.%-]+$/.test(limpia);
}

/** ¿Puede abrirse este documento (por proxy GAS o por respaldo histórico)? */
export function documentoTieneContenidoAbrible(
  doc: Pick<ClinicalDocument, 'driveFileId' | 'driveUrl'> | null | undefined,
): boolean {
  if (!doc) return false;
  return Boolean((doc.driveFileId && doc.driveFileId.trim().length > 0) || esUrlDriveHistoricaSegura(doc.driveUrl));
}

export interface APIObjectUrl {
  createObjectURL: (blob: Blob) => string;
  revokeObjectURL: (url: string) => void;
}

/**
 * Registro centralizado de URLs `blob:` temporales para garantizar que ninguna
 * sobreviva al cerrar el visor, cambiar de documento, bloquear o cerrar sesión.
 */
export class GestorUrlsBlob {
  private readonly activas = new Set<string>();
  private readonly api: APIObjectUrl;

  constructor(api: APIObjectUrl = URL) {
    this.api = api;
  }

  crear(bytes: Uint8Array, mime: MimeDocumentoPermitido): string {
    const copia = new Uint8Array(bytes.byteLength);
    copia.set(bytes);
    const url = this.api.createObjectURL(new Blob([copia.buffer], { type: mime }));
    this.activas.add(url);
    return url;
  }

  revocar(url: string | null | undefined): void {
    if (!url || !this.activas.has(url)) return;
    this.activas.delete(url);
    try {
      this.api.revokeObjectURL(url);
    } catch {
      /* ignorar si el navegador ya la invalidó */
    }
  }

  revocarTodas(): void {
    for (const url of [...this.activas]) {
      this.revocar(url);
    }
  }

  get cantidadActivas(): number {
    return this.activas.size;
  }
}
