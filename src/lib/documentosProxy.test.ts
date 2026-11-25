import { describe, it, expect, vi } from 'vitest';
import {
  GestorUrlsBlob,
  base64ABytes,
  bytesABase64,
  descargarDocumentoProxy,
  documentoTieneContenidoAbrible,
  esUrlDriveHistoricaSegura,
  mensajeErrorDocumentoProxy,
  subirDocumentoProxy,
} from './documentosProxy';
import type { SesionBackend } from './repositorioBackend';

const BYTES_PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a]);
const BYTES_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);

function archivoFicticio(nombre: string, mime: string, bytes: Uint8Array) {
  return {
    name: nombre,
    type: mime,
    size: bytes.byteLength,
    arrayBuffer: async () => bytes.slice().buffer,
  };
}

function sesionFicticia(respuestaJson: Record<string, unknown>, status = 200): {
  sesion: SesionBackend;
  capturas: Array<{ url: string; cuerpo: Record<string, unknown> }>;
} {
  const capturas: Array<{ url: string; cuerpo: Record<string, unknown> }> = [];
  const sesion: SesionBackend = {
    url: () => 'https://script.google.com/macros/s/AKfycbxEjemploFicticio0001/exec',
    idToken: async () => 'eyJhbGciOiJSUzI1NiJ9.ficticio.firma',
    fetch: async (input, init) => {
      capturas.push({
        url: String(input),
        cuerpo: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
      });
      return new Response(JSON.stringify(respuestaJson), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    },
  };
  return { sesion, capturas };
}

describe('documentosProxy · subida y descarga soberana', () => {
  it('codifica y decodifica binarios en base64 sin alterar ni un byte', () => {
    const b64 = bytesABase64(BYTES_PNG);
    expect(Array.from(base64ABytes(b64))).toEqual(Array.from(BYTES_PNG));
  });

  it('subirDocumentoProxy valida magic bytes, sanea el nombre y envía subirDocumento', async () => {
    const { sesion, capturas } = sesionFicticia({
      ok: true,
      data: {
        idDocumento: 'doc-101',
        archivoDriveId: 'drive-ficticio-01',
        nombreArchivo: 'hemograma_control.pdf',
        mime: 'application/pdf',
        tamanoBytes: BYTES_PDF.byteLength,
        creadoEn: '2026-10-01T12:00:00.000Z',
        revision: 9,
      },
    });

    const r = await subirDocumentoProxy(
      archivoFicticio('../../hemograma_control.pdf', 'application/pdf', BYTES_PDF),
      {
        idDocumento: 'doc-101',
        pacienteId: 'p_camila',
        nombreArchivo: '../../hemograma_control.pdf',
        tipoDocumento: 'LAB_RESULT',
        notas: 'Control semestral',
      },
      sesion,
    );

    expect(r.archivoDriveId).toBe('drive-ficticio-01');
    expect(capturas).toHaveLength(1);
    expect(capturas[0].cuerpo.accion).toBe('subirDocumento');
    const payload = capturas[0].cuerpo.payload as Record<string, unknown>;
    expect(payload.nombreArchivo).toBe('hemograma_control.pdf');
    expect(payload.mime).toBe('application/pdf');
  });

  it('subirDocumentoProxy bloquea en cliente ejecutables o HTML renombrados como PDF sin tocar la red', async () => {
    const htmlFalso = new TextEncoder().encode('<html><script>malo()</script></html>');
    const { sesion, capturas } = sesionFicticia({ ok: true, data: {} });

    await expect(
      subirDocumentoProxy(
        archivoFicticio('trampa.pdf', 'application/pdf', htmlFalso),
        {
          idDocumento: 'doc-trampa',
          pacienteId: 'p_camila',
          nombreArchivo: 'trampa.pdf',
          tipoDocumento: 'PDF',
        },
        sesion,
      ),
    ).rejects.toThrow();

    expect(capturas).toHaveLength(0);
  });

  it('descargarDocumentoProxy revalida magic bytes del servidor antes de entregar los bytes', async () => {
    const { sesion } = sesionFicticia({
      ok: true,
      data: {
        idDocumento: 'doc-101',
        nombreArchivo: 'radiografia.png',
        mime: 'image/png',
        tamanoBytes: BYTES_PNG.byteLength,
        contenidoBase64: bytesABase64(BYTES_PNG),
      },
    });

    const descargado = await descargarDocumentoProxy(
      { id: 'doc-101', memberId: 'p_camila', driveFileId: 'drive-ficticio-01' },
      sesion,
    );
    expect(descargado.mime).toBe('image/png');
    expect(Array.from(descargado.bytes)).toEqual(Array.from(BYTES_PNG));

    // Si el servidor devolviera contenido corrupto o que no coincide con el MIME, se rechaza
    const { sesion: sesionCorrupta } = sesionFicticia({
      ok: true,
      data: {
        idDocumento: 'doc-101',
        nombreArchivo: 'radiografia.png',
        mime: 'image/png',
        tamanoBytes: BYTES_PDF.byteLength,
        contenidoBase64: bytesABase64(BYTES_PDF),
      },
    });
    await expect(
      descargarDocumentoProxy(
        { id: 'doc-101', memberId: 'p_camila', driveFileId: 'drive-ficticio-01' },
        sesionCorrupta,
      ),
    ).rejects.toThrow();
  });

  it('mensajeErrorDocumentoProxy explica en castellano claro si falta actualizar Pate.gs', () => {
    const msg = mensajeErrorDocumentoProxy({ codigo: 'ACCION_DESCONOCIDA', message: 'ACCION_DESCONOCIDA' });
    expect(msg).toContain('Pate.gs');
    expect(msg).toContain('Apps Script');
  });
});

describe('compatibilidad dual y revocación determinista de URLs blob:', () => {
  it('esUrlDriveHistoricaSegura distingue enlaces reales de Drive frente a URLs genéricas o maliciosas', () => {
    expect(esUrlDriveHistoricaSegura('https://drive.google.com/file/d/1AbCdEfGhIjK/view')).toBe(true);
    expect(esUrlDriveHistoricaSegura('https://drive.google.com/drive')).toBe(false);
    expect(esUrlDriveHistoricaSegura('javascript:alert(1)')).toBe(false);
    expect(esUrlDriveHistoricaSegura('https://sitio-externo.example.invalid/doc.pdf')).toBe(false);

    expect(documentoTieneContenidoAbrible({ driveFileId: 'id-1', driveUrl: '' })).toBe(true);
    expect(
      documentoTieneContenidoAbrible({
        driveFileId: '',
        driveUrl: 'https://drive.google.com/file/d/1AbCdEfGhIjK/view',
      }),
    ).toBe(true);
    expect(documentoTieneContenidoAbrible({ driveFileId: '', driveUrl: '' })).toBe(false);
  });

  it('GestorUrlsBlob revoca cada URL creada al cerrar, cambiar o bloquear sesión', () => {
    let contador = 0;
    const revocadas = vi.fn();
    const gestor = new GestorUrlsBlob({
      createObjectURL: () => `blob:https://pate.example.invalid/${++contador}`,
      revokeObjectURL: revocadas,
    });

    const u1 = gestor.crear(BYTES_PDF, 'application/pdf');
    const u2 = gestor.crear(BYTES_PNG, 'image/png');
    expect(gestor.cantidadActivas).toBe(2);

    gestor.revocar(u1);
    expect(gestor.cantidadActivas).toBe(1);
    expect(revocadas).toHaveBeenCalledWith(u1);

    gestor.revocarTodas();
    expect(gestor.cantidadActivas).toBe(0);
    expect(revocadas).toHaveBeenCalledWith(u2);
    expect(revocadas).toHaveBeenCalledTimes(2);
  });
});
