'use client';

/**
 * Visor modal de documentos clínicos por proxy soberano (Fase 2)
 * ════════════════════════════════════════════════════════════════════════════
 *
 * Previsualiza y descarga archivos traídos desde el Web App GAS del titular
 * respetando la CSP de `next.config.ts` sin abrir `object-src` ni `frame-src`:
 *
 *   · Imágenes (`image/jpeg`, `image/png`, `image/webp`) → `<img src="blob:…">`
 *     cubierto por `img-src 'self' data: blob: …`.
 *   · PDF (`application/pdf`) → lienzos `<canvas>` renderizados localmente con
 *     `pdfjs-dist` y `worker-src 'self'` (`/pdf.worker.min.mjs`).
 *   · Descarga directa → `<a href="blob:…" download={nombre}>`.
 *   · Compatibilidad dual → si un documento histórico carece de descarga proxy
 *     pero conserva `driveUrl` legítimo, el titular (`FAMILY_ADMIN`) dispone
 *     del enlace de respaldo hacia su Google Drive.
 */

import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, Download, ExternalLink, FileText, Loader2 } from 'lucide-react';
import Dialog from '@/components/ui/Dialog';
import type { ClinicalDocument } from '@/domain/models';
import { esUrlDriveHistoricaSegura } from '@/lib/documentosProxy';
import { RUTA_WORKER_PDF } from '@/lib/extraerTextoPdf';
import type { MimeDocumentoPermitido } from '@/lib/router';

export interface EstadoVisorDocumento {
  doc: ClinicalDocument;
  fase: 'cargando' | 'listo' | 'error';
  blobUrl: string | null;
  bytes: Uint8Array | null;
  mime: MimeDocumentoPermitido | null;
  nombreArchivo: string;
  mensajeError: string | null;
}

interface Props {
  estado: EstadoVisorDocumento | null;
  esAdminFamiliar: boolean;
  onCerrar: () => void;
}

const MAX_PAGINAS_PREVISUALIZADAS = 8;

function PrevisualizadorPdfCanvas({ bytes }: { bytes: Uint8Array }) {
  const contenedorRef = useRef<HTMLDivElement | null>(null);
  const [infoPaginas, setInfoPaginas] = useState<{ mostradas: number; totales: number } | null>(null);
  const [falloRender, setFalloRender] = useState(false);

  useEffect(() => {
    let cancelado = false;
    const contenedor = contenedorRef.current;
    if (contenedor) contenedor.innerHTML = '';

    void (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = RUTA_WORKER_PDF;

        // Se entrega una copia (`bytes.slice()`) para que el worker no desprenda
        // el ArrayBuffer original si el efecto se ejecuta más de una vez.
        const tarea = pdfjs.getDocument({
          data: bytes.slice(),
          disableFontFace: true,
          useSystemFonts: false,
          useWorkerFetch: false,
        });
        const pdf = await tarea.promise;
        if (cancelado) {
          void tarea.destroy();
          return;
        }

        const totales = pdf.numPages;
        const limite = Math.min(totales, MAX_PAGINAS_PREVISUALIZADAS);
        for (let n = 1; n <= limite; n++) {
          if (cancelado) break;
          const pagina = await pdf.getPage(n);
          const vista = pagina.getViewport({ scale: 1.25 });
          const lienzo = document.createElement('canvas');
          lienzo.width = Math.ceil(vista.width);
          lienzo.height = Math.ceil(vista.height);
          lienzo.className = 'mx-auto w-full max-w-full rounded-xl border border-slate-200 bg-white shadow-sm';
          const contexto = lienzo.getContext('2d');
          if (!contexto) continue;
          await pagina.render({ canvasContext: contexto, canvas: lienzo, viewport: vista }).promise;
          if (!cancelado && contenedorRef.current) {
            contenedorRef.current.appendChild(lienzo);
          }
        }
        if (!cancelado) {
          setInfoPaginas({ mostradas: limite, totales });
        }
        void tarea.destroy();
      } catch {
        if (!cancelado) setFalloRender(true);
      }
    })();

    return () => {
      cancelado = true;
    };
  }, [bytes]);

  return (
    <div className="flex flex-col gap-3">
      {!infoPaginas && !falloRender && (
        <div className="flex items-center justify-center gap-2 py-8 text-xs font-semibold text-slate-600">
          <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin text-teal-700" />
          <span>Preparando páginas del PDF…</span>
        </div>
      )}
      {falloRender && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs font-semibold text-amber-900">
          No se pudo dibujar la vista previa de este PDF en pantalla. Puedes guardarlo íntegro con el botón «Descargar copia».
        </div>
      )}
      <div
        ref={contenedorRef}
        aria-label="Vista previa de páginas del documento PDF"
        className="flex max-h-[62vh] flex-col gap-3 overflow-y-auto rounded-2xl bg-slate-100 p-3"
      />
      {infoPaginas && infoPaginas.totales > infoPaginas.mostradas && (
        <p className="text-center text-[11px] font-semibold text-slate-600">
          Mostrando las primeras {infoPaginas.mostradas} de {infoPaginas.totales} páginas. Descarga la copia para consultar el documento completo.
        </p>
      )}
    </div>
  );
}

