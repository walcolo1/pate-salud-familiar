'use client';

/**
 * Bandeja de verificación de «Boleta de cita» (PDF, Foto Modo Rápido, Texto o Manual).
 *
 * · Extrae texto de PDFs digitales 100 % en el navegador (`extraerTextoPdf`, conLineas: true).
 * · Foto Modo Rápido con `capture="environment"` sin `getUserMedia` ni OCR externo.
 * · Soporta agendar un seguimiento pendiente de *Por agendar* reutilizando su
 *   orden y documento de respaldo sin duplicar archivos en Drive.
 * · Exige revisión humana explícita tras cualquier lectura automática o foto.
 */

import React, { useId, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  ClipboardPaste,
  FileUp,
  PenLine,
  Save,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { useAviso } from '@/context/Avisos';
import type { MedicalAppointment, PeriodicCheckup } from '@/domain/models';
import { excedeTamanoPdf, extraerTextoPdf } from '@/lib/extraerTextoPdf';
import { parsearBoletaCita } from '@/lib/lectorBoletaCita';
import { validarAdjunto, mensajeRechazoAdjunto } from '@/lib/importacionManual';
import { parsearNotaControl, serializarNotaControl } from '@/lib/citasUnificadas';
import { normalizarFechaSolo } from '@/lib/mapeoFilas';

export type ModoCapturaBoleta = 'pdf' | 'foto' | 'texto' | 'manual';

export interface ResultadoBoletaGuardada {
  cita: MedicalAppointment;
  esEdicion: boolean;
  desdeControlId: string | null;
}

export interface BandejaBoletaCitaProps {
  memberId: string;
  hoy: string;
  modoInicial?: ModoCapturaBoleta;
  citaInicial?: MedicalAppointment | null;
  controlInicial?: PeriodicCheckup | null;
  responsablesDisponibles?: ReadonlyArray<{ email: string; nombre: string }>;
  onCancelar: () => void;
  onGuardada: (resultado: ResultadoBoletaGuardada) => void;
}

const CAMPO =
  'h-10 w-full px-3 bg-white border border-slate-300 focus:border-teal-700 focus:ring-2 focus:ring-teal-700/20 rounded-xl text-xs font-semibold text-slate-900 placeholder:text-slate-500 outline-none';

function extraerEspecialidadDesdeNota(textoLibre: string): string {
  const m = textoLibre.match(/Especialidad\s*:\s*([^·\n]+)/i);
  return m ? m[1].trim() : '';
}

function unirUbicacion(institucion: string, consultorio: string, direccion: string): string {
  const base = institucion.trim();
  const baseMin = base.toLowerCase();
  const partes: string[] = [];
  if (base) partes.push(base);

  const cons = consultorio.trim();
  if (cons && !baseMin.includes(cons.toLowerCase())) {
    const prefijado = /^(?:consultorio|sala|m[oó]dulo|torre|oficina)\b/i.test(cons)
      ? cons
      : `Consultorio ${cons}`;
    partes.push(prefijado);
  }

  const dir = direccion.trim();
  if (dir && !baseMin.includes(dir.toLowerCase())) {
    partes.push(dir);
  }

  return partes.join(' · ');
}

export default function BandejaBoletaCita({
  memberId,
  hoy,
  modoInicial = 'manual',
  citaInicial = null,
  controlInicial = null,
  responsablesDisponibles = [],
  onCancelar,
  onGuardada,
}: BandejaBoletaCitaProps) {
  const ids = useId();
  const {
    uploadDocument,
    addAppointment,
    updateAppointment,
    updateCheckup,
    updateMedicalOrder,
    origenDatos,
  } = useApp();
  const avisar = useAviso();

  const metaControl = useMemo(
    () => (controlInicial ? parsearNotaControl(controlInicial.results) : null),
    [controlInicial],
  );

  const [modo, setModo] = useState<ModoCapturaBoleta>(() => (citaInicial ? 'manual' : modoInicial));
  const [texto, setTexto] = useState('');
  const [archivo, setArchivo] = useState<File | null>(null);
  const [leyendo, setLeyendo] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [errorArchivo, setErrorArchivo] = useState<string | null>(null);
  const [avisosLectura, setAvisosLectura] = useState<string[]>([]);
  const [bloqueoEspecie, setBloqueoEspecie] = useState(false);
  const [estadoLectura, setEstadoLectura] = useState<string | null>(null);

  const [fecha, setFecha] = useState<string>(() => {
    if (citaInicial) {
      return normalizarFechaSolo(citaInicial.date || citaInicial.scheduledAt) || hoy;
    }
    if (controlInicial) {
      return normalizarFechaSolo(controlInicial.scheduledDate) || hoy;
    }
    return hoy;
  });

  const [hora, setHora] = useState<string>(() => {
    if (citaInicial) {
      const h = (citaInicial.time ?? '').trim();
      if (/^\d{2}:\d{2}/.test(h)) return h.slice(0, 5);
      if (citaInicial.scheduledAt?.includes('T')) {
        return citaInicial.scheduledAt.split('T')[1].slice(0, 5);
      }
    }
    return '09:00';
  });

  const [especialidad, setEspecialidad] = useState<string>(() => {
    if (citaInicial) return citaInicial.specialty ?? '';
    if (metaControl) return extraerEspecialidadDesdeNota(metaControl.textoLibre);
    return '';
  });

  const [profesional, setProfesional] = useState<string>(() => {
    if (citaInicial) return citaInicial.doctorName ?? '';
    if (controlInicial) return controlInicial.doctorName ?? '';
    return '';
  });

  const [institucion, setInstitucion] = useState<string>(() => citaInicial?.location ?? '');
  const [consultorio, setConsultorio] = useState<string>('');
  const [direccion, setDireccion] = useState<string>('');
  const [cups, setCups] = useState<string>('');
  const [claseCita, setClaseCita] = useState<string>('');

  const [motivo, setMotivo] = useState<string>(() => {
    if (citaInicial) return citaInicial.reason ?? '';
    if (controlInicial) return controlInicial.checkupType ?? '';
    return '';
  });

  const [indicaciones, setIndicaciones] = useState<string>(() => {
    if (citaInicial) return citaInicial.notes ?? '';
    if (metaControl) return metaControl.textoLibre;
    return '';
  });

  const [responsable, setResponsable] = useState<string>(() => {
    if (citaInicial) return citaInicial.responsibleEmail ?? '';
    if (controlInicial) return controlInicial.responsibleEmail ?? '';
    return '';
  });

  const [archivarEnDrive, setArchivarEnDrive] = useState(false);
  const [revisado, setRevisado] = useState(() => Boolean(citaInicial));

  const aplicarExtraccion = (contenido: string, origen: string) => {
    const ext = parsearBoletaCita(contenido);
    const esVet = ext.especieDetectada === 'MASCOTA';
    setBloqueoEspecie(esVet);
    setAvisosLectura(ext.avisos);
    setRevisado(false);
    if (esVet) return;

    if (ext.fecha) setFecha(ext.fecha);
    if (ext.hora) setHora(ext.hora);
    if (ext.especialidad) setEspecialidad(ext.especialidad);
    if (ext.profesional) setProfesional(ext.profesional);
    if (ext.institucion) setInstitucion(ext.institucion);
    if (ext.consultorio) setConsultorio(ext.consultorio);
    if (ext.direccion) setDireccion(ext.direccion);
    if (ext.cups) setCups(ext.cups);
    if (ext.claseCita) setClaseCita(ext.claseCita);
    if (ext.motivo) setMotivo(ext.motivo);
    if (ext.indicaciones) setIndicaciones(ext.indicaciones);

    const detalles: string[] = [];
    if (ext.fecha) detalles.push(ext.fecha);
    if (ext.hora) detalles.push(ext.hora);
    if (ext.especialidad) detalles.push(ext.especialidad);
    setEstadoLectura(
      `${origen}: confianza ${ext.confianza}.` +
        (detalles.length > 0 ? ` Reconocido: ${detalles.join(' · ')}.` : ''),
    );
  };

  const alElegirPdf = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    setErrorArchivo(null);
    setBloqueoEspecie(false);
    setAvisosLectura([]);
    if (!f) return;
    if (excedeTamanoPdf(f.size)) {
      setErrorArchivo('El archivo supera los 8 MB.');
      return;
    }
    const valid = validarAdjunto({ name: f.name, type: f.type, size: f.size });
    if (!valid.ok) {
      setErrorArchivo(mensajeRechazoAdjunto(valid.motivo));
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
        setEstadoLectura(null);
        setErrorArchivo(
          r.estado === 'sin_texto'
            ? 'El PDF no tiene texto seleccionable (parece escaneado). Quedó adjunto; completa abajo los datos esenciales.'
            : 'No se pudo extraer el texto del PDF. Completa abajo los datos esenciales.',
        );
      }
    } catch {
      setErrorArchivo('No fue posible leer el PDF. Completa abajo los datos manualmente.');
    } finally {
      setLeyendo(false);
    }
  };

  const alElegirFoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    setErrorArchivo(null);
    setBloqueoEspecie(false);
    setAvisosLectura([]);
    if (!f) return;
    const valid = validarAdjunto({ name: f.name, type: f.type, size: f.size });
    if (!valid.ok) {
      setErrorArchivo(mensajeRechazoAdjunto(valid.motivo));
      return;
    }
    setArchivo(f);
    if (origenDatos === 'REAL') setArchivarEnDrive(true);
    setRevisado(false);
    setEstadoLectura(
      `Foto adjunta («${f.name}»). Completa abajo fecha, hora, especialidad, médico y lugar en segundos.`,
    );
  };

  const requiereConfirmacion = !citaInicial && modo !== 'manual';

  const puedeGuardar = useMemo(() => {
    if (bloqueoEspecie || guardando || leyendo) return false;
    if (requiereConfirmacion && !revisado) return false;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return false;
    if (!/^\d{2}:\d{2}$/.test(hora)) return false;
    if (!especialidad.trim() || !profesional.trim()) return false;
    if (modo === 'manual' && !citaInicial && !motivo.trim()) return false;
    return true;
  }, [
    bloqueoEspecie,
    citaInicial,
    especialidad,
    fecha,
    guardando,
    hora,
    leyendo,
    modo,
    motivo,
    profesional,
    requiereConfirmacion,
    revisado,
  ]);

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!puedeGuardar) return;
    setGuardando(true);
    try {
      const espFinal = especialidad.trim();
      const profFinal = profesional.trim();
      const motivoFinal = motivo.trim() || `Cita de ${espFinal}`;
      const lugarCompuesto = unirUbicacion(institucion, consultorio, direccion);

      const extrasNotas: string[] = [];
      const indBase = indicaciones.trim();
      const indLower = indBase.toLowerCase();
      if (consultorio.trim() && !indLower.includes(consultorio.trim().toLowerCase())) {
        extrasNotas.push(`Consultorio: ${consultorio.trim()}`);
      }
      if (direccion.trim() && !indLower.includes(direccion.trim().toLowerCase())) {
        extrasNotas.push(`Dirección: ${direccion.trim()}`);
      }
      if (cups.trim() && !indLower.includes(cups.trim().toLowerCase())) {
        extrasNotas.push(`CUPS: ${cups.trim()}`);
      }
      if (claseCita.trim() && !indLower.includes(claseCita.trim().toLowerCase())) {
        extrasNotas.push(`Clase: ${claseCita.trim()}`);
      }
      const notasCompuestas = [...extrasNotas, indBase].filter(Boolean).join(' · ');

      let nuevoSoporteDocId: string | null = null;
      if (archivarEnDrive && archivo && origenDatos === 'REAL') {
        const esPdf = archivo.type === 'application/pdf' || archivo.name.toLowerCase().endsWith('.pdf');
        nuevoSoporteDocId = await uploadDocument(
          memberId,
          {
            fileName: archivo.name,
            fileType: esPdf ? 'PDF' : 'IMAGE',
            description: `Boleta de cita · ${espFinal} (${fecha})`,
          },
          archivo,
        );
      }

      const setDocs = new Set<string>(citaInicial?.documentIds ?? []);
      if (metaControl?.soporteDocId) setDocs.add(metaControl.soporteDocId);
      if (nuevoSoporteDocId) setDocs.add(nuevoSoporteDocId);
      const docIdsFinales = Array.from(setDocs);

      const scheduledAt = `${fecha}T${hora}`;
      const respLimpio = responsable.trim() || null;

      if (citaInicial) {
        updateAppointment(citaInicial.id, {
          doctorName: profFinal,
          specialty: espFinal,
          scheduledAt,
          date: fecha,
          time: hora,
          location: lugarCompuesto,
          reason: motivoFinal,
          notes: notasCompuestas || null,
          responsibleEmail: respLimpio,
          documentIds: docIdsFinales,
        });
        const citaActualizada: MedicalAppointment = {
          ...citaInicial,
          doctorName: profFinal,
          doctor: profFinal,
          specialty: espFinal,
          scheduledAt,
          date: fecha,
          time: hora,
          location: lugarCompuesto,
          reason: motivoFinal,
          notes: notasCompuestas || null,
          responsibleEmail: respLimpio,
          documentIds: docIdsFinales,
        };
        avisar('Cita actualizada.');
        onGuardada({ cita: citaActualizada, esEdicion: true, desdeControlId: null });
        return;
      }

      const newId = addAppointment({
        memberId,
        doctorName: profFinal,
        specialty: espFinal,
        scheduledAt,
        date: fecha,
        time: hora,
        location: lugarCompuesto,
        reason: motivoFinal,
        notes: notasCompuestas || null,
        status: 'SCHEDULED',
        responsibleEmail: respLimpio,
        medicalOrderId: metaControl?.ordenId ?? undefined,
        documentIds: docIdsFinales,
      });

      if (controlInicial) {
        updateCheckup(controlInicial.id, {
          status: 'COMPLETED',
          completedDate: fecha,
          doctorName: profFinal || controlInicial.doctorName || null,
          responsibleEmail: respLimpio ?? controlInicial.responsibleEmail ?? null,
          results: serializarNotaControl({
            textoLibre: [metaControl?.textoLibre ?? '', `Agendada para ${fecha} ${hora}`]
              .filter(Boolean)
              .join(' · '),
            ordenId: metaControl?.ordenId ?? null,
            soporteDocId: metaControl?.soporteDocId ?? null,
          }),
        });
        if (metaControl?.ordenId) {
          updateMedicalOrder(metaControl.ordenId, {
            status: 'APPOINTMENT_SCHEDULED',
            relatedAppointmentId: newId,
          });
        }
      }

      const citaCreada: MedicalAppointment = {
        id: newId,
        memberId,
        doctorName: profFinal,
        doctor: profFinal,
        specialty: espFinal,
        scheduledAt,
        date: fecha,
        time: hora,
        location: lugarCompuesto,
        reason: motivoFinal,
        notes: notasCompuestas || null,
        status: 'SCHEDULED',
        responsibleEmail: respLimpio,
        medicalOrderId: metaControl?.ordenId ?? undefined,
        documentIds: docIdsFinales,
      };
      avisar(controlInicial ? 'Control agendado como cita médica.' : 'Cita médica programada.');
      onGuardada({
        cita: citaCreada,
        esEdicion: false,
        desdeControlId: controlInicial?.id ?? null,
      });
    } finally {
      setGuardando(false);
    }
  };

  const MODOS: ReadonlyArray<{ id: ModoCapturaBoleta; etiqueta: string; Icono: typeof FileUp }> = [
    { id: 'pdf', etiqueta: 'Subir PDF', Icono: FileUp },
    { id: 'foto', etiqueta: 'Foto rápida', Icono: Camera },
    { id: 'texto', etiqueta: 'Pegar texto', Icono: ClipboardPaste },
    { id: 'manual', etiqueta: 'Manual', Icono: PenLine },
  ];

  const esFotoRapida = modo === 'foto' && !citaInicial;

  return (
    <form onSubmit={enviar} className="flex flex-col gap-4">
      {!citaInicial && (
        <fieldset className="flex flex-col gap-3 rounded-2xl border border-slate-200 p-3">
          <legend className="px-1 text-[10px] font-black uppercase text-slate-800">
            Cómo cargar la boleta de cita
          </legend>

          <div
            role="group"
            aria-label="Modo de registro de la cita"
            className="grid grid-cols-2 sm:grid-cols-4 gap-2"
          >
            {MODOS.map(({ id, etiqueta, Icono }) => (
              <button
                key={id}
                type="button"
                aria-pressed={modo === id}
                onClick={() => {
                  setModo(id);
                  setErrorArchivo(null);
                  setBloqueoEspecie(false);
                  setAvisosLectura([]);
                  setEstadoLectura(null);
                }}
                className={`flex h-10 items-center justify-center gap-1.5 rounded-xl border text-[11px] font-extrabold ${
                  modo === id
                    ? 'border-teal-700 bg-teal-700 text-white'
                    : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                }`}
              >
                <Icono aria-hidden="true" className="h-4 w-4" />
                <span>{etiqueta}</span>
              </button>
            ))}
          </div>

          {modo === 'pdf' && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${ids}-pdf`} className="text-[11px] font-extrabold uppercase text-slate-800">
                Boleta de cita en PDF (máx. 8 MB)
              </label>
              <input
                id={`${ids}-pdf`}
                type="file"
                accept="application/pdf,.pdf"
                onChange={alElegirPdf}
                disabled={leyendo}
                className="text-xs font-semibold text-slate-800 file:mr-3 file:rounded-lg file:border-0 file:bg-teal-50 file:px-3 file:py-2 file:text-xs file:font-extrabold file:text-teal-800"
              />
              <p className="text-[11px] font-semibold text-slate-600">
                Lectura 100 % en tu navegador con pdfjs-dist. Revisa siempre los datos extraídos antes de guardar.
              </p>
              {leyendo && (
                <p role="status" className="text-xs font-bold text-teal-800">
                  Leyendo boleta PDF en este dispositivo…
                </p>
              )}
            </div>
          )}

          {modo === 'foto' && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${ids}-foto`} className="text-[11px] font-extrabold uppercase text-slate-800">
                Foto de la boleta o recordatorio (Modo Rápido)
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
                La foto se adjunta como soporte sin OCR automático. Completa los 4 datos esenciales abajo para guardarla en segundos.
              </p>
            </div>
          )}

          {modo === 'texto' && (
            <div className="flex flex-col gap-2">
              <label htmlFor={`${ids}-texto`} className="text-[11px] font-extrabold uppercase text-slate-800">
                Texto de la boleta o confirmación
              </label>
              <textarea
                id={`${ids}-texto`}
                rows={4}
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
                placeholder={'Especialidad: Cardiología\nFecha de cita: 24/11/2026\nHora: 08:30 a. m.\nProfesional: Dra. Marta Gómez\nSede: Clínica Norte · Consultorio 304'}
                className="rounded-xl border border-slate-300 bg-white p-3 font-mono text-xs text-slate-900 outline-none focus:border-teal-700"
              />
              <button
                type="button"
                disabled={!texto.trim()}
                onClick={() => aplicarExtraccion(texto, 'Texto pegado')}
                className="h-9 self-start rounded-xl bg-slate-800 px-3.5 text-xs font-extrabold text-white hover:bg-slate-900 disabled:opacity-50"
              >
                Leer datos de la boleta
              </button>
            </div>
          )}

          {errorArchivo && (
            <p role="alert" className="text-xs font-bold text-rose-800">
              {errorArchivo}
            </p>
          )}
          {estadoLectura && (
            <p role="status" className="text-xs font-bold text-teal-800">
              {estadoLectura}
            </p>
          )}
          {avisosLectura.length > 0 && (
            <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-2.5">
              <ul className="flex flex-col gap-1">
                {avisosLectura.map((a, i) => (
                  <li key={i} className="flex items-start gap-1.5 text-[11px] font-bold text-amber-900">
                    <AlertTriangle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{a}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </fieldset>
      )}

      {controlInicial && metaControl?.soporteDocId && (
        <p role="status" className="rounded-xl border border-teal-200 bg-teal-50 px-3 py-2 text-xs font-bold text-teal-900">
          Se reutilizará el documento de soporte ya vinculado al seguimiento sin duplicarlo en Google Drive.
        </p>
      )}

      {archivo && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 flex flex-col gap-1">
          <label className="flex items-center gap-2 text-xs font-bold text-slate-800">
            <input
              type="checkbox"
              checked={origenDatos === 'REAL' ? archivarEnDrive : false}
              disabled={origenDatos !== 'REAL'}
              onChange={(e) => setArchivarEnDrive(e.target.checked)}
              className="h-4 w-4 accent-teal-700 disabled:opacity-50"
            />
            <span>Archivar boleta en Google Drive ({archivo.name})</span>
          </label>
          {origenDatos !== 'REAL' && (
            <p className="text-[11px] font-semibold text-slate-600 pl-6">
              En modo demostración no se suben archivos a Google Drive; la cita se guarda en este dispositivo.
            </p>
          )}
        </div>
      )}

      {/* Campos principales (en Foto rápida se muestran los 4 esenciales arriba + responsable opcional) */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label htmlFor={`${ids}-fecha`} className="text-[11px] font-extrabold uppercase text-slate-800">
            Fecha de la cita *
          </label>
          <input
            id={`${ids}-fecha`}
            type="date"
            required
            value={fecha}
            onChange={(e) => {
              setFecha(e.target.value);
              setRevisado(false);
            }}
            className={CAMPO}
          />
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor={`${ids}-hora`} className="text-[11px] font-extrabold uppercase text-slate-800">
            Hora de la cita *
          </label>
          <input
            id={`${ids}-hora`}
            type="time"
            required
            value={hora}
            onChange={(e) => {
              setHora(e.target.value);
              setRevisado(false);
            }}
            className={CAMPO}
          />
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor={`${ids}-esp`} className="text-[11px] font-extrabold uppercase text-slate-800">
            Especialidad *
          </label>
          <input
            id={`${ids}-esp`}
            type="text"
            required
            value={especialidad}
            onChange={(e) => {
              setEspecialidad(e.target.value);
              setRevisado(false);
            }}
            placeholder="Ej. Cardiología, Pediatría, Control"
            className={CAMPO}
          />
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor={`${ids}-prof`} className="text-[11px] font-extrabold uppercase text-slate-800">
            Médico / Profesional *
          </label>
          <input
            id={`${ids}-prof`}
            type="text"
            required
            value={profesional}
            onChange={(e) => {
              setProfesional(e.target.value);
              setRevisado(false);
            }}
            placeholder="Ej. Dra. Laura Restrepo"
            className={CAMPO}
          />
        </div>

        <div className="flex flex-col gap-1 sm:col-span-2">
          <label htmlFor={`${ids}-lugar`} className="text-[11px] font-extrabold uppercase text-slate-800">
            {esFotoRapida ? 'Lugar / Consultorio' : 'Institución / Sede'}
          </label>
          <input
            id={`${ids}-lugar`}
            type="text"
            value={institucion}
            onChange={(e) => {
              setInstitucion(e.target.value);
              setRevisado(false);
            }}
            placeholder={esFotoRapida ? 'Ej. Sede Norte · Consultorio 302' : 'Ej. Centro Médico Norte'}
            className={CAMPO}
          />
        </div>

        {!esFotoRapida && (
          <>
            <div className="flex flex-col gap-1">
              <label htmlFor={`${ids}-cons`} className="text-[11px] font-extrabold uppercase text-slate-800">
                Consultorio / Sala (opcional)
              </label>
              <input
                id={`${ids}-cons`}
                type="text"
                value={consultorio}
                onChange={(e) => {
                  setConsultorio(e.target.value);
                  setRevisado(false);
                }}
                placeholder="Ej. 304 Torre B"
                className={CAMPO}
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor={`${ids}-dir`} className="text-[11px] font-extrabold uppercase text-slate-800">
                Dirección (opcional)
              </label>
              <input
                id={`${ids}-dir`}
                type="text"
                value={direccion}
                onChange={(e) => {
                  setDireccion(e.target.value);
                  setRevisado(false);
                }}
                placeholder="Ej. Calle 100 # 15-20"
                className={CAMPO}
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor={`${ids}-cups`} className="text-[11px] font-extrabold uppercase text-slate-800">
                Código CUPS (opcional)
              </label>
              <input
                id={`${ids}-cups`}
                type="text"
                value={cups}
                onChange={(e) => {
                  setCups(e.target.value);
                  setRevisado(false);
                }}
                placeholder="Ej. 890328"
                className={CAMPO}
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor={`${ids}-motivo`} className="text-[11px] font-extrabold uppercase text-slate-800">
                Motivo de consulta {modo === 'manual' && !citaInicial ? '*' : '(opcional)'}
              </label>
              <input
                id={`${ids}-motivo`}
                type="text"
                required={modo === 'manual' && !citaInicial}
                value={motivo}
                onChange={(e) => {
                  setMotivo(e.target.value);
                  setRevisado(false);
                }}
                placeholder="Ej. Control semestral o valoración inicial"
                className={CAMPO}
              />
            </div>

            <div className="flex flex-col gap-1 sm:col-span-2">
              <label htmlFor={`${ids}-ind`} className="text-[11px] font-extrabold uppercase text-slate-800">
                Indicaciones / Preparación (opcional)
              </label>
              <textarea
                id={`${ids}-ind`}
                rows={2}
                value={indicaciones}
                onChange={(e) => {
                  setIndicaciones(e.target.value);
                  setRevisado(false);
                }}
                placeholder="Ej. Llegar 20 min antes, llevar orden y documento de identidad."
                className="w-full rounded-xl border border-slate-300 bg-white p-2.5 text-xs font-semibold text-slate-900 outline-none focus:border-teal-700"
              />
            </div>
          </>
        )}

        <div className="flex flex-col gap-1 sm:col-span-2">
          <label htmlFor={`${ids}-resp`} className="text-[11px] font-extrabold uppercase text-slate-800">
            Responsable / Cuidador (opcional)
          </label>
          <select
            id={`${ids}-resp`}
            value={responsable}
            onChange={(e) => setResponsable(e.target.value)}
            className={CAMPO}
          >
            <option value="">Solo titular (sin cuidador específico)</option>
            {responsablesDisponibles.map((r) => (
              <option key={r.email} value={r.email}>
                {r.nombre}
              </option>
            ))}
          </select>
        </div>
      </div>

      {bloqueoEspecie && (
        <p role="alert" className="text-xs font-bold text-rose-800">
          Esta boleta parece veterinaria y no puede registrarse en el expediente de una persona.
        </p>
      )}

      {requiereConfirmacion && (
        <label className="flex items-start gap-2 rounded-xl border border-slate-200 bg-white p-3 text-xs font-bold text-slate-800">
          <input
            type="checkbox"
            checked={revisado}
            onChange={(e) => setRevisado(e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-teal-700"
          />
          <span>Confirmé fecha, hora, lugar y profesional antes de guardar.</span>
        </label>
      )}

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
          <Save aria-hidden="true" className="h-4 w-4" />
          <span>
            {guardando
              ? 'Guardando…'
              : citaInicial
                ? 'Guardar cambios'
                : controlInicial
                  ? 'Confirmar y agendar cita'
                  : 'Guardar cita'}
          </span>
        </button>
      </div>
    </form>
  );
}
