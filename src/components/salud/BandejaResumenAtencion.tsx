'use client';

/**
 * Bandeja de verificación de «Última atención» (PDF, foto Modo Rápido o manual).
 *
 * Extrae el texto de PDFs digitales 100 % en el navegador (`extraerTextoPdf`),
 * soporta foto con cámara/galería en Modo Rápido sin debilitar la CSP y exige
 * confirmación explícita antes de archivar en Drive, registrar en Ficha médica,
 * actualizar Medicamentos vigentes y crear seguimientos *Por agendar*.
 */

import React, { useId, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  ClipboardPaste,
  FileUp,
  PenLine,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { useAviso } from '@/context/Avisos';
import type { MedicalAppointment, MedicationPrescription } from '@/domain/models';
import { excedeTamanoPdf, extraerTextoPdf } from '@/lib/extraerTextoPdf';
import { parsearResumenAtencionPdf } from '@/lib/lectorResumenAtencion';
import { validarAdjunto, mensajeRechazoAdjunto } from '@/lib/importacionManual';
import type {
  EntradaControlAtencion,
  EntradaMedicamentoAtencion,
} from '@/lib/citasUnificadas';

export interface BandejaResumenAtencionProps {
  memberId: string;
  hoy: string;
  citaAsociada?: MedicalAppointment | null;
  responsablesDisponibles?: ReadonlyArray<{ email: string; nombre: string }>;
  onCancelar: () => void;
  onCompletado?: () => void;
}

type ModoCaptura = 'pdf' | 'foto' | 'texto' | 'manual';

interface MedEditable {
  clave: string;
  name: string;
  dose: string;
  durationDays: string;
  quantity: string;
  quantityUnit: MedicationPrescription['quantityUnit'];
  frequencyType: MedicationPrescription['frequencyType'];
  instructions: string;
}

interface ControlEditable {
  clave: string;
  checkupType: string;
  scheduledDate: string;
  notes: string;
  responsibleEmail: string;
}

const CAMPO =
  'h-10 w-full px-3 bg-white border border-slate-300 focus:border-teal-700 focus:ring-2 focus:ring-teal-700/20 rounded-xl text-xs font-semibold text-slate-900 placeholder:text-slate-500 outline-none';

let seq = 0;
const nextKey = (pref: string) => `${pref}-${Date.now()}-${seq++}`;

export default function BandejaResumenAtencion({
  memberId,
  hoy,
  citaAsociada,
  responsablesDisponibles = [],
  onCancelar,
  onCompletado,
}: BandejaResumenAtencionProps) {
  const ids = useId();
  const { uploadDocument, registrarResumenAtencion, origenDatos } = useApp();
  const avisar = useAviso();

  const fechaCita = citaAsociada
    ? (citaAsociada.date || String(citaAsociada.scheduledAt ?? '').slice(0, 10) || hoy)
    : hoy;

  const [modo, setModo] = useState<ModoCaptura>('pdf');
  const [texto, setTexto] = useState('');
  const [archivo, setArchivo] = useState<File | null>(null);
  const [leyendo, setLeyendo] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [errorArchivo, setErrorArchivo] = useState<string | null>(null);
  const [avisosLectura, setAvisosLectura] = useState<string[]>([]);
  const [bloqueoEspecie, setBloqueoEspecie] = useState(false);
  const [estadoLectura, setEstadoLectura] = useState<string | null>(null);

  // Campos de la atención
  const [fecha, setFecha] = useState(fechaCita);
  const [especialidad, setEspecialidad] = useState(() => citaAsociada?.specialty ?? '');
  const [profesional, setProfesional] = useState(() => citaAsociada?.doctorName ?? '');
  const [institucion, setInstitucion] = useState(() => citaAsociada?.location ?? '');
  const [cups, setCups] = useState('');
  const [diagnosticoPrincipal, setDiagnosticoPrincipal] = useState('');
  const [analisis, setAnalisis] = useState('');
  const [tratamiento, setTratamiento] = useState('');

  // Casillas de confirmación por destino (a, b, c, d)
  const [archivarEnDrive, setArchivarEnDrive] = useState(false);
  const [guardarHistorial, setGuardarHistorial] = useState(true);
  const [agregarACronicas, setAgregarACronicas] = useState(false);
  const [guardarMedicamentos, setGuardarMedicamentos] = useState(false);
  const [guardarControles, setGuardarControles] = useState(false);

  const [medicamentos, setMedicamentos] = useState<MedEditable[]>([]);
  const [controles, setControles] = useState<ControlEditable[]>([]);
  const [revisado, setRevisado] = useState(false);

  const aplicarExtraccion = (contenido: string, origen: string) => {
    const ext = parsearResumenAtencionPdf(contenido, hoy);
    const esVet = ext.especieDetectada === 'MASCOTA';
    setBloqueoEspecie(esVet);
    setAvisosLectura(ext.avisos);
    setRevisado(false);
    if (esVet) return;

    if (ext.fecha) setFecha(ext.fecha);
    if (ext.especialidad) setEspecialidad(ext.especialidad);
    if (ext.profesional) setProfesional(ext.profesional);
    if (ext.institucion) setInstitucion(ext.institucion);
    if (ext.cups) setCups(ext.cups);
    if (ext.diagnosticoPrincipal) setDiagnosticoPrincipal(ext.diagnosticoPrincipal);
    if (ext.analisis) setAnalisis(ext.analisis);
    if (ext.tratamiento) setTratamiento(ext.tratamiento);

    if (ext.medicamentos.length > 0) {
      setMedicamentos(
        ext.medicamentos.map((m) => ({
          clave: nextKey('med'),
          name: m.nombre,
          dose: m.dosis,
          durationDays: String(m.duracionDias ?? 30),
          quantity: String(m.cantidad ?? 30),
          quantityUnit: m.cantidadUnidad,
          frequencyType: m.frecuenciaTipo,
          instructions: m.indicaciones,
        })),
      );
      setGuardarMedicamentos(true);
    }

    if (ext.controles.length > 0) {
      setControles(
        ext.controles.map((c) => ({
          clave: nextKey('ctrl'),
          checkupType: c.titulo,
          scheduledDate: c.fechaObjetivo || hoy,
          notes: c.notas,
          responsibleEmail: citaAsociada?.responsibleEmail ?? '',
        })),
      );
      setGuardarControles(true);
    }

    setEstadoLectura(
      `${origen}: confianza ${ext.confianza}. ` +
        `${ext.medicamentos.length} medicamento(s) y ${ext.controles.length} seguimiento(s) detectados.`,
    );
  };

  const alElegirPdf = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    setErrorArchivo(null);
    if (!f) return;
    if (excedeTamanoPdf(f.size)) {
      setErrorArchivo('El archivo supera los 8 MB.');
      return;
    }
    setArchivo(f);
    if (origenDatos === 'REAL') setArchivarEnDrive(true);
    setLeyendo(true);
    try {
      const r = await extraerTextoPdf(new Uint8Array(await f.arrayBuffer()), undefined, {
        conLineas: true,
      });
      if (r.estado === 'ok') {
        setTexto(r.texto);
        aplicarExtraccion(r.texto, `«${f.name}»`);
      } else {
        setErrorArchivo(
          r.estado === 'sin_texto'
            ? 'El PDF no tiene texto seleccionable (parece escaneado). El archivo quedó adjunto; completa los campos esenciales manualmente.'
            : 'No se pudo extraer el texto del PDF. El archivo quedó adjunto; completa los campos manualmente.',
        );
      }
    } catch {
      setErrorArchivo('Error leyendo el PDF. Completa los campos manualmente.');
    } finally {
      setLeyendo(false);
    }
  };

  const alElegirFoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    setErrorArchivo(null);
    if (!f) return;
    const valid = validarAdjunto({ name: f.name, type: f.type, size: f.size });
    if (!valid.ok) {
      setErrorArchivo(mensajeRechazoAdjunto(valid.motivo));
      return;
    }
    setArchivo(f);
    if (origenDatos === 'REAL') setArchivarEnDrive(true);
    setEstadoLectura(`Foto adjunta («${f.name}»). Completa los 4 datos esenciales del Modo Rápido y confirma.`);
  };

  const puedeGuardar = useMemo(() => {
    if (bloqueoEspecie || guardando || leyendo || !revisado) return false;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return false;
    if (!especialidad.trim() && !diagnosticoPrincipal.trim()) return false;
    return true;
  }, [bloqueoEspecie, diagnosticoPrincipal, especialidad, fecha, guardando, leyendo, revisado]);

  const agregarMedicamentoVacio = () => {
    setGuardarMedicamentos(true);
    setMedicamentos((prev) => [
      ...prev,
      {
        clave: nextKey('med'),
        name: '',
        dose: '',
        durationDays: '30',
        quantity: '30',
        quantityUnit: 'tablets',
        frequencyType: 'ONCE_DAILY',
        instructions: '',
      },
    ]);
  };

  const agregarControlVacio = () => {
    setGuardarControles(true);
    setControles((prev) => [
      ...prev,
      {
        clave: nextKey('ctrl'),
        checkupType: especialidad.trim() ? `Control ${especialidad.trim()}` : 'Control médico',
        scheduledDate: hoy,
        notes: '',
        responsibleEmail: citaAsociada?.responsibleEmail ?? '',
      },
    ]);
  };

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!puedeGuardar) return;
    setGuardando(true);
    try {
      let soporteDocId: string | null = null;
      if (archivarEnDrive && archivo && origenDatos === 'REAL') {
        const esPdf = archivo.type === 'application/pdf' || archivo.name.toLowerCase().endsWith('.pdf');
        soporteDocId = await uploadDocument(
          memberId,
          {
            fileName: archivo.name,
            fileType: esPdf ? 'PDF' : 'IMAGE',
            description: `Resumen de atención · ${especialidad.trim() || 'Consulta médica'} (${fecha})`,
          },
          archivo,
        );
      }

      const medsGuardar: EntradaMedicamentoAtencion[] = guardarMedicamentos
        ? medicamentos
            .filter((m) => m.name.trim().length > 0)
            .map((m) => ({
              name: m.name.trim(),
              dose: m.dose.trim() || 'Según fórmula',
              durationDays: Number(m.durationDays) > 0 ? Number(m.durationDays) : 30,
              quantity: Number(m.quantity) > 0 ? Number(m.quantity) : 30,
              quantityUnit: m.quantityUnit,
              frequencyType: m.frequencyType,
              instructions: m.instructions.trim() || null,
            }))
        : [];

      const ctrlsGuardar: EntradaControlAtencion[] = guardarControles
        ? controles
            .filter((c) => c.checkupType.trim().length > 0 && /^\d{4}-\d{2}-\d{2}$/.test(c.scheduledDate))
            .map((c) => ({
              checkupType: c.checkupType.trim(),
              scheduledDate: c.scheduledDate,
              notes: c.notes.trim() || null,
              responsibleEmail: c.responsibleEmail.trim() || null,
            }))
        : [];

      if (guardarHistorial || medsGuardar.length > 0 || ctrlsGuardar.length > 0 || citaAsociada) {
        registrarResumenAtencion({
          memberId,
          citaId: citaAsociada?.id ?? null,
          soporteDocId,
          fecha,
          especialidad: especialidad.trim() || 'Consulta médica',
          profesional: profesional.trim() || null,
          institucion: institucion.trim() || null,
          cups: cups.trim() || null,
          diagnosticoPrincipal: diagnosticoPrincipal.trim() || 'Atención clínica registrada',
          analisis: analisis.trim() || null,
          tratamiento: tratamiento.trim() || null,
          agregarDiagnosticoACronicas: agregarACronicas,
          medicamentos: medsGuardar,
          controlesPorAgendar: ctrlsGuardar,
        });
      }

      avisar('Resumen de atención guardado correctamente.');
      onCompletado?.();
    } finally {
      setGuardando(false);
    }
  };

  const MODOS: ReadonlyArray<{ id: ModoCaptura; etiqueta: string; Icono: typeof FileUp }> = [
    { id: 'pdf', etiqueta: 'Subir PDF', Icono: FileUp },
    { id: 'foto', etiqueta: 'Foto rápida', Icono: Camera },
    { id: 'texto', etiqueta: 'Pegar texto', Icono: ClipboardPaste },
    { id: 'manual', etiqueta: 'A mano', Icono: PenLine },
  ];

  return (
    <form onSubmit={enviar} className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-3 rounded-2xl border border-slate-200 p-3">
        <legend className="px-1 text-[10px] font-black uppercase text-slate-800">
          Documento o resumen de consulta
        </legend>
        <p className="text-[11px] font-semibold text-slate-700">
          Lectura 100 % en este dispositivo con pdfjs-dist: el texto del documento no sale hacia terceros.
        </p>

        <div role="group" aria-label="Cómo cargar el resumen de atención" className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {MODOS.map(({ id, etiqueta, Icono }) => (
            <button
              key={id}
              type="button"
              aria-pressed={modo === id}
              onClick={() => setModo(id)}
              className={`flex h-10 items-center justify-center gap-1.5 rounded-xl border text-[11px] font-extrabold transition-colors ${
                modo === id
                  ? 'border-teal-700 bg-teal-700 text-white'
                  : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
              }`}
            >
              <Icono aria-hidden className="h-4 w-4" />
              <span>{etiqueta}</span>
            </button>
          ))}
        </div>

        {modo === 'pdf' && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${ids}-pdf`} className="text-[11px] font-extrabold uppercase text-slate-800">
              Resumen de atención en PDF (máx. 8 MB)
            </label>
            <input
              id={`${ids}-pdf`}
              type="file"
              accept="application/pdf,.pdf"
              onChange={alElegirPdf}
              disabled={leyendo}
              className="text-xs font-semibold text-slate-800 file:mr-3 file:rounded-lg file:border-0 file:bg-teal-50 file:px-3 file:py-2 file:text-xs file:font-extrabold file:text-teal-800"
            />
            {leyendo && <p role="status" className="text-xs font-bold text-teal-800">Leyendo PDF en el navegador…</p>}
          </div>
        )}

        {modo === 'foto' && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${ids}-foto`} className="text-[11px] font-extrabold uppercase text-slate-800">
              Foto del resumen o fórmula (Modo Rápido · cámara o galería)
            </label>
            <input
              id={`${ids}-foto`}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              capture="environment"
              onChange={alElegirFoto}
              className="text-xs font-semibold text-slate-800 file:mr-3 file:rounded-lg file:border-0 file:bg-teal-50 file:px-3 file:py-2 file:text-xs file:font-extrabold file:text-teal-800"
            />
            <p className="text-[11px] font-semibold text-slate-600">
              Adjunta la foto y completa abajo Fecha, Especialidad, Diagnóstico y Plan en segundos.
            </p>
          </div>
        )}

        {modo === 'texto' && (
          <div className="flex flex-col gap-2">
            <label htmlFor={`${ids}-texto`} className="text-[11px] font-extrabold uppercase text-slate-800">
              Texto del resumen de atención
            </label>
            <textarea
              id={`${ids}-texto`}
              rows={5}
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              placeholder={'CONSULTA EXTERNA\nFECHA: 14/08/2026\nESPECIALIDAD: Endocrinología\nDIAGNÓSTICO PRINCIPAL: ...'}
              className="rounded-xl border border-slate-300 bg-white p-3 font-mono text-xs text-slate-900 outline-none focus:border-teal-700"
            />
            <button
              type="button"
              disabled={!texto.trim()}
              onClick={() => aplicarExtraccion(texto, 'Texto pegado')}
              className="h-9 self-start rounded-xl bg-slate-800 px-3.5 text-xs font-extrabold text-white hover:bg-slate-900 disabled:opacity-50"
            >
              Leer resumen del texto
            </button>
          </div>
        )}

        {errorArchivo && <p role="alert" className="text-xs font-bold text-rose-800">{errorArchivo}</p>}
        {estadoLectura && <p role="status" className="text-xs font-bold text-teal-800">{estadoLectura}</p>}
        {avisosLectura.length > 0 && (
          <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-2.5">
            <ul className="flex flex-col gap-1">
              {avisosLectura.map((a, i) => (
                <li key={i} className="flex items-start gap-1.5 text-[11px] font-bold text-amber-900">
                  <AlertTriangle aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{a}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </fieldset>

      {/* Campos verificables de la atención */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label htmlFor={`${ids}-fecha`} className="text-[11px] font-extrabold uppercase text-slate-800">
            Fecha de la atención *
          </label>
          <input id={`${ids}-fecha`} type="date" required value={fecha} onChange={(e) => { setFecha(e.target.value); setRevisado(false); }} className={CAMPO} />
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor={`${ids}-esp`} className="text-[11px] font-extrabold uppercase text-slate-800">
            Especialidad *
          </label>
          <input id={`${ids}-esp`} type="text" value={especialidad} onChange={(e) => { setEspecialidad(e.target.value); setRevisado(false); }} placeholder="Ej. Medicina Interna, Cardiología" className={CAMPO} />
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor={`${ids}-prof`} className="text-[11px] font-extrabold uppercase text-slate-800">
            Profesional
          </label>
          <input id={`${ids}-prof`} type="text" value={profesional} onChange={(e) => setProfesional(e.target.value)} placeholder="Ej. Dra. Valentina Ficticia" className={CAMPO} />
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor={`${ids}-inst`} className="text-[11px] font-extrabold uppercase text-slate-800">
            Institución / CUPS
          </label>
          <div className="grid grid-cols-3 gap-2">
            <input aria-label="Institución de atención" type="text" value={institucion} onChange={(e) => setInstitucion(e.target.value)} placeholder="Clínica / IPS" className={`${CAMPO} col-span-2`} />
            <input aria-label="Código CUPS" type="text" value={cups} onChange={(e) => setCups(e.target.value)} placeholder="CUPS" className={CAMPO} />
          </div>
        </div>

        <div className="flex flex-col gap-1 sm:col-span-2">
          <label htmlFor={`${ids}-dx`} className="text-[11px] font-extrabold uppercase text-slate-800">
            Diagnóstico principal *
          </label>
          <input id={`${ids}-dx`} type="text" value={diagnosticoPrincipal} onChange={(e) => { setDiagnosticoPrincipal(e.target.value); setRevisado(false); }} placeholder="Ej. Control metabólico en seguimiento" className={CAMPO} />
        </div>

        <div className="flex flex-col gap-1 sm:col-span-2">
          <label htmlFor={`${ids}-analisis`} className="text-[11px] font-extrabold uppercase text-slate-800">
            Análisis clínico (opcional)
          </label>
          <textarea id={`${ids}-analisis`} rows={2} value={analisis} onChange={(e) => setAnalisis(e.target.value)} className="rounded-xl border border-slate-300 bg-white p-2.5 text-xs font-semibold text-slate-900" />
        </div>

        <div className="flex flex-col gap-1 sm:col-span-2">
          <label htmlFor={`${ids}-trat`} className="text-[11px] font-extrabold uppercase text-slate-800">
            Tratamiento e indicaciones
          </label>
          <textarea id={`${ids}-trat`} rows={2} value={tratamiento} onChange={(e) => setTratamiento(e.target.value)} placeholder="Plan terapéutico y recomendaciones" className="rounded-xl border border-slate-300 bg-white p-2.5 text-xs font-semibold text-slate-900" />
        </div>
      </div>

      {/* Destinos confirmables (a, b, c, d) */}
      <section className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3.5" aria-label="Acciones a registrar al confirmar">
        <h4 className="text-[11px] font-black uppercase text-slate-800">Qué se guardará en el expediente</h4>

        <label className="flex items-start gap-2 text-xs font-bold text-slate-800">
          <input
            type="checkbox"
            checked={archivarEnDrive && Boolean(archivo) && origenDatos === 'REAL'}
            disabled={!archivo || origenDatos !== 'REAL'}
            onChange={(e) => setArchivarEnDrive(e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-teal-700"
          />
          <span>
            Archivar soporte en Documentos (Google Drive)
            {!archivo ? ' — adjunta un PDF o foto arriba para activarlo.' : origenDatos !== 'REAL' ? ' — en demostración no se sube a Drive.' : ` (${archivo.name})`}
          </span>
        </label>

        <label className="flex items-start gap-2 text-xs font-bold text-slate-800">
          <input
            type="checkbox"
            checked={guardarHistorial}
            onChange={(e) => setGuardarHistorial(e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-teal-700"
          />
          <span>Registrar atención en el historial de Ficha médica</span>
        </label>

        <label className="ml-6 flex items-start gap-2 text-xs font-semibold text-slate-700">
          <input
            type="checkbox"
            checked={agregarACronicas}
            disabled={!diagnosticoPrincipal.trim()}
            onChange={(e) => setAgregarACronicas(e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-teal-700"
          />
          <span>Agregar el diagnóstico principal a Condiciones crónicas activas</span>
        </label>

        {/* (c) Medicamentos */}
        <div className="flex flex-col gap-2 border-t border-slate-200 pt-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-xs font-bold text-slate-800">
              <input
                type="checkbox"
                checked={guardarMedicamentos}
                onChange={(e) => setGuardarMedicamentos(e.target.checked)}
                className="h-4 w-4 accent-teal-700"
              />
              <span>Agregar medicamentos formulados a Medicamentos vigentes ({medicamentos.length})</span>
            </label>
            <button
              type="button"
              onClick={agregarMedicamentoVacio}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-extrabold text-slate-800 hover:bg-slate-100"
            >
              <Plus aria-hidden className="h-3.5 w-3.5" /> Agregar fármaco
            </button>
          </div>

          {guardarMedicamentos && medicamentos.length > 0 && (
            <div className="flex flex-col gap-2">
              {medicamentos.map((m, idx) => (
                <div key={m.clave} className="grid grid-cols-1 sm:grid-cols-12 gap-1.5 items-center rounded-xl border border-slate-200 bg-white p-2">
                  <input
                    aria-label={`Medicamento ${idx + 1}: nombre`}
                    value={m.name}
                    placeholder="Nombre del medicamento"
                    onChange={(e) => setMedicamentos((prev) => prev.map((x) => x.clave === m.clave ? { ...x, name: e.target.value } : x))}
                    className={`${CAMPO} sm:col-span-5`}
                  />
                  <input
                    aria-label={`Medicamento ${idx + 1}: dosis`}
                    value={m.dose}
                    placeholder="Dosis (ej. 500 mg)"
                    onChange={(e) => setMedicamentos((prev) => prev.map((x) => x.clave === m.clave ? { ...x, dose: e.target.value } : x))}
                    className={`${CAMPO} sm:col-span-3`}
                  />
                  <input
                    aria-label={`Medicamento ${idx + 1}: duración en días`}
                    value={m.durationDays}
                    inputMode="numeric"
                    placeholder="Días"
                    onChange={(e) => setMedicamentos((prev) => prev.map((x) => x.clave === m.clave ? { ...x, durationDays: e.target.value } : x))}
                    className={`${CAMPO} sm:col-span-2`}
                  />
                  <input
                    aria-label={`Medicamento ${idx + 1}: cantidad`}
                    value={m.quantity}
                    inputMode="numeric"
                    placeholder="Cant."
                    onChange={(e) => setMedicamentos((prev) => prev.map((x) => x.clave === m.clave ? { ...x, quantity: e.target.value } : x))}
                    className={`${CAMPO} sm:col-span-1`}
                  />
                  <button
                    type="button"
                    aria-label={`Quitar medicamento ${idx + 1}`}
                    onClick={() => setMedicamentos((prev) => prev.filter((x) => x.clave !== m.clave))}
                    className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-700 hover:bg-rose-50 hover:text-rose-800 sm:col-span-1"
                  >
                    <Trash2 aria-hidden className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* (d) Seguimientos Por agendar */}
        <div className="flex flex-col gap-2 border-t border-slate-200 pt-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-xs font-bold text-slate-800">
              <input
                type="checkbox"
                checked={guardarControles}
                onChange={(e) => setGuardarControles(e.target.checked)}
                className="h-4 w-4 accent-teal-700"
              />
              <span>Crear seguimientos en Citas → Por agendar ({controles.length})</span>
            </label>
            <button
              type="button"
              onClick={agregarControlVacio}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-extrabold text-slate-800 hover:bg-slate-100"
            >
              <Plus aria-hidden className="h-3.5 w-3.5" /> Agregar control
            </button>
          </div>

          {guardarControles && controles.length > 0 && (
            <div className="flex flex-col gap-2">
              {controles.map((c, idx) => (
                <div key={c.clave} className="grid grid-cols-1 sm:grid-cols-12 gap-1.5 items-center rounded-xl border border-slate-200 bg-white p-2">
                  <input
                    aria-label={`Seguimiento ${idx + 1}: descripción`}
                    value={c.checkupType}
                    placeholder="Ej. Control Endocrinología en 3 meses"
                    onChange={(e) => setControles((prev) => prev.map((x) => x.clave === c.clave ? { ...x, checkupType: e.target.value } : x))}
                    className={`${CAMPO} sm:col-span-5`}
                  />
                  <input
                    aria-label={`Seguimiento ${idx + 1}: fecha objetivo`}
                    type="date"
                    value={c.scheduledDate}
                    onChange={(e) => setControles((prev) => prev.map((x) => x.clave === c.clave ? { ...x, scheduledDate: e.target.value } : x))}
                    className={`${CAMPO} sm:col-span-3`}
                  />
                  <select
                    aria-label={`Seguimiento ${idx + 1}: responsable opcional`}
                    value={c.responsibleEmail}
                    onChange={(e) => setControles((prev) => prev.map((x) => x.clave === c.clave ? { ...x, responsibleEmail: e.target.value } : x))}
                    className={`${CAMPO} sm:col-span-3`}
                  >
                    <option value="">Solo titular</option>
                    {responsablesDisponibles.map((r) => (
                      <option key={r.email} value={r.email}>{r.nombre}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    aria-label={`Quitar seguimiento ${idx + 1}`}
                    onClick={() => setControles((prev) => prev.filter((x) => x.clave !== c.clave))}
                    className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-700 hover:bg-rose-50 hover:text-rose-800 sm:col-span-1"
                  >
                    <Trash2 aria-hidden className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {bloqueoEspecie && (
        <p role="alert" className="text-xs font-bold text-rose-800">
          Este documento parece veterinario y no puede guardarse en la ficha clínica de una persona.
        </p>
      )}

      <label className="flex items-start gap-2 rounded-xl border border-slate-200 bg-white p-3 text-xs font-bold text-slate-800">
        <input
          type="checkbox"
          checked={revisado}
          onChange={(e) => setRevisado(e.target.checked)}
          className="mt-0.5 h-4 w-4 accent-teal-700"
        />
        <span>Revisé estos datos contra el resumen original y coinciden.</span>
      </label>

      <div className="flex gap-2.5">
        <button
          type="button"
          onClick={onCancelar}
          className="h-11 flex-1 rounded-xl border border-slate-300 text-xs font-extrabold text-slate-800 hover:bg-slate-50"
        >
          Cancelar
        </button>
        <button
          type="submit"
          disabled={!puedeGuardar}
          className="flex h-11 flex-[2] items-center justify-center gap-1.5 rounded-xl bg-teal-700 text-xs font-extrabold text-white hover:bg-teal-800 disabled:opacity-50"
        >
          <Save aria-hidden className="h-4 w-4" />
          <span>{guardando ? 'Guardando…' : 'Confirmar y guardar atención'}</span>
        </button>
      </div>
    </form>
  );
}
