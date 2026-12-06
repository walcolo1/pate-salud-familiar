'use client';

/**
 * Ficha médica como «Resumen clínico vivo» (Fase 3)
 * ═════════════════════════════════════════════════════════════════════════════
 *   · Corrige `Invalid Date` usando `formatearUltimaActualizacion()`.
 *   · Bloque 1 · Datos clínicos clave editables en sitio (alergias, condiciones
 *     crónicas, EPS, médico de cabecera, contacto y medicamentos vigentes).
 *   · Bloque 2 · Historial clínico relevante (últimas atenciones con enlace al
 *     soporte + resumen de exámenes alterados recientes).
 *   · Botón «+ Cargar resumen de atención» (PDF o foto Modo Rápido).
 *   · Rol `LECTOR`: oculta botones de carga y edición.
 */

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useParams } from 'next/navigation';
import EstadoError from '@/components/ui/EstadoError';
import EstadoCarga from '@/components/ui/EstadoCarga';
import Dialog from '@/components/ui/Dialog';
import EditorDatosClinicos from '@/components/salud/EditorDatosClinicos';
import BandejaResumenAtencion from '@/components/salud/BandejaResumenAtencion';
import { useApp } from '@/context/AppContext';
import { useAviso } from '@/context/Avisos';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Beaker,
  Edit3,
  FileText,
  Phone,
  Pill,
  Plus,
  Stethoscope,
  User,
} from 'lucide-react';
import {
  esEventoAtencionClinica,
  formatearUltimaActualizacion,
  parsearResumenAtencion,
} from '@/lib/citasUnificadas';
import { resumirHallazgosAlterados } from '@/lib/resultadosLaboratorio';
import { formatearFechaCortaEs } from '@/lib/edad';
import { fechaLocalHoy } from '@/lib/repositorioBackend';

