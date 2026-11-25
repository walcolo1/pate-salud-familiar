'use client';

import React, { useState, useEffect } from 'react';
import EstadoError from '@/components/ui/EstadoError';
import EstadoVacio from '@/components/ui/EstadoVacio';
import EstadoCarga from '@/components/ui/EstadoCarga';
import Dialog from '@/components/ui/Dialog';
import { useRouter, useParams } from 'next/navigation';
import { useApp } from '@/context/AppContext';
import { 
  Plus, 
  FileText, 
  Cloud, 
  Eye,
  Trash2, 
  Save, 
  Loader2,
  AlertCircle,
  CheckCircle2,
  ExternalLink
} from 'lucide-react';
import { DocumentType } from '@/domain/models';
import { documentoTieneContenidoAbrible, esUrlDriveHistoricaSegura } from '@/lib/documentosProxy';

const docTypeMap: Record<DocumentType, string> = {
  PDF: 'Archivo PDF',
  IMAGE: 'Imagen Médica',
  LAB_RESULT: 'Resultado de Laboratorio',
  PRESCRIPTION: 'Fórmula Médica',
  CERTIFICATE: 'Certificado Médico',
  MEDICAL_ORDER: 'Orden de Examen',
  OTHER: 'Otro documento'
};

export default function DocumentsPage() {
  const router = useRouter();
  const params = useParams();
  const id = params.id as string;
  const { 
    user, 
    members, 
    documents, 
    uploadDocument, 
    abrirDocumento,
    deleteDocument, 
    driveSyncEnabled,
    isLoading,
    driveStatus,
    driveError,
    capacidades,
  } = useApp();

  const [showAddForm, setShowAddForm] = useState(false);
  const [isUploading, setIsUploading] = useState(false);

  // Form states
  const [fileName, setFileName] = useState('');
  const [docType, setDocType] = useState<DocumentType>('PRESCRIPTION');
  const [description, setDescription] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);

  useEffect(() => {
    if (!isLoading && !user) {
      router.replace('/login');
    }
  }, [user, isLoading, router]);

  if (isLoading || !user) {
    return (
      <EstadoCarga mensaje="Cargando tu expediente…" />
    );
  }

  const member = members.find(m => m.id === id);

  if (!member) {
    return (
      <EstadoError
        variante="bloque"
        titulo="Familiar no encontrado"
        mensaje="Tu expediente se abrió correctamente, pero no hay ningún familiar con ese identificador. Puede que se haya eliminado, o que el enlace esté mal."
        accionSecundaria={{ etiqueta: 'Volver a la lista de familiares', href: '/members' }}
      />
    );
  }

  const getUploadStatusInfo = () => {
    if (!driveSyncEnabled) {
      return {
        title: 'Guardando localmente',
        description: 'Guardando el archivo de forma segura en el almacenamiento local...',
        isPending: false,
        isSuccess: true
      };
    }
    
    switch (driveStatus) {
      case 'connecting':
      case 'subiendo':
        return {
          title: 'Resguardando documento',
          description: 'Validando archivo y guardándolo de forma privada en el expediente familiar…',
          isPending: true
        };
      case 'subido':
        return {
          title: 'Subido correctamente',
          description: 'El documento quedó resguardado de forma privada en el expediente familiar.',
          isPending: false,
          isSuccess: true
        };
      case 'error':
        return {
          title: 'No se pudo subir el documento',
          description: driveError || 'Ocurrió un problema durante la transferencia con la hoja familiar.',
          isPending: false,
          isError: true
        };
      default:
        return {
          title: 'Procesando',
          description: 'Preparando archivo…',
          isPending: true
        };
    }
  };

  const resetForm = () => {
    setFileName('');
    setDocType('PRESCRIPTION');
    setDescription('');
    setSelectedFile(null);
    setIsUploading(false);
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) return;

    setShowAddForm(false);
    setIsUploading(true);

    const ext = selectedFile.name.substring(selectedFile.name.lastIndexOf('.'));
    const finalFileName = fileName ? (fileName.endsWith(ext) ? fileName : `${fileName}${ext}`) : selectedFile.name;

    await uploadDocument(id, {
      fileName: finalFileName,
      fileType: docType,
      description: description || undefined
    }, selectedFile);
  };

  const memberDocs = documents
    .filter(d => d.memberId === id)
    .sort((a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime());

  return (
    <div className="flex flex-col gap-6 pb-12">
      
      {/* Navigation Header */}
      {capacidades.puedeCrearOEditarRegistros && (
        <section className="flex justify-end items-center">
          <button
            onClick={() => setShowAddForm(true)}
            className="flex items-center gap-2 bg-teal-700 hover:bg-teal-800 active:bg-teal-900 text-white font-extrabold text-xs px-4 py-2.5 rounded-xl shadow-md active:translate-y-0.5 transition-all duration-200"
          >
            <Plus className="h-4 w-4" />
            <span>Subir documento</span>
          </button>
        </section>
      )}

      {/* Header Info */}
      <section className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm">
        <h3 className="font-extrabold text-slate-800 text-base leading-tight mb-1">Documentos de {member.fullName.split(' ')[0]}</h3>
        <p className="text-xs font-semibold text-slate-500">Recetas, reportes y fórmulas clínicas guardadas de forma segura.</p>
      </section>

      {/* Documents List */}
      <section className="flex flex-col gap-3.5">
        {memberDocs.length === 0 ? (
          <EstadoVacio
            icono={FileText}
            titulo="No hay documentos guardados"
            descripcion="Sube fórmulas de medicamentos o reportes de laboratorio. Se guardarán de forma privada en tu espacio de Google Drive."
            accion={
              capacidades.puedeCrearOEditarRegistros
                ? { tipo: 'boton', etiqueta: 'Subir documento', onClick: () => setShowAddForm(true) }
                : undefined
            }
          />
        ) : (
          memberDocs.map((doc) => (
            <div 
              key={doc.id}
              className="bg-white p-4.5 rounded-3xl border border-slate-100 shadow-sm flex items-center gap-4 group"
            >
              {/* Doc Icon */}
              <div className="p-3 bg-teal-50 text-teal-700 rounded-xl shrink-0">
                <FileText className="h-5 w-5" />
              </div>

              {/* Title & info */}
              <div className="flex-1 min-w-0">
                <h4 className="text-xs font-extrabold text-slate-800 truncate mb-0.5">{doc.fileName}</h4>
                <p className="text-[10px] text-slate-500 font-bold mb-1">
                  {docTypeMap[doc.documentType]} · {new Date(doc.uploadedAt).toLocaleDateString('es-CO')}
                  {doc.fileSize && ` · ${Math.round(doc.fileSize / 1024)} KB`}
                  {doc.mimeType && ` · ${doc.mimeType.split('/').pop()?.toUpperCase()}`}
                </p>
                {doc.description && (
                  <p className="text-[10px] text-slate-500 font-semibold italic truncate">{doc.description}</p>
                )}
              </div>

              {/* Sync and delete actions */}
              <div className="flex items-center gap-2 shrink-0">
                <div className="flex items-center gap-1 mr-1">
                  {doc.syncStatus === 'SYNCED' ? (
                    <>
                      <Cloud className="h-4 w-4 text-teal-700" />
                      <span className="text-[9px] font-bold text-teal-700">Drive</span>
                    </>
                  ) : doc.syncStatus === 'SYNC_ERROR' ? (
                    <>
                      <AlertCircle className="h-4 w-4 text-rose-500" />
                      <span className="text-[9px] font-bold text-rose-500">Error Drive</span>
                    </>
                  ) : (
                    <>
                      <Cloud className="h-4 w-4 text-slate-500" />
                      <span className="text-[9px] font-bold text-slate-500">Local</span>
                    </>
                  )}
                </div>

                {documentoTieneContenidoAbrible(doc) && (
                  <button
                    type="button"
                    onClick={() => void abrirDocumento(doc)}
                    className="flex items-center gap-1 rounded-xl border border-teal-100 bg-teal-50 px-2.5 py-1.5 text-[10px] font-extrabold text-teal-800 transition-colors hover:bg-teal-100"
                    aria-label={`Ver o descargar ${doc.fileName}`}
                  >
                    <Eye className="h-3.5 w-3.5" />
                    <span>Ver</span>
                  </button>
                )}

                {capacidades.rolReal === 'TITULAR' && esUrlDriveHistoricaSegura(doc.driveUrl) && !doc.driveFileId && (
                  <a 
                    href={doc.driveUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-2 hover:bg-teal-50 text-slate-500 hover:text-teal-700 rounded-xl transition-all duration-200"
                    title="Abrir respaldo histórico en Google Drive"
                  >
                    <ExternalLink className="h-4.5 w-4.5" />
                  </a>
                )}

                {capacidades.puedeCrearOEditarRegistros && (
                  <button 
                    onClick={() => deleteDocument(doc.id)}
                    aria-label={`Eliminar documento ${doc.fileName}`}
                    className="p-2 hover:bg-rose-50 text-slate-500 hover:text-rose-500 rounded-xl transition-all duration-200"
                  >
                    <Trash2 className="h-4.5 w-4.5" />
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </section>

      {/* Uploading Modal Backdrop with Detailed Statuses */}
      {isUploading && (() => {
        const info = getUploadStatusInfo();
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
            <div className="bg-white rounded-3xl w-full max-w-sm p-6 shadow-2xl flex flex-col items-center gap-5 text-center">
              {info.isPending && (
                <Loader2 className="h-10 w-10 text-teal-700 animate-spin" />
              )}
              {info.isSuccess && (
                <CheckCircle2 className="h-12 w-12 text-teal-700" />
              )}
              {info.isError && (
                <AlertCircle className="h-12 w-12 text-rose-500" />
              )}
              
              <div>
                <h4 className="text-sm font-extrabold text-slate-800 mb-1">{info.title}</h4>
                <p className="text-xs text-slate-500 px-2 leading-relaxed">{info.description}</p>
                {info.isError && (
                  <p className="text-[10px] text-slate-600 font-semibold mt-2">
                    No se guardó ningún archivo incompleto. Revisa el formato (PDF, JPG, PNG o WebP hasta 10 MB) e inténtalo de nuevo.
                  </p>
                )}
              </div>

              {!info.isPending && (
                <button
                  onClick={resetForm}
                  className="w-full py-2.5 bg-slate-100 hover:bg-slate-200 active:bg-slate-300 text-slate-700 font-extrabold text-xs rounded-xl transition-colors"
                >
                  Entendido
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {/* Add Document Modal */}
      <Dialog
        abierto={showAddForm}
        titulo="Subir Documento Clínico"
        onCerrar={() => setShowAddForm(false)}
      >
        
        <form onSubmit={handleUpload} className="flex flex-col gap-4">
          {/* File Selection */}
          <div className="flex flex-col gap-1.5">
            <label htmlFor="doc-seleccionar-archivo-pdf-jpg-png" className="text-[10px] font-extrabold text-slate-700 uppercase">Seleccionar Archivo (PDF, JPG, PNG, WebP · máx. 10 MB)</label>
            <input
              id="doc-seleccionar-archivo-pdf-jpg-png"
              type="file"
              required
              accept=".pdf,.png,.jpg,.jpeg,.webp"
              onChange={(e) => {
                const file = e.target.files?.[0] || null;
                setSelectedFile(file);
                if (file) {
                  const baseName = file.name.substring(0, file.name.lastIndexOf('.')) || file.name;
                  setFileName(baseName);
                }
              }}
              className="w-full text-xs font-semibold text-slate-800 file:mr-4 file:py-2.5 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-extrabold file:bg-teal-50 file:text-teal-700 hover:file:bg-teal-100 cursor-pointer border border-dashed border-slate-200 p-2 rounded-xl"
            />
          </div>

          {/* File Name */}
          <div className="flex flex-col gap-1.5">
            <label htmlFor="doc-nombre-del-archivo-en-app" className="text-[10px] font-extrabold text-slate-700 uppercase">Nombre del Archivo en App</label>
            <input
              id="doc-nombre-del-archivo-en-app"
              type="text"
              required
              value={fileName}
              onChange={(e) => setFileName(e.target.value)}
              placeholder="Ej. Receta_Losartan_Carlos"
              className="h-11 px-4 bg-white border border-slate-200 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/10 rounded-xl text-xs font-semibold text-slate-900 placeholder:text-slate-400 outline-none transition-colors"
            />
          </div>

          {/* Document Type */}
          <div className="flex flex-col gap-1.5">
            <label htmlFor="doc-tipo-de-documento" className="text-[10px] font-extrabold text-slate-700 uppercase">Tipo de Documento</label>
            <select
              id="doc-tipo-de-documento"
              value={docType}
              onChange={(e) => setDocType(e.target.value as DocumentType)}
              className="h-11 px-4 bg-white border border-slate-200 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/10 rounded-xl text-xs font-semibold text-slate-900 outline-none transition-colors"
            >
              <option value="PRESCRIPTION">Fórmula Médica (Receta)</option>
              <option value="LAB_RESULT">Resultado de Laboratorio</option>
              <option value="MEDICAL_ORDER">Orden Médica</option>
              <option value="CERTIFICATE">Certificado Clínico</option>
              <option value="PDF">Archivo PDF General</option>
              <option value="IMAGE">Imagen Médica (Radiografía, etc.)</option>
              <option value="OTHER">Otro</option>
            </select>
          </div>

          {/* Description */}
          <div className="flex flex-col gap-1.5">
            <label htmlFor="doc-detalles-indicaciones-opcional" className="text-[10px] font-extrabold text-slate-700 uppercase">Detalles / Indicaciones (Opcional)</label>
            <textarea
              id="doc-detalles-indicaciones-opcional"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Vigente por 3 meses, control lipídico, etc."
              className="h-16 p-3 bg-white border border-slate-200 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/10 rounded-xl text-xs font-semibold text-slate-900 placeholder:text-slate-400 outline-none resize-none transition-colors"
            />
          </div>

          {/* Actions */}
          <div className="flex gap-2.5 mt-2.5">
            <button
              type="button"
              onClick={() => {
                setShowAddForm(false);
                setSelectedFile(null);
                setFileName('');
              }}
              className="flex-1 h-11 border border-slate-200 hover:bg-slate-50 font-extrabold text-xs text-slate-500 rounded-xl transition-colors"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="flex-1 h-11 bg-teal-700 hover:bg-teal-800 active:bg-teal-900 text-white font-extrabold text-xs rounded-xl flex items-center justify-center gap-1.5 shadow-md shadow-teal-600/10 transition-colors"
            >
              <Save className="h-4 w-4" />
              <span>Subir</span>
            </button>
          </div>
        </form>      </Dialog>

    </div>
  );
}
