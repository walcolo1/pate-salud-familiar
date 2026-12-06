'use client';

/**
 * Citas y Controles Unificados en 3 etapas claras (Fase 4):
 *   1. Por agendar (controles y órdenes pendientes de fecha)
 *   2. Programadas (citas confirmadas, vencidas o en seguimiento)
 *   3. Completadas (citas realizadas + controles históricos, con opción de cargar resumen)
 *
 * Regla #4: únicamente el `TITULAR` sincroniza con el Google Calendar del titular.
 * Quienes actúan como `CUIDADOR` o `MIEMBRO` guardan en el expediente sin tocar el
 * calendario del titular y reciben enlace destacado «Añadir a mi Google Calendar».
 */

import React, { useEffect, useId, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  Calendar,
  CalendarPlus,
  CheckCircle,
  ClipboardList,
  Clock,
  Edit3,
  ExternalLink,
  FileText,
  FileUp,
  MapPin,
  Plus,
  Save,
  Trash2,
  User,
  XCircle,
} from 'lucide-react';
import EstadoError from '@/components/ui/EstadoError';
import EstadoVacio from '@/components/ui/EstadoVacio';
import EstadoCarga from '@/components/ui/EstadoCarga';
import Dialog from '@/components/ui/Dialog';
import BandejaBoletaCita, { type ModoCapturaBoleta } from '@/components/citas/BandejaBoletaCita';
import BandejaResumenAtencion from '@/components/salud/BandejaResumenAtencion';
import { useApp } from '@/context/AppContext';
import { useConfirmacion } from '@/context/Confirmacion';
import { useAviso } from '@/context/Avisos';
import type { HealthEventStatus, MedicalAppointment, PeriodicCheckup } from '@/domain/models';
import { construirEnlaceGoogleCalendar } from '@/lib/enlaceCalendario';
import {
  clasificarCitasYControles,
  parsearNotaControl,
  serializarNotaControl,
  type EtapaCita,
} from '@/lib/citasUnificadas';
import { formatearFechaCortaEs } from '@/lib/edad';
import { fechaLocalHoy } from '@/lib/repositorioBackend';
import { documentoTieneContenidoAbrible } from '@/lib/documentosProxy';
import { normalizarEmail } from '@/lib/autenticacion';
import { normalizarFechaSolo } from '@/lib/mapeoFilas';

function formatearFechaHoraCita(appt: MedicalAppointment): string {
  const fechaSolo = normalizarFechaSolo(appt.date || appt.scheduledAt);
  const fechaLegible = formatearFechaCortaEs(fechaSolo) || fechaSolo || 'Sin fecha';
  const horaBruta = (appt.time ?? '').trim() ||
    (appt.scheduledAt?.includes('T') ? appt.scheduledAt.split('T')[1].slice(0, 5) : '');
  return horaBruta ? `${fechaLegible} · ${horaBruta.slice(0, 5)}` : fechaLegible;
}

function getStatusBadge(status: HealthEventStatus) {
  switch (status) {
    case 'SCHEDULED':
      return (
        <span className="text-[10px] font-extrabold bg-teal-50 text-teal-800 px-2.5 py-0.5 rounded-full border border-teal-200">
          Programada
        </span>
      );
    case 'COMPLETED':
      return (
        <span className="text-[10px] font-extrabold bg-emerald-50 text-emerald-800 px-2.5 py-0.5 rounded-full border border-emerald-200">
          Completada
        </span>
      );
    case 'OVERDUE':
      return (
        <span className="text-[10px] font-extrabold bg-rose-50 text-rose-800 px-2.5 py-0.5 rounded-full border border-rose-200">
          Vencida
        </span>
      );
    case 'IN_FOLLOW_UP':
      return (
        <span className="text-[10px] font-extrabold bg-amber-50 text-amber-900 px-2.5 py-0.5 rounded-full border border-amber-200">
          En seguimiento
        </span>
      );
    case 'CANCELLED':
      return (
        <span className="text-[10px] font-extrabold bg-slate-100 text-slate-700 px-2.5 py-0.5 rounded-full border border-slate-200">
          Cancelada
        </span>
      );
    default:
      return null;
  }
}