export default function HealthProfilePage() {
  const router = useRouter();
  const params = useParams();
  const id = params.id as string;
  const {
    user,
    members,
    healthProfiles,
    medicationPrescriptions,
    exams,
    examResults,
    history,
    documents,
    invitations,
    saveHealthProfile,
    abrirDocumento,
    isLoading,
    capacidades,
  } = useApp();
  const avisar = useAviso();
  const puedeEscribir = capacidades.puedeEscribirClinico;

  const [editandoDatos, setEditandoDatos] = useState(false);
  const [cargandoAtencion, setCargandoAtencion] = useState(false);

  useEffect(() => {
    if (!isLoading && !user) {
      router.replace('/login');
    }
  }, [user, isLoading, router]);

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

  const profile = healthProfiles[id] ?? null;
  const ultimaActualizacion = formatearUltimaActualizacion(profile?.lastUpdated);

  const medicamentosActivos = medicationPrescriptions.filter(
    (p) => p.memberId === id && p.status === 'ACTIVE' && !p.deletedAt,
  );
  const medsManuales = profile?.currentMedications ?? [];

  const atencionesRecientes = history
    .filter((ev) => ev.memberId === id && esEventoAtencionClinica(ev))
    .slice()
    .sort((a, b) => (b.eventDate || '').localeCompare(a.eventDate || '') || b.createdAt.localeCompare(a.createdAt))
    .slice(0, 6);

  const resumenHallazgos = resumirHallazgosAlterados(exams, examResults, member.id, {
    especie: 'HUMANO',
    maximo: 4,
  });

  const responsablesDisponibles = invitations
    .filter((inv) => inv.status === 'ACCEPTED' && inv.invitedEmail)
    .map((inv) => ({
      email: inv.invitedEmail,
      nombre: `${inv.invitedEmail} (${inv.role === 'CAREGIVER' ? 'Cuidador' : inv.role === 'OWNER' ? 'Titular' : 'Familiar'})`,
    }));

  return (
    <div className="flex flex-col gap-6 pb-12">
      {/* Encabezado clínico vivo */}
      <section className="bg-gradient-to-r from-slate-800 to-slate-700 p-5 rounded-3xl text-white shadow-md flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h3 className="font-extrabold text-lg leading-tight">{member.fullName}</h3>
          <p className="text-xs text-slate-200 font-semibold mt-1">
            Resumen clínico vivo · Última actualización: {ultimaActualizacion}
          </p>
        </div>

        {puedeEscribir && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setCargandoAtencion(true)}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-teal-400/40 bg-teal-700 hover:bg-teal-800 px-3.5 text-xs font-extrabold text-white shadow-sm transition-colors"
            >
              <Plus aria-hidden className="h-4 w-4" />
              <span>Cargar resumen de atención</span>
            </button>
            <button
              type="button"
              onClick={() => setEditandoDatos(true)}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-400/50 bg-slate-900/30 hover:bg-slate-900/50 px-3.5 text-xs font-extrabold text-white transition-colors"
            >
              <Edit3 aria-hidden className="h-4 w-4" />
              <span>Editar datos</span>
            </button>
          </div>
        )}
      </section>

      {/* BLOQUE 1 · Datos clínicos clave */}
      <section aria-labelledby="titulo-bloque-datos" className="flex flex-col gap-4">
        <div className="flex items-center justify-between px-1">
          <h4 id="titulo-bloque-datos" className="text-xs font-black uppercase tracking-wide text-slate-800">
            Datos clínicos clave
          </h4>
          {puedeEscribir && (
            <button
              type="button"
              onClick={() => setEditandoDatos(true)}
              className="text-xs font-extrabold text-teal-800 underline hover:text-teal-900"
            >
              Editar ficha clínica
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Alergias */}
          <div className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm flex flex-col gap-3">
            <div className="flex items-center gap-2 text-rose-800">
              <AlertTriangle aria-hidden className="h-5 w-5" />
              <h5 className="font-extrabold text-xs tracking-wide uppercase">Alergias</h5>
            </div>
            {!profile || profile.allergies.length === 0 ? (
              <p className="text-xs text-slate-600 font-semibold">No se reportan alergias conocidas.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {profile.allergies.map((allergy, i) => (
                  <span
                    key={`${allergy}-${i}`}
                    className="text-xs font-extrabold bg-rose-50 text-rose-900 px-3 py-1.5 rounded-xl border border-rose-200"
                  >
                    {allergy}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Condiciones crónicas */}
          <div className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm flex flex-col gap-3">
            <div className="flex items-center gap-2 text-amber-800">
              <AlertCircle aria-hidden className="h-5 w-5" />
              <h5 className="font-extrabold text-xs tracking-wide uppercase">Condiciones crónicas y diagnósticos</h5>
            </div>
            {!profile || profile.chronicConditions.length === 0 ? (
              <p className="text-xs text-slate-600 font-semibold">Sin condiciones crónicas registradas.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {profile.chronicConditions.map((cond, i) => (
                  <span
                    key={`${cond}-${i}`}
                    className="text-xs font-extrabold bg-amber-50 text-amber-900 px-3 py-1.5 rounded-xl border border-amber-200"
                  >
                    {cond}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Medicamentos vigentes */}
        <div className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-teal-800">
              <Pill aria-hidden className="h-5 w-5" />
              <h5 className="font-extrabold text-xs tracking-wide uppercase">Medicamentos vigentes</h5>
            </div>
            <Link
              href={`/members/${id}/medications`}
              className="text-xs font-extrabold text-teal-800 underline hover:text-teal-900"
            >
              Ver pauta completa
            </Link>
          </div>
          {medicamentosActivos.length === 0 && medsManuales.length === 0 ? (
            <p className="text-xs text-slate-600 font-semibold">
              No hay medicamentos vigentes registrados actualmente.
            </p>
          ) : (
            <ul className="flex flex-col gap-2" aria-label="Medicamentos vigentes">
              {medicamentosActivos.map((med) => (
                <li
                  key={med.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-teal-200 bg-teal-50/70 px-3.5 py-2.5 text-xs"
                >
                  <div>
                    <span className="font-extrabold text-slate-900">{med.name}</span>
                    <span className="ml-2 font-semibold text-teal-900">{med.dose}</span>
                    {med.instructions && (
                      <p className="text-[11px] font-semibold text-slate-700 mt-0.5">{med.instructions}</p>
                    )}
                  </div>
                  <span className="text-[11px] font-bold text-slate-700">
                    Desde {formatearFechaCortaEs(med.startDate) || med.startDate}
                  </span>
                </li>
              ))}
              {medsManuales.map((med, i) => (
                <li
                  key={`manual-${i}`}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-800"
                >
                  {med}
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Datos operativos */}
        <div className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-slate-100 text-slate-700 rounded-xl shrink-0">
              <Activity aria-hidden className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <span className="text-[11px] text-slate-600 font-bold block leading-none mb-1">
                Entidad de salud (EPS)
              </span>
              <p className="text-xs font-extrabold text-slate-900 truncate">
                {profile?.insuranceInfo || 'No asignada'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-slate-100 text-slate-700 rounded-xl shrink-0">
              <User aria-hidden className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <span className="text-[11px] text-slate-600 font-bold block leading-none mb-1">
                Médico de cabecera
              </span>
              <p className="text-xs font-extrabold text-slate-900 truncate">
                {profile?.primaryDoctor || 'No asignado'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-slate-100 text-slate-700 rounded-xl shrink-0">
              <Phone aria-hidden className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <span className="text-[11px] text-slate-600 font-bold block leading-none mb-1">
                Contacto de emergencia
              </span>
              <p className="text-xs font-extrabold text-slate-900 truncate">
                {profile?.emergencyContact || 'No asignado'}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* BLOQUE 2 · Historial clínico relevante */}
      <section aria-labelledby="titulo-bloque-historial" className="flex flex-col gap-4">
        <div className="flex items-center justify-between px-1">
          <h4 id="titulo-bloque-historial" className="text-xs font-black uppercase tracking-wide text-slate-800">
            Historial clínico relevante
          </h4>
          <Link
            href={`/members/${id}/history`}
            className="text-xs font-extrabold text-teal-800 underline hover:text-teal-900"
          >
            Ver línea de tiempo
          </Link>
        </div>

        {/* Últimas atenciones */}
        <div className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm flex flex-col gap-3">
          <div className="flex items-center gap-2 text-slate-800">
            <Stethoscope aria-hidden className="h-5 w-5 text-teal-700" />
            <h5 className="font-extrabold text-xs tracking-wide uppercase">Últimas atenciones médicas</h5>
          </div>

          {atencionesRecientes.length === 0 ? (
            <p className="text-xs text-slate-600 font-semibold">
              Aún no hay resúmenes de atención registrados. Usa «Cargar resumen de atención» tras una consulta.
            </p>
          ) : (
            <ul className="flex flex-col gap-2.5" aria-label="Últimas atenciones médicas">
              {atencionesRecientes.map((ev) => {
                const parsed = parsearResumenAtencion(ev);
                const docSoporte = parsed.soporteDocId
                  ? documents.find((d) => d.id === parsed.soporteDocId && !d.deletedAt)
                  : undefined;

                return (
                  <li
                    key={ev.id}
                    className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 flex flex-col gap-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-extrabold text-slate-900">
                        {parsed.especialidad || ev.title}
                        {ev.professional ? ` · ${ev.professional}` : ''}
                      </span>
                      <span className="text-[11px] font-bold text-teal-800">
                        {formatearFechaCortaEs(ev.eventDate) || ev.eventDate}
                      </span>
                    </div>

                    {parsed.diagnostico && (
                      <p className="text-xs font-bold text-slate-800">
                        Diagnóstico: {parsed.diagnostico}
                      </p>
                    )}

                    {parsed.tratamiento && (
                      <p className="text-xs font-semibold text-slate-700 leading-relaxed">
                        Plan: {parsed.tratamiento}
                      </p>
                    )}

                    {docSoporte && (
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={() => void abrirDocumento(docSoporte)}
                          className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-white px-2.5 py-1 text-[11px] font-extrabold text-teal-800 hover:bg-teal-50"
                        >
                          <FileText aria-hidden className="h-3.5 w-3.5" />
                          <span>Ver soporte ({docSoporte.fileName})</span>
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Resumen rápido de exámenes alterados recientes */}
        <div className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-slate-800">
              <Beaker aria-hidden className="h-5 w-5 text-rose-700" />
              <h5 className="font-extrabold text-xs tracking-wide uppercase">
                Exámenes alterados recientes
              </h5>
            </div>
            <Link
              href={`/members/${id}/exams`}
              className="text-xs font-extrabold text-teal-800 underline hover:text-teal-900"
            >
              Ir a Exámenes
            </Link>
          </div>

          {resumenHallazgos.totalAlterados === 0 ? (
            <p className="text-xs font-semibold text-slate-600">
              Sin resultados recientes fuera de referencia en los exámenes activos.
            </p>
          ) : (
            <>
              <ul className="flex flex-col gap-2" aria-label="Exámenes fuera de referencia">
                {resumenHallazgos.visibles.map((h) => {
                  const critico = h.prioridad === 1;
                  return (
                    <li key={h.clave}>
                      <Link
                        href={`/members/${id}/exams?examen=${encodeURIComponent(h.examId)}`}
                        className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs hover:bg-slate-50 ${critico ? 'border-rose-200 bg-rose-50/50' : 'border-amber-200 bg-amber-50/50'
                          }`}
                      >
                        <span>
                          <span className="font-extrabold text-slate-900 block">{h.nombre}</span>
                          <span className="text-[11px] font-semibold text-slate-700">
                            {formatearFechaCortaEs(h.fecha) || h.fecha}
                          </span>
                        </span>
                        <span className="flex items-center gap-2">
                          <span className="font-black text-slate-900">
                            {h.valorTexto}
                            {h.unidad ? ` ${h.unidad}` : ''}
                          </span>
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[10px] font-extrabold uppercase ${critico
                              ? 'border-rose-300 bg-rose-100 text-rose-900'
                              : 'border-amber-300 bg-amber-100 text-amber-900'
                              }`}
                          >
                            {h.etiquetaEstado}
                          </span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
              <p className="text-[11px] font-semibold text-slate-700">
                Resumen informativo según los rangos de laboratorio; no constituye diagnóstico médico.
              </p>
            </>
          )}
        </div>
      </section>

      {/* Modal edición en sitio */}
      <Dialog
        abierto={editandoDatos}
        titulo="Editar datos clínicos clave"
        descripcion={member.fullName}
        ancho="lg"
        onCerrar={() => setEditandoDatos(false)}
      >
        {editandoDatos && (
          <EditorDatosClinicos
            perfilInicial={profile}
            onGuardar={(cambios) => {
              saveHealthProfile(id, cambios);
              setEditandoDatos(false);
              avisar('Datos clínicos actualizados.');
            }}
            onCancelar={() => setEditandoDatos(false)}
          />
        )}
      </Dialog>

      {/* Modal carga de resumen de atención */}
      <Dialog
        abierto={cargandoAtencion}
        titulo="Cargar resumen de atención"
        descripcion="Sube el PDF, toma una foto rápida o captura los datos para actualizar tu ficha médica."
        ancho="lg"
        onCerrar={() => setCargandoAtencion(false)}
      >
        {cargandoAtencion && (
          <BandejaResumenAtencion
            memberId={id}
            hoy={fechaLocalHoy()}
            responsablesDisponibles={responsablesDisponibles}
            onCancelar={() => setCargandoAtencion(false)}
            onCompletado={() => setCargandoAtencion(false)}
          />
        )}
      </Dialog>
    </div>
  );
}