export default function VisorDocumentoModal({ estado, esAdminFamiliar, onCerrar }: Props) {
  const abierto = Boolean(estado);
  const urlHistorica =
    estado && esAdminFamiliar && esUrlDriveHistoricaSegura(estado.doc.driveUrl)
      ? estado.doc.driveUrl
      : null;

  return (
    <Dialog
      abierto={abierto}
      titulo={estado?.nombreArchivo || estado?.doc.fileName || 'Documento clínico'}
      descripcion="Acceso privado mediante el expediente familiar, sin exponer enlaces públicos."
      ancho="lg"
      onCerrar={onCerrar}
    >
      {estado?.fase === 'cargando' && (
        <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
          <Loader2 aria-hidden="true" className="h-9 w-9 animate-spin text-teal-700" />
          <p className="text-xs font-extrabold text-slate-800">
            Descargando y verificando documento…
          </p>
          <p className="max-w-sm text-[11px] font-semibold text-slate-500">
            Se comprueba tu permiso vigente en la hoja familiar y la integridad del archivo.
          </p>
        </div>
      )}

      {estado?.fase === 'error' && (
        <div className="flex flex-col gap-4">
          <div className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-900">
            <AlertCircle aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
            <div className="flex flex-col gap-1">
              <p className="font-extrabold">No se pudo abrir el documento desde la aplicación</p>
              <p className="font-semibold text-rose-800">
                {estado.mensajeError || 'Verifica tu conexión o vuelve a intentarlo.'}
              </p>
            </div>
          </div>

          {urlHistorica && (
            <div className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs">
              <p className="font-bold text-slate-800">Respaldo histórico disponible para el titular</p>
              <p className="text-[11px] font-semibold text-slate-600">
                Este registro conserva su enlace directo anterior en tu Google Drive personal.
              </p>
              <a
                href={urlHistorica}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-1.5 self-start rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-extrabold text-white transition-colors hover:bg-teal-800"
              >
                <span>Abrir respaldo histórico en Google Drive</span>
                <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
              </a>
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="button"
              onClick={onCerrar}
              className="rounded-xl bg-slate-100 px-4 py-2.5 text-xs font-extrabold text-slate-700 transition-colors hover:bg-slate-200"
            >
              Cerrar
            </button>
          </div>
        </div>
      )}

      {estado?.fase === 'listo' && estado.blobUrl && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-100 bg-slate-50 p-3">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
              <FileText aria-hidden="true" className="h-4 w-4 text-teal-700" />
              <span>
                {estado.mime?.split('/').pop()?.toUpperCase()}
                {estado.bytes ? ` · ${Math.max(1, Math.round(estado.bytes.byteLength / 1024))} KB` : ''}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={estado.blobUrl}
                download={estado.nombreArchivo}
                data-foco-inicial="true"
                className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-extrabold text-white shadow-sm transition-colors hover:bg-teal-800"
              >
                <Download aria-hidden="true" className="h-3.5 w-3.5" />
                <span>Descargar copia</span>
              </a>
              <button
                type="button"
                onClick={onCerrar}
                className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-extrabold text-slate-700 transition-colors hover:bg-slate-100"
              >
                Cerrar
              </button>
            </div>
          </div>

          {estado.mime?.startsWith('image/') && (
            <div className="max-h-[65vh] overflow-auto rounded-2xl bg-slate-100 p-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={estado.blobUrl}
                alt={estado.nombreArchivo}
                className="mx-auto max-h-[60vh] w-auto rounded-xl object-contain shadow-sm"
              />
            </div>
          )}

          {estado.mime === 'application/pdf' && estado.bytes && (
            <PrevisualizadorPdfCanvas key={estado.blobUrl} bytes={estado.bytes} />
          )}
        </div>
      )}
    </Dialog>
  );
}