export default function AppointmentsPage() {
  const router = useRouter();
  const params = useParams();
  const id = params.id as string;
  const ctrlIds = useId();
  const {
    user,
    members,
    appointments,
    checkups,
    documents,
    invitations,
    updateAppointmentStatus,
    addCheckup,
    updateCheckup,
    deleteCheckup,
    abrirDocumento,
    isLoading,
    calendarStatus,
    syncAppointmentToCalendar,
    capacidades,
  } = useApp();
  const confirmar = useConfirmacion();
  const avisar = useAviso();

  const puedeEscribir = capacidades.puedeEscribirClinico;
  // Regla #4: estrictamente TITULAR sincroniza automáticamente el Google Calendar del titular.
  const esTitular = capacidades.rolReal === 'TITULAR';
  const hoy = fechaLocalHoy();

  const [etapa, setEtapa] = useState<EtapaCita>('programadas');
  const [mostrarCanceladas, setMostrarCanceladas] = useState(false);

  const [dialogoBoleta, setDialogoBoleta] = useState<{
    abierto: boolean;
    modo: ModoCapturaBoleta;
    cita: MedicalAppointment | null;
    control: PeriodicCheckup | null;
  }>({ abierto: false, modo: 'manual', cita: null, control: null });

  const [dialogoControl, setDialogoControl] = useState<{
    abierto: boolean;
    control: PeriodicCheckup | null;
  }>({ abierto: false, control: null });

  const [ctrlTipo, setCtrlTipo] = useState('');
  const [ctrlFecha, setCtrlFecha] = useState(hoy);
  const [ctrlDoctor, setCtrlDoctor] = useState('');
  const [ctrlResponsable, setCtrlResponsable] = useState('');
  const [ctrlNotas, setCtrlNotas] = useState('');

  const [citaParaResumen, setCitaParaResumen] = useState<MedicalAppointment | null>(null);
  const [citaNoTitularGuardada, setCitaNoTitularGuardada] = useState<MedicalAppointment | null>(null);
  const [citaRecienCompletada, setCitaRecienCompletada] = useState<MedicalAppointment | null>(null);

  useEffect(() => {
    if (!isLoading && !user) {
      router.replace('/login');
    }
  }, [user, isLoading, router]);

  // Leer `?etapa=por-agendar|programadas|completadas` sin `useSearchParams` ni renderizado en cascada.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const valor = new URLSearchParams(window.location.search).get('etapa');
    if (valor === 'por-agendar' || valor === 'programadas' || valor === 'completadas') {
      queueMicrotask(() => setEtapa(valor));
    }
  }, []);

  const responsablesDisponibles = useMemo(() => {
    const vistos = new Set<string>();
    const lista: Array<{ email: string; nombre: string }> = [];
    for (const inv of invitations) {
      if (inv.status !== 'ACCEPTED' || !inv.invitedEmail) continue;
      const norm = normalizarEmail(inv.invitedEmail);
      if (!norm || vistos.has(norm)) continue;
      vistos.add(norm);
      const etiquetaRol =
        inv.role === 'CAREGIVER' ? 'Cuidador' : inv.role === 'OWNER' ? 'Titular' : 'Familiar';
      lista.push({
        email: inv.invitedEmail,
        nombre: `${inv.invitedEmail} (${etiquetaRol})`,
      });
    }
    return lista;
  }, [invitations]);

  const docPorId = useMemo(() => {
    const map = new Map<string, (typeof documents)[number]>();
    for (const d of documents) {
      if (!d.deletedAt) map.set(d.id, d);
    }
    return map;
  }, [documents]);

  if (isLoading || !user) {
    return <EstadoCarga mensaje="Cargando tu expediente…" />;
  }

  const member = members.find((m) => m.id === id);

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

  const clasificadas = clasificarCitasYControles(appointments, checkups, id);

  const abrirNuevoControl = (control: PeriodicCheckup | null = null) => {
    if (control) {
      const meta = parsearNotaControl(control.results);
      setCtrlTipo(control.checkupType);
      setCtrlFecha(normalizarFechaSolo(control.scheduledDate) || hoy);
      setCtrlDoctor(control.doctorName ?? '');
      setCtrlResponsable(control.responsibleEmail ?? '');
      setCtrlNotas(meta.textoLibre);
    } else {
      setCtrlTipo('');
      setCtrlFecha(hoy);
      setCtrlDoctor('');
      setCtrlResponsable('');
      setCtrlNotas('');
    }
    setDialogoControl({ abierto: true, control });
  };

  const guardarControl = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ctrlTipo.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(ctrlFecha)) return;

    if (dialogoControl.control) {
      const metaPrevia = parsearNotaControl(dialogoControl.control.results);
      updateCheckup(dialogoControl.control.id, {
        checkupType: ctrlTipo.trim(),
        scheduledDate: ctrlFecha,
        doctorName: ctrlDoctor.trim() || null,
        responsibleEmail: ctrlResponsable.trim() || null,
        results: serializarNotaControl({
          textoLibre: ctrlNotas.trim() || null,
          ordenId: metaPrevia.ordenId,
          soporteDocId: metaPrevia.soporteDocId,
        }),
      });
      avisar('Control por agendar actualizado.');
    } else {
      addCheckup({
        memberId: id,
        checkupType: ctrlTipo.trim(),
        scheduledDate: ctrlFecha,
        doctorName: ctrlDoctor.trim() || null,
        responsibleEmail: ctrlResponsable.trim() || null,
        results: ctrlNotas.trim() || null,
        status: 'SCHEDULED',
        completedDate: null,
      });
      avisar('Control agregado a «Por agendar».');
      setEtapa('por-agendar');
    }

    setDialogoControl({ abierto: false, control: null });
  };

  const abrirBoleta = (
    modo: ModoCapturaBoleta,
    opciones: { cita?: MedicalAppointment | null; control?: PeriodicCheckup | null } = {},
  ) => {
    setDialogoBoleta({
      abierto: true,
      modo,
      cita: opciones.cita ?? null,
      control: opciones.control ?? null,
    });
  };

  const renderCalendarSyncBadge = (appt: MedicalAppointment) => {
    const status = appt.calendarSyncStatus || 'LOCAL_ONLY';
    if (!esTitular && status !== 'SYNCED') return null;
    switch (status) {
      case 'SYNCED':
        return (
          <span className="text-[11px] font-extrabold bg-teal-50 text-teal-800 px-2 py-0.5 rounded-full border border-teal-200">
            ✓ Calendar titular
          </span>
        );
      case 'PENDING_CALENDAR_SYNC':
      case 'PENDING_SYNC':
        return (
          <span className="text-[11px] font-extrabold bg-amber-50 text-amber-900 px-2 py-0.5 rounded-full border border-amber-200">
            Pendiente Calendar
          </span>
        );
      case 'SYNC_ERROR':
        return (
          <span className="text-[11px] font-extrabold bg-rose-50 text-rose-800 px-2 py-0.5 rounded-full border border-rose-200">
            Error Calendar
          </span>
        );
      default:
        return (
          <span className="text-[11px] font-extrabold bg-slate-100 text-slate-700 px-2 py-0.5 rounded-full border border-slate-200">
            Solo en expediente
          </span>
        );
    }
  };

  const renderDocumentosAdjuntos = (docIds: readonly string[]) => {
    const docs = docIds
      .map((did) => docPorId.get(did))
      .filter((d): d is NonNullable<typeof d> => Boolean(d));
    if (docs.length === 0) return null;
    return (
      <div className="flex flex-wrap gap-2">
        {docs.map((doc) =>
          documentoTieneContenidoAbrible(doc) ? (
            <button
              key={doc.id}
              type="button"
              onClick={() => void abrirDocumento(doc)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-50"
            >
              <FileText aria-hidden="true" className="h-3.5 w-3.5 text-teal-700" />
              <span>Ver soporte ({doc.fileName})</span>
              <ExternalLink aria-hidden="true" className="h-3 w-3" />
            </button>
          ) : (
            <span
              key={doc.id}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700"
            >
              <FileText aria-hidden="true" className="h-3.5 w-3.5 text-slate-600" />
              <span>{doc.fileName}</span>
            </span>
          ),
        )}
      </div>
    );
  };

  const tituloBoletaDialogo = dialogoBoleta.cita
    ? 'Editar cita médica'
    : dialogoBoleta.control
      ? 'Agendar cita desde seguimiento'
      : 'Programar cita médica';

  return (
    <div className="flex flex-col gap-5 pb-12">
      {/* Cabecera de acciones (solo roles con permiso de escritura clínica) */}
      {puedeEscribir && (
        <section className="flex flex-wrap justify-end items-center gap-2">
          <button
            type="button"
            onClick={() => abrirNuevoControl(null)}
            className="flex items-center gap-1.5 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 font-extrabold text-xs px-3.5 h-10 rounded-xl transition-colors"
          >
            <ClipboardList aria-hidden="true" className="h-4 w-4 text-teal-700" />
            <span>Agregar control por agendar</span>
          </button>
          <button
            type="button"
            onClick={() => abrirBoleta('pdf')}
            className="flex items-center gap-1.5 bg-teal-50 hover:bg-teal-100 text-teal-900 border border-teal-300 font-extrabold text-xs px-3.5 h-10 rounded-xl transition-colors"
          >
            <FileUp aria-hidden="true" className="h-4 w-4" />
            <span>Cargar boleta (PDF/foto)</span>
          </button>
          <button
            type="button"
            onClick={() => abrirBoleta('manual')}
            className="flex items-center gap-1.5 bg-teal-700 hover:bg-teal-800 active:bg-teal-900 text-white font-extrabold text-xs px-4 h-10 rounded-xl shadow-md transition-colors"
          >
            <Plus aria-hidden="true" className="h-4 w-4" />
            <span>Programar cita</span>
          </button>
        </section>
      )}

      {/* Resumen de sección */}
      <section className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-extrabold text-slate-900 text-base leading-tight">
              Citas y controles de {member.fullName.split(' ')[0]}
            </h3>
            <p className="text-xs font-semibold text-slate-600 mt-1">
              Seguimientos por agendar, citas programadas y atenciones completadas en un mismo lugar.
            </p>
          </div>
          <span className="text-xs font-extrabold text-slate-700 bg-slate-100 px-3 py-1 rounded-full">
            {clasificadas.total} registro{clasificadas.total === 1 ? '' : 's'}
          </span>
        </div>
      </section>

      {/* Regla #4: Aviso destacado cuando quien agenda NO es TITULAR */}
      {!esTitular && citaNoTitularGuardada && (() => {
        const enlacePersonal = construirEnlaceGoogleCalendar(citaNoTitularGuardada, member.fullName);
        return (
          <div
            role="status"
            className="rounded-2xl border border-teal-300 bg-teal-50 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
          >
            <div className="text-xs text-teal-950 font-semibold leading-relaxed">
              <p className="font-extrabold">Cita guardada en el expediente familiar</p>
              <p>
                No se modificó el calendario del titular. Agrega el recordatorio directamente en tu Google Calendar personal.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {enlacePersonal && (
                <a
                  href={enlacePersonal}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 text-xs font-extrabold text-white hover:bg-teal-800"
                >
                  <CalendarPlus aria-hidden="true" className="h-4 w-4" />
                  <span>Añadir a mi Google Calendar</span>
                  <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
                </a>
              )}
              <button
                type="button"
                onClick={() => setCitaNoTitularGuardada(null)}
                className="h-10 rounded-xl border border-teal-300 bg-white px-3 text-xs font-bold text-teal-900 hover:bg-teal-100"
              >
                Cerrar aviso
              </button>
            </div>
          </div>
        );
      })()}

      {/* Flujo inmediato tras marcar cita Completada -> adjuntar resumen de atención */}
      {puedeEscribir && citaRecienCompletada && (
        <div
          role="status"
          className="rounded-2xl border border-emerald-300 bg-emerald-50 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
        >
          <div className="text-xs text-emerald-950 font-semibold leading-relaxed">
            <p className="font-extrabold">Cita marcada como completada</p>
            <p>
              ¿Quieres adjuntar el resumen, fórmula o próximos controles de {citaRecienCompletada.specialty}?
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setCitaParaResumen(citaRecienCompletada);
                setCitaRecienCompletada(null);
              }}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-emerald-800 px-3.5 text-xs font-extrabold text-white hover:bg-emerald-900"
            >
              <FileUp aria-hidden="true" className="h-4 w-4" />
              <span>Adjuntar resumen de atención</span>
            </button>
            <button
              type="button"
              onClick={() => setCitaRecienCompletada(null)}
              className="h-10 rounded-xl border border-emerald-300 bg-white px-3 text-xs font-bold text-emerald-900 hover:bg-emerald-100"
            >
              Más tarde
            </button>
          </div>
        </div>
      )}

      {/* Selector de 3 etapas */}
      <section className="flex items-center gap-2 overflow-x-auto pb-1" aria-label="Etapas de citas y controles">
        {[
          {
            valor: 'por-agendar' as const,
            etiqueta: 'Por agendar',
            conteo: clasificadas.porAgendar.length,
          },
          {
            valor: 'programadas' as const,
            etiqueta: 'Programadas',
            conteo: clasificadas.programadas.length,
          },
          {
            valor: 'completadas' as const,
            etiqueta: 'Completadas',
            conteo: clasificadas.completadas.length,
          },
        ].map((item) => {
          const activa = etapa === item.valor;
          return (
            <button
              key={item.valor}
              type="button"
              aria-pressed={activa}
              onClick={() => setEtapa(item.valor)}
              className={`px-4 h-10 text-xs font-extrabold rounded-full transition-colors shrink-0 flex items-center gap-2 ${
                activa
                  ? 'bg-slate-800 text-white'
                  : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50'
              }`}
            >
              <span>{item.etiqueta}</span>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-black ${
                  activa ? 'bg-slate-700 text-white' : 'bg-slate-100 text-slate-800'
                }`}
              >
                {item.conteo}
              </span>
            </button>
          );
        })}
      </section>

      {/* Etapa 1 · Por agendar */}
      {etapa === 'por-agendar' && (
        <section className="flex flex-col gap-3.5">
          {clasificadas.porAgendar.length === 0 ? (
            <EstadoVacio
              icono={ClipboardList}
              titulo="No hay controles ni órdenes por agendar"
              descripcion="Aquí aparecerán los seguimientos pendientes después de una atención o las órdenes médicas que pases desde Órdenes."
              accion={
                puedeEscribir
                  ? {
                      tipo: 'boton',
                      etiqueta: 'Agregar control por agendar',
                      onClick: () => abrirNuevoControl(null),
                    }
                  : undefined
              }
            />
          ) : (
            clasificadas.porAgendar.map((chk) => {
              const meta = parsearNotaControl(chk.results);
              const fechaObj = formatearFechaCortaEs(chk.scheduledDate) || chk.scheduledDate;
              const docSoporte = meta.soporteDocId ? docPorId.get(meta.soporteDocId) : undefined;
              return (
                <article
                  key={chk.id}
                  className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm flex flex-col gap-3"
                >
                  <div className="flex flex-wrap justify-between items-start gap-2">
                    <div className="min-w-0">
                      <h4 className="text-sm font-extrabold text-slate-900 leading-tight">
                        {chk.checkupType}
                      </h4>
                      <div className="flex flex-wrap items-center gap-2 mt-1 text-xs font-semibold text-slate-600">
                        <span className="inline-flex items-center gap-1">
                          <Clock aria-hidden="true" className="h-3.5 w-3.5 text-teal-700" />
                          Fecha objetivo: {fechaObj}
                        </span>
                        {chk.doctorName && (
                          <span className="inline-flex items-center gap-1">
                            <User aria-hidden="true" className="h-3.5 w-3.5 text-slate-600" />
                            {chk.doctorName}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {meta.ordenId && (
                        <span className="text-[10px] font-extrabold bg-amber-50 text-amber-900 px-2.5 py-0.5 rounded-full border border-amber-200">
                          Desde orden médica
                        </span>
                      )}
                      <span className="text-[10px] font-extrabold bg-teal-50 text-teal-800 px-2.5 py-0.5 rounded-full border border-teal-200">
                        Por agendar
                      </span>
                    </div>
                  </div>

                  {chk.responsibleEmail && (
                    <p className="text-xs font-bold text-slate-700">
                      Responsable asignado: {chk.responsibleEmail}
                    </p>
                  )}

                  {meta.textoLibre && (
                    <div className="p-3 bg-slate-50 rounded-xl text-xs font-semibold text-slate-800 leading-relaxed">
                      {meta.textoLibre}
                    </div>
                  )}

                  {docSoporte && (
                    <div className="flex flex-wrap gap-2">
                      {documentoTieneContenidoAbrible(docSoporte) ? (
                        <button
                          type="button"
                          onClick={() => void abrirDocumento(docSoporte)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-50"
                        >
                          <FileText aria-hidden="true" className="h-3.5 w-3.5 text-teal-700" />
                          <span>Ver soporte ({docSoporte.fileName})</span>
                          <ExternalLink aria-hidden="true" className="h-3 w-3" />
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700">
                          <FileText aria-hidden="true" className="h-3.5 w-3.5" />
                          <span>Soporte vinculado: {docSoporte.fileName}</span>
                        </span>
                      )}
                    </div>
                  )}

                  {puedeEscribir && (
                    <div className="flex flex-wrap items-center justify-end gap-2 pt-1 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => abrirNuevoControl(chk)}
                        className="inline-flex h-9 items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-800 hover:bg-slate-50"
                      >
                        <Edit3 aria-hidden="true" className="h-3.5 w-3.5" />
                        <span>Editar</span>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const ok = await confirmar({
                            titulo: 'Dar de baja control',
                            descripcion: `«${chk.checkupType}» dejará de mostrarse en Por agendar.`,
                            etiquetaConfirmar: 'Dar de baja',
                            tono: 'peligro',
                          });
                          if (!ok) return;
                          deleteCheckup(chk.id, id);
                          avisar('Control dado de baja.');
                        }}
                        className="inline-flex h-9 items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-bold text-rose-800 hover:bg-rose-100"
                      >
                        <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
                        <span>Dar de baja</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => abrirBoleta('manual', { control: chk })}
                        className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 text-xs font-extrabold text-white hover:bg-teal-800"
                      >
                        <Calendar aria-hidden="true" className="h-3.5 w-3.5" />
                        <span>Ya tengo fecha → Agendar</span>
                      </button>
                    </div>
                  )}
                </article>
              );
            })
          )}
        </section>
      )}

      {/* Etapa 2 · Programadas */}
      {etapa === 'programadas' && (
        <section className="flex flex-col gap-3.5">
          {clasificadas.programadas.length === 0 ? (
            <EstadoVacio
              icono={Calendar}
              titulo="No hay citas programadas"
              descripcion="Programa una consulta manualmente o carga la boleta de confirmación en PDF o foto."
              accion={
                puedeEscribir
                  ? {
                      tipo: 'boton',
                      etiqueta: 'Programar cita',
                      onClick: () => abrirBoleta('manual'),
                    }
                  : undefined
              }
            />
          ) : (
            clasificadas.programadas.map((appt) => {
              const enlaceMiCalendario = construirEnlaceGoogleCalendar(appt, member.fullName);
              return (
                <article
                  key={appt.id}
                  className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm flex flex-col gap-3"
                >
                  <div className="flex justify-between items-start gap-2">
                    <div className="min-w-0">
                      <h4 className="text-sm font-extrabold text-slate-900 leading-tight">
                        {appt.doctorName}
                      </h4>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1">
                        <span className="text-xs text-slate-700 font-bold">{appt.specialty}</span>
                        {renderCalendarSyncBadge(appt)}
                      </div>
                    </div>
                    {getStatusBadge(appt.status)}
                  </div>

                  <hr className="border-slate-100" />

                  <div className="flex flex-col gap-2 text-xs font-semibold text-slate-700">
                    <div className="flex items-center gap-2">
                      <Clock aria-hidden="true" className="h-4 w-4 text-teal-700 shrink-0" />
                      <span>Programada: {formatearFechaHoraCita(appt)}</span>
                    </div>
                    {appt.location && (
                      <div className="flex items-center gap-2">
                        <MapPin aria-hidden="true" className="h-4 w-4 text-rose-600 shrink-0" />
                        <span>{appt.location}</span>
                      </div>
                    )}
                    {appt.responsibleEmail && (
                      <div className="flex items-center gap-2">
                        <User aria-hidden="true" className="h-4 w-4 text-slate-600 shrink-0" />
                        <span>Responsable: {appt.responsibleEmail}</span>
                      </div>
                    )}
                  </div>

                  <div className="p-3 bg-slate-50 rounded-xl">
                    <span className="text-[11px] text-slate-700 font-extrabold block leading-none mb-1 uppercase">
                      Motivo de consulta
                    </span>
                    <p className="text-xs text-slate-900 font-semibold">{appt.reason}</p>
                    {appt.notes && (
                      <>
                        <hr className="border-slate-200 my-2" />
                        <span className="text-[11px] text-slate-700 font-extrabold block leading-none mb-1 uppercase">
                          Indicaciones / Preparación
                        </span>
                        <p className="text-xs text-slate-700 font-semibold">{appt.notes}</p>
                      </>
                    )}
                  </div>

                  {renderDocumentosAdjuntos(appt.documentIds)}

                  {puedeEscribir && (
                    <div className="flex flex-wrap gap-2 justify-end pt-1">
                      <button
                        type="button"
                        onClick={() => abrirBoleta('manual', { cita: appt })}
                        className="flex items-center gap-1.5 px-3 h-9 bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-bold rounded-lg transition-colors"
                      >
                        <Edit3 aria-hidden="true" className="h-3.5 w-3.5" />
                        <span>Editar</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          updateAppointmentStatus(appt.id, 'COMPLETED');
                          setCitaRecienCompletada({ ...appt, status: 'COMPLETED' });
                          setEtapa('completadas');
                          avisar('Cita marcada como completada.');
                        }}
                        className="flex items-center gap-1.5 px-3.5 h-9 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-900 text-xs font-extrabold rounded-lg transition-colors"
                      >
                        <CheckCircle aria-hidden="true" className="h-4 w-4" />
                        <span>Marcar Completada</span>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const ok = await confirmar({
                            titulo: 'Cancelar cita médica',
                            descripcion: `La cita de ${appt.specialty} (${formatearFechaHoraCita(appt)}) pasará a Canceladas.`,
                            etiquetaConfirmar: 'Cancelar cita',
                            tono: 'peligro',
                          });
                          if (!ok) return;
                          updateAppointmentStatus(appt.id, 'CANCELLED');
                          avisar('Cita cancelada.');
                        }}
                        className="flex items-center gap-1.5 px-3.5 h-9 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-extrabold rounded-lg transition-colors"
                      >
                        <XCircle aria-hidden="true" className="h-4 w-4" />
                        <span>Cancelar</span>
                      </button>
                    </div>
                  )}

                  {/* Regla #4: Calendario personal para todos + calendario del titular SOLO para TITULAR */}
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs font-semibold bg-slate-50 p-3 rounded-xl border border-slate-200">
                    <div className="flex items-center gap-1.5 text-slate-700">
                      <Calendar aria-hidden="true" className="h-4 w-4 text-teal-700 shrink-0" />
                      {appt.calendarSyncStatus === 'SYNCED' ? (
                        <span className="text-teal-900 font-bold">
                          Reflejada en calendario del titular (alertas 24 h y 2 h antes)
                        </span>
                      ) : esTitular ? (
                        <span>Guarda el evento en tu Google Calendar.</span>
                      ) : (
                        <span>Guarda un recordatorio solo en tu calendario personal.</span>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-1.5 justify-end">
                      {enlaceMiCalendario && (
                        <a
                          href={enlaceMiCalendario}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`text-xs font-extrabold px-3 py-1.5 rounded-lg flex items-center gap-1 transition-colors ${
                            esTitular
                              ? 'text-teal-900 hover:text-teal-950 bg-teal-50 hover:bg-teal-100 border border-teal-300'
                              : 'text-white bg-teal-700 hover:bg-teal-800'
                          }`}
                        >
                          <span>Añadir a mi Google Calendar</span>
                          <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
                        </a>
                      )}
                      {esTitular && appt.calendarSyncStatus !== 'SYNCED' && (
                        <button
                          type="button"
                          disabled={calendarStatus === 'sincronizando'}
                          onClick={() => void syncAppointmentToCalendar(appt.id, undefined, true)}
                          className="text-xs font-extrabold text-slate-800 hover:text-slate-950 bg-white hover:bg-slate-100 px-2.5 py-1.5 rounded-lg border border-slate-300 transition-colors disabled:opacity-50"
                        >
                          {calendarStatus === 'sincronizando'
                            ? 'Sincronizando…'
                            : 'Reflejar en calendario titular'}
                        </button>
                      )}
                      {esTitular && appt.googleCalendarHtmlLink && (
                        <a
                          href={appt.googleCalendarHtmlLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs font-bold text-slate-700 hover:text-slate-900 bg-white px-2.5 py-1.5 rounded-lg border border-slate-300 flex items-center gap-1 transition-colors"
                        >
                          <span>Evento titular</span>
                          <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </section>
      )}

      {/* Etapa 3 · Completadas (citas + controles históricos conservados intactos) */}
      {etapa === 'completadas' && (
        <section className="flex flex-col gap-3.5">
          {clasificadas.completadas.length === 0 ? (
            <EstadoVacio
              icono={CheckCircle}
              titulo="Aún no hay citas ni controles completados"
              descripcion="Cuando marques una cita como completada aparecerá aquí con su historial y soporte clínico."
            />
          ) : (
            clasificadas.completadas.map((registro) => {
              if (registro.tipo === 'cita') {
                const appt = registro.item;
                return (
                  <article
                    key={`cita-${appt.id}`}
                    className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm flex flex-col gap-3"
                  >
                    <div className="flex justify-between items-start gap-2">
                      <div>
                        <h4 className="text-sm font-extrabold text-slate-900 leading-tight">
                          {appt.doctorName}
                        </h4>
                        <p className="text-xs text-slate-700 font-bold mt-0.5">{appt.specialty}</p>
                      </div>
                      {getStatusBadge(appt.status)}
                    </div>

                    <div className="flex flex-col gap-1.5 text-xs font-semibold text-slate-700">
                      <div className="flex items-center gap-2">
                        <CheckCircle aria-hidden="true" className="h-4 w-4 text-emerald-700 shrink-0" />
                        <span>
                          {appt.completedAt
                            ? `Realizada: ${formatearFechaCortaEs(normalizarFechaSolo(appt.completedAt)) || normalizarFechaSolo(appt.completedAt)}`
                            : formatearFechaHoraCita(appt)}
                        </span>
                      </div>
                      {appt.location && (
                        <div className="flex items-center gap-2">
                          <MapPin aria-hidden="true" className="h-4 w-4 text-rose-600 shrink-0" />
                          <span>{appt.location}</span>
                        </div>
                      )}
                      {appt.responsibleEmail && (
                        <div className="flex items-center gap-2">
                          <User aria-hidden="true" className="h-4 w-4 text-slate-600 shrink-0" />
                          <span>Responsable: {appt.responsibleEmail}</span>
                        </div>
                      )}
                    </div>

                    <div className="p-3 bg-slate-50 rounded-xl text-xs text-slate-800 font-semibold">
                      <span className="font-extrabold uppercase text-slate-700 block mb-0.5">
                        Motivo
                      </span>
                      <p>{appt.reason}</p>
                      {appt.notes && (
                        <p className="text-slate-700 mt-1.5 pt-1.5 border-t border-slate-200">
                          {appt.notes}
                        </p>
                      )}
                    </div>

                    {renderDocumentosAdjuntos(appt.documentIds)}

                    {puedeEscribir && (
                      <div className="flex justify-end pt-1">
                        <button
                          type="button"
                          onClick={() => setCitaParaResumen(appt)}
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-teal-300 bg-teal-50 px-3.5 text-xs font-extrabold text-teal-900 hover:bg-teal-100"
                        >
                          <FileUp aria-hidden="true" className="h-3.5 w-3.5" />
                          <span>Adjuntar resumen de atención</span>
                        </button>
                      </div>
                    )}
                  </article>
                );
              }

              const chk = registro.item;
              const meta = parsearNotaControl(chk.results);
              const fechaTexto =
                formatearFechaCortaEs(chk.completedDate || chk.scheduledDate) ||
                chk.completedDate ||
                chk.scheduledDate;
              const docSoporte = meta.soporteDocId ? docPorId.get(meta.soporteDocId) : undefined;
              return (
                <article
                  key={`ctrl-${chk.id}`}
                  className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm flex flex-col gap-2.5"
                >
                  <div className="flex justify-between items-start gap-2">
                    <div>
                      <h4 className="text-sm font-extrabold text-slate-900 leading-tight">
                        {chk.checkupType}
                      </h4>
                      <p className="text-xs text-slate-600 font-semibold mt-0.5">{fechaTexto}</p>
                    </div>
                    <span className="text-[10px] font-extrabold bg-emerald-50 text-emerald-800 px-2.5 py-0.5 rounded-full border border-emerald-200">
                      Control histórico
                    </span>
                  </div>

                  {chk.doctorName && (
                    <p className="text-xs font-semibold text-slate-700">Profesional: {chk.doctorName}</p>
                  )}
                  {chk.responsibleEmail && (
                    <p className="text-xs font-semibold text-slate-700">
                      Responsable: {chk.responsibleEmail}
                    </p>
                  )}
                  {meta.textoLibre && (
                    <div className="p-3 bg-slate-50 rounded-xl text-xs font-semibold text-slate-800">
                      {meta.textoLibre}
                    </div>
                  )}
                  {docSoporte && documentoTieneContenidoAbrible(docSoporte) && (
                    <div>
                      <button
                        type="button"
                        onClick={() => void abrirDocumento(docSoporte)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-50"
                      >
                        <FileText aria-hidden="true" className="h-3.5 w-3.5 text-teal-700" />
                        <span>Ver soporte ({docSoporte.fileName})</span>
                        <ExternalLink aria-hidden="true" className="h-3 w-3" />
                      </button>
                    </div>
                  )}
                </article>
              );
            })
          )}
        </section>
      )}

      {/* Canceladas colapsadas */}
      {clasificadas.canceladas.length > 0 && (
        <section className="flex flex-col gap-2">
          <button
            type="button"
            aria-expanded={mostrarCanceladas}
            onClick={() => setMostrarCanceladas((v) => !v)}
            className="self-start text-xs font-extrabold text-slate-700 hover:text-slate-900 underline px-1"
          >
            {mostrarCanceladas
              ? `Ocultar citas canceladas (${clasificadas.canceladas.length})`
              : `Ver citas canceladas (${clasificadas.canceladas.length})`}
          </button>

          {mostrarCanceladas &&
            clasificadas.canceladas.map((appt) => (
              <article
                key={appt.id}
                className="bg-slate-50 p-4 rounded-2xl border border-slate-200 flex flex-wrap items-center justify-between gap-2"
              >
                <div>
                  <p className="text-xs font-extrabold text-slate-800">
                    {appt.specialty} · {appt.doctorName}
                  </p>
                  <p className="text-xs font-semibold text-slate-600">{formatearFechaHoraCita(appt)}</p>
                </div>
                {getStatusBadge(appt.status)}
              </article>
            ))}
        </section>
      )}

      {/* Diálogo: Programar / Editar cita o cargar boleta PDF/foto */}
      <Dialog
        abierto={dialogoBoleta.abierto}
        titulo={tituloBoletaDialogo}
        onCerrar={() =>
          setDialogoBoleta({ abierto: false, modo: 'manual', cita: null, control: null })
        }
      >
        <BandejaBoletaCita
          key={`${dialogoBoleta.cita?.id ?? 'nueva'}-${dialogoBoleta.control?.id ?? 'sin-ctrl'}-${dialogoBoleta.modo}`}
          memberId={id}
          hoy={hoy}
          modoInicial={dialogoBoleta.modo}
          citaInicial={dialogoBoleta.cita}
          controlInicial={dialogoBoleta.control}
          responsablesDisponibles={responsablesDisponibles}
          onCancelar={() =>
            setDialogoBoleta({ abierto: false, modo: 'manual', cita: null, control: null })
          }
          onGuardada={({ cita, esEdicion }) => {
            setDialogoBoleta({ abierto: false, modo: 'manual', cita: null, control: null });
            setEtapa('programadas');
            if (!esTitular) {
              setCitaNoTitularGuardada(cita);
            } else if (!esEdicion) {
              setCitaNoTitularGuardada(null);
            }
          }}
        />
      </Dialog>

      {/* Diálogo: Crear o editar control pendiente (Por agendar) */}
      <Dialog
        abierto={dialogoControl.abierto}
        titulo={dialogoControl.control ? 'Editar control por agendar' : 'Agregar control por agendar'}
        onCerrar={() => setDialogoControl({ abierto: false, control: null })}
      >
        <form onSubmit={guardarControl} className="flex flex-col gap-3.5">
          <div className="flex flex-col gap-1">
            <label htmlFor={`${ctrlIds}-tipo`} className="text-[11px] font-extrabold uppercase text-slate-800">
              Tipo de control o seguimiento *
            </label>
            <input
              id={`${ctrlIds}-tipo`}
              type="text"
              required
              value={ctrlTipo}
              onChange={(e) => setCtrlTipo(e.target.value)}
              placeholder="Ej. Control Cardiología en 3 meses"
              className="h-10 px-3 bg-white border border-slate-300 focus:border-teal-700 rounded-xl text-xs font-semibold text-slate-900 outline-none"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor={`${ctrlIds}-fecha`} className="text-[11px] font-extrabold uppercase text-slate-800">
              Fecha objetivo *
            </label>
            <input
              id={`${ctrlIds}-fecha`}
              type="date"
              required
              value={ctrlFecha}
              onChange={(e) => setCtrlFecha(e.target.value)}
              className="h-10 px-3 bg-white border border-slate-300 focus:border-teal-700 rounded-xl text-xs font-semibold text-slate-900 outline-none"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor={`${ctrlIds}-prof`} className="text-[11px] font-extrabold uppercase text-slate-800">
              Profesional (opcional)
            </label>
            <input
              id={`${ctrlIds}-prof`}
              type="text"
              value={ctrlDoctor}
              onChange={(e) => setCtrlDoctor(e.target.value)}
              placeholder="Ej. Dra. Sofía Ramírez"
              className="h-10 px-3 bg-white border border-slate-300 focus:border-teal-700 rounded-xl text-xs font-semibold text-slate-900 outline-none"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor={`${ctrlIds}-resp`} className="text-[11px] font-extrabold uppercase text-slate-800">
              Responsable / Cuidador (opcional)
            </label>
            <select
              id={`${ctrlIds}-resp`}
              value={ctrlResponsable}
              onChange={(e) => setCtrlResponsable(e.target.value)}
              className="h-10 px-3 bg-white border border-slate-300 focus:border-teal-700 rounded-xl text-xs font-semibold text-slate-900 outline-none"
            >
              <option value="">Solo titular (sin cuidador específico)</option>
              {responsablesDisponibles.map((r) => (
                <option key={r.email} value={r.email}>
                  {r.nombre}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor={`${ctrlIds}-notas`} className="text-[11px] font-extrabold uppercase text-slate-800">
              Notas / Indicaciones (opcional)
            </label>
            <textarea
              id={`${ctrlIds}-notas`}
              rows={2}
              value={ctrlNotas}
              onChange={(e) => setCtrlNotas(e.target.value)}
              placeholder="Ej. Llevar exámenes recientes"
              className="p-3 bg-white border border-slate-300 focus:border-teal-700 rounded-xl text-xs font-semibold text-slate-900 outline-none"
            />
          </div>

          <div className="flex gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => setDialogoControl({ abierto: false, control: null })}
              className="h-11 flex-1 rounded-xl border border-slate-300 text-xs font-extrabold text-slate-800 hover:bg-slate-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-teal-700 text-xs font-extrabold text-white hover:bg-teal-800"
            >
              <Save aria-hidden="true" className="h-4 w-4" />
              <span>Guardar control</span>
            </button>
          </div>
        </form>
      </Dialog>

      {/* Diálogo: Adjuntar resumen de atención desde cita completada */}
      <Dialog
        abierto={Boolean(citaParaResumen)}
        titulo="Adjuntar resumen de atención"
        onCerrar={() => setCitaParaResumen(null)}
      >
        {citaParaResumen && (
          <BandejaResumenAtencion
            key={citaParaResumen.id}
            memberId={id}
            hoy={hoy}
            citaAsociada={citaParaResumen}
            responsablesDisponibles={responsablesDisponibles}
            onCancelar={() => setCitaParaResumen(null)}
            onCompletado={() => setCitaParaResumen(null)}
          />
        )}
      </Dialog>
    </div>
  );
}
