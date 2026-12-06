'use client';

import React, { useEffect } from 'react';
import { descripcionEdad, formatearFechaCortaEs } from '@/lib/edad';
import { resumirHallazgosAlterados } from '@/lib/resultadosLaboratorio';
import EstadoError from '@/components/ui/EstadoError';
import EstadoCarga from '@/components/ui/EstadoCarga';
import Link from 'next/link';
import { useRouter, useParams } from 'next/navigation';
import { useApp } from '@/context/AppContext';
import { useConfirmacion } from '@/context/Confirmacion';
import { useAviso } from '@/context/Avisos';
import { mensajeDeInvitacion } from '@/lib/mensajesInvitacion';
import { normalizarEmail } from '@/lib/autenticacion';
import { buscarAccesoPorCorreo } from '@/lib/permisosUi';
import { 
  ArrowLeft, 
  Edit3, 
  ShieldAlert, 
  Heart, 
  Calendar, 
  Plus, 
  ChevronRight, 
  FileText, 
  Beaker, 
  Clock,
  HeartPulse,
  ClipboardList,
  Pill
} from 'lucide-react';
import { Relationship, BloodType } from '@/domain/models';

const relationshipMap: Record<Relationship, string> = {
  SELF: 'Titular',
  SPOUSE: 'Cónyuge',
  CHILD: 'Hijo/a',
  PARENT: 'Padre/Madre',
  SIBLING: 'Hermano/a',
  GRANDPARENT: 'Abuelo/a',
  OTHER: 'Otro'
};

const bloodTypeMap: Record<BloodType, string> = {
  A_POSITIVE: 'A+',
  A_NEGATIVE: 'A-',
  B_POSITIVE: 'B+',
  B_NEGATIVE: 'B-',
  AB_POSITIVE: 'AB+',
  AB_NEGATIVE: 'AB-',
  O_POSITIVE: 'O+',
  O_NEGATIVE: 'O-',
  UNKNOWN: 'Desconocido'
};

export default function MemberDetailPage() {
  const router = useRouter();
  const params = useParams();
  const id = params.id as string;
  const { 
    user, 
    members, 
    appointments, 
    vaccines,
    exams,
    examResults,
    isLoading,
    inactivateMember,
    reactivateMember,
    deleteMember,
    documents,
    revokeDocumentShare,
    medicalOrders,
    medicationPrescriptions,
    invitations,
    revokeInvitation,
    refrescarInvitaciones,
    origenDatos,
    capacidades,
  } = useApp();
  const confirmar = useConfirmacion();
  const avisar = useAviso();

  // Bloque L + Fase 4 · solo el TITULAR consulta `ACCESO` en la hoja.
  useEffect(() => {
    if (origenDatos !== 'REAL' || !capacidades.puedeAdministrarAccesos) return;
    void refrescarInvitaciones();
  }, [origenDatos, capacidades.puedeAdministrarAccesos, refrescarInvitaciones]);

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
        titulo="Miembro no encontrado"
        mensaje="Tu expediente se abrió correctamente, pero no hay ningún familiar con ese identificador. Puede que se haya eliminado, o que el enlace esté mal."
        accionSecundaria={{ etiqueta: 'Volver a la lista de familiares', href: '/members' }}
      />
    );
  }

  // Calculate age helper
  // Helper to format document type and number visually
  const formatDocument = (type: string, number: string) => {
    if (!type || !number) return '';
    const digitsOnly = /^\d+$/.test(number);
    const formatted = digitsOnly 
      ? new Intl.NumberFormat('es-CO').format(parseInt(number, 10))
      : number;
    return `${type} ${formatted}`;
  };

  const getMemberDocCount = (memberId: string) => {
    return documents.filter(d => d.memberId === memberId && !d.deletedAt).length;
  };

  const formatDocumentCount = (count: number) => {
    if (count === 1) return '1 documento';
    return `${count} documentos`;
  };

  const edad = descripcionEdad(member.birthDate);
  const fechaNacimientoLegible = formatearFechaCortaEs(member.birthDate);

  // Stats for badges
  const nextAppt = appointments
    .filter(a => a.memberId === id && a.status === 'SCHEDULED')
    .sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime())[0];

  const pendingVaccines = vaccines
    .filter(v => v.memberId === id && v.status === 'SCHEDULED').length;

  const pendingOrders = medicalOrders
    .filter(o => o.memberId === id && o.status === 'PENDING_AUTHORIZATION' && !o.deletedAt).length;

  const activePrescriptions = medicationPrescriptions
    .filter(p => p.memberId === id && p.status === 'ACTIVE' && !p.deletedAt).length;

  const resumenHallazgos = resumirHallazgosAlterados(exams, examResults, member.id, {
    especie: 'HUMANO',
    maximo: 4,
  });
  const tieneNotaManual = Boolean(member.notes && member.notes.trim().length > 0);
  const mostrarNotaRelevante = tieneNotaManual || resumenHallazgos.totalAlterados > 0;
  const hayHallazgoCritico = resumenHallazgos.visibles.some((h) => h.prioridad === 1);

  const categories = [
    {
      title: 'Ficha Médica',
      description: 'Alergias, medicamentos y condiciones crónicas',
      href: `/members/${id}/health`,
      icon: Heart,
      color: 'bg-emerald-50 text-emerald-700 border-emerald-100/50',
      badge: null
    },
    {
      title: 'Citas Médicas',
      description: nextAppt 
        ? `Prox: ${nextAppt.doctorName} (${new Date(nextAppt.scheduledAt).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' })})` 
        : 'Ver historial de citas y programar',
      href: `/members/${id}/appts`,
      icon: Calendar,
      color: 'bg-teal-50 text-teal-700 border-teal-100/50',
      badge: nextAppt ? 'Programada' : null,
      badgeColor: 'bg-teal-100 text-teal-700'
    },
    {
      title: 'Controles Periódicos',
      description: 'Chequeos físicos y preventivos de salud',
      href: `/members/${id}/checkups`,
      icon: HeartPulse,
      color: 'bg-orange-50 text-orange-600 border-orange-100/50',
      badge: null
    },
    {
      title: 'Vacunas',
      description: pendingVaccines > 0 
        ? `${pendingVaccines} dosis programadas` 
        : 'Cartilla de vacunación al día',
      href: `/members/${id}/vaccines`,
      icon: Plus,
      color: 'bg-blue-50 text-blue-600 border-blue-100/50',
      badge: pendingVaccines > 0 ? `${pendingVaccines}` : null,
      badgeColor: 'bg-red-500 text-white font-bold'
    },
    {
      title: 'Exámenes Clínicos',
      description: 'Análisis de laboratorio y reportes médicos',
      href: `/members/${id}/exams`,
      icon: Beaker,
      color: 'bg-purple-50 text-purple-600 border-purple-100/50',
      badge: null
    },
    {
      title: 'Documentos y Fórmulas',
      description: 'Archivo digital de recetas médicas en Drive',
      href: `/members/${id}/documents`,
      icon: FileText,
      color: 'bg-cyan-50 text-cyan-600 border-cyan-100/50',
      badge: null
    },
    {
      title: 'Órdenes y Autorizaciones',
      description: 'Trámites de EPS, órdenes médicas y autorizaciones',
      href: `/members/${id}/orders`,
      icon: ClipboardList,
      color: 'bg-amber-50 text-amber-700 border-amber-100/50',
      badge: pendingOrders > 0 ? `${pendingOrders} pendiente` : null,
      badgeColor: 'bg-amber-100 text-amber-700 font-bold'
    },
    {
      title: 'Medicamentos y Prescripciones',
      description: 'Control de tratamientos, tomas diarias y recordatorios',
      href: `/members/${id}/medications`,
      icon: Pill,
      color: 'bg-rose-50 text-rose-700 border-rose-100/50',
      badge: activePrescriptions > 0 ? `${activePrescriptions} activo` : null,
      badgeColor: 'bg-rose-100 text-rose-700 font-bold'
    },
    {
      title: 'Historial Completo',
      description: 'Línea de tiempo cronológica de salud',
      href: `/members/${id}/history`,
      icon: Clock,
      color: 'bg-slate-50 text-slate-600 border-slate-200/60',
      badge: null
    }
  ];

  return (
    <div className="flex flex-col gap-6 pb-12">
      
      {/* Navigation Header */}
      <section className="flex justify-between items-center">
        <Link 
          href="/members" 
          className="flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-slate-800 transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Volver</span>
        </Link>
        {capacidades.puedeCrearOEditarRegistros && (
          <Link
            href={`/members/${id}/edit`}
            className="flex items-center gap-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-extrabold text-xs px-4 py-2.5 rounded-xl transition-all duration-200"
          >
            <Edit3 className="h-4 w-4" />
            <span>Editar perfil</span>
          </Link>
        )}
      </section>

      {/* Member Profile Card */}
      <section className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm flex flex-col md:flex-row gap-5 items-center md:items-start">
        {/* Avatar */}
        <div className="relative h-16 w-16 rounded-full bg-teal-600/10 text-teal-700 border border-teal-600/20 flex items-center justify-center font-black text-xl shrink-0 overflow-hidden">
          {member.avatarUrl ? (
            <>
              <span className="absolute inset-0 flex items-center justify-center">
                {member.fullName.substring(0, 2).toUpperCase()}
              </span>
              <img 
                src={member.avatarUrl} 
                alt={member.fullName}
                className="h-full w-full object-cover relative z-10"
                onError={(e) => {
                  (e.target as HTMLImageElement).style.display = 'none';
                }}
              />
            </>
          ) : (
            member.fullName.substring(0, 2).toUpperCase()
          )}
        </div>

        {/* Text details */}
        <div className="flex-1 text-center md:text-left min-w-0">
          <div className="flex items-center justify-center md:justify-start gap-2.5 mb-1.5 flex-wrap">
            <h2 className="text-2xl font-black text-slate-800 leading-tight">{member.fullName}</h2>
            {(member.status || 'ACTIVE') === 'INACTIVE' ? (
              <span className="text-[9px] font-extrabold bg-slate-100 text-slate-500 border border-slate-200 px-2 py-0.5 rounded-full uppercase leading-none">
                Inactivo
              </span>
            ) : (
              <span className="text-[9px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-100 px-2 py-0.5 rounded-full uppercase leading-none">
                Activo
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-center md:justify-start gap-2.5 text-xs font-semibold text-slate-500">
            <span>{relationshipMap[member.relationship]}</span>
            <span>·</span>
            <span>
              {edad ?? 'Edad no registrada'}
              {fechaNacimientoLegible ? ` (${fechaNacimientoLegible})` : ''}
            </span>
            {member.bloodType && member.bloodType !== 'UNKNOWN' && (
              <>
                <span>·</span>
                <span className="text-teal-700 font-extrabold uppercase">RH {bloodTypeMap[member.bloodType]}</span>
              </>
            )}
            {member.documentType && member.documentNumber && (
              <>
                <span>·</span>
                <span className="text-blue-600 font-extrabold uppercase">
                  {formatDocument(member.documentType, member.documentNumber)}
                </span>
              </>
            )}
            <span>·</span>
            <span className="text-slate-500 font-extrabold">
              {formatDocumentCount(getMemberDocCount(member.id))}
            </span>
          </div>
        </div>
      </section>

      {/* Notes / warning banner + últimos hallazgos de exámenes (Fase D) */}
      {mostrarNotaRelevante && (
        <section
          aria-labelledby="titulo-nota-relevante"
          className={`flex gap-3.5 p-4 rounded-2xl border ${
            tieneNotaManual || hayHallazgoCritico
              ? 'bg-rose-50 border-rose-200'
              : 'bg-amber-50 border-amber-200'
          }`}
        >
          <ShieldAlert
            aria-hidden
            className={`h-5 w-5 shrink-0 mt-0.5 ${
              tieneNotaManual || hayHallazgoCritico ? 'text-rose-700' : 'text-amber-800'
            }`}
          />
          <div className="flex-1 min-w-0">
            <h4 id="titulo-nota-relevante" className="text-sm font-extrabold text-slate-900 leading-tight mb-1.5">
              Nota médica relevante
            </h4>
            {tieneNotaManual && (
              <p className="text-xs text-slate-800 leading-relaxed font-semibold mb-2">
                {member.notes}
              </p>
            )}

            {resumenHallazgos.totalAlterados > 0 && (
              <div className={tieneNotaManual ? 'pt-2.5 border-t border-rose-200/80' : ''}>
                <p className="text-xs font-extrabold text-slate-900 mb-2">
                  Últimos resultados fuera de referencia
                </p>
                <ul className="flex flex-col gap-2" aria-label="Resultados recientes fuera de referencia">
                  {resumenHallazgos.visibles.map((h) => {
                    const esCritico = h.prioridad === 1;
                    return (
                      <li key={h.clave}>
                        <Link
                          href={`/members/${id}/exams?examen=${encodeURIComponent(h.examId)}`}
                          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-white px-3 py-2 text-xs transition-colors hover:bg-slate-50 ${
                            esCritico ? 'border-rose-200' : 'border-amber-200'
                          }`}
                        >
                          <span className="min-w-0">
                            <span className="font-extrabold text-slate-900 block leading-tight">
                              {h.nombre}
                            </span>
                            <span className="text-[11px] font-semibold text-slate-700">
                              {formatearFechaCortaEs(h.fecha) || h.fecha}
                            </span>
                          </span>
                          <span className="flex items-center gap-2 shrink-0">
                            <span className="font-black text-slate-900">
                              {h.valorTexto}
                              {h.unidad ? ` ${h.unidad}` : ''}
                            </span>
                            <span
                              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-extrabold uppercase ${
                                esCritico
                                  ? 'bg-rose-100 text-rose-900 border-rose-300'
                                  : 'bg-amber-100 text-amber-900 border-amber-300'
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

                {resumenHallazgos.totalAlterados > 4 && (
                  <Link
                    href={`/members/${id}/exams`}
                    className="mt-2.5 inline-flex items-center gap-1 text-xs font-extrabold text-teal-800 underline hover:text-teal-900"
                  >
                    Ver los {resumenHallazgos.totalAlterados} resultados alterados en Exámenes Clínicos
                  </Link>
                )}

                <p className="mt-2.5 text-xs font-semibold leading-relaxed text-slate-700">
                  Resumen informativo basado únicamente en los rangos de tus últimos informes. No constituye un diagnóstico; consúltalo con tu médico tratante.
                </p>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Categories header */}
      <h3 className="font-extrabold text-slate-800 text-sm tracking-wide uppercase px-1 mt-4">Expedientes de Salud</h3>

      {/* Categories listing */}
      <section className="flex flex-col gap-3">
        {categories.map((cat, index) => {
          const CatIcon = cat.icon;
          return (
            <Link
              key={index}
              href={cat.href}
              className="flex items-center gap-4 bg-white p-4.5 rounded-2xl border border-slate-100 shadow-sm hover:shadow-md transition-all duration-200 group"
            >
              {/* Category Icon */}
              <div className={`p-3 rounded-xl border ${cat.color} shrink-0`}>
                <CatIcon className="h-5 w-5" />
              </div>

              {/* Text */}
              <div className="flex-1 min-w-0">
                <h4 className="text-xs font-extrabold text-slate-800 mb-0.5 leading-none">{cat.title}</h4>
                <p className="text-[10px] text-slate-500 font-semibold truncate leading-tight">{cat.description}</p>
              </div>

              {/* Optional badge */}
              {cat.badge && (
                <span className={`text-[10px] font-extrabold px-2.5 py-0.5 rounded-full ${cat.badgeColor || 'bg-slate-100 text-slate-600'}`}>
                  {cat.badge}
                </span>
              )}

              {/* Arrow */}
              <ChevronRight className="h-5 w-5 text-slate-300 group-hover:text-teal-600 transition-colors" />
            </Link>
          );
        })}
      </section>

      {/* Portal de Acceso Familiar — Fase 4: exclusivo de TITULAR con normalizarEmail() */}
      {member.email && capacidades.puedeAdministrarAccesos && (
        <>
          <h3 className="font-extrabold text-slate-800 text-sm tracking-wide uppercase px-1 mt-4">Portal de Acceso Familiar</h3>
          <section className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm flex flex-col gap-4">
            {(() => {
              const acceso = buscarAccesoPorCorreo(invitations, member.email);
              const estado = acceso?.status;
              const etiqueta =
                estado === 'ACCEPTED' ? 'Activo' :
                estado === 'PENDING' ? 'Invitado' :
                estado === 'REVOKED' ? 'Revocado' :
                estado === 'EXPIRED' ? 'Invitación vencida' : 'Sin invitar';
              const tono =
                estado === 'ACCEPTED' ? 'bg-emerald-50 text-emerald-700 border-emerald-100' :
                estado === 'PENDING' ? 'bg-blue-50 text-blue-700 border-blue-100' :
                estado === 'REVOKED' ? 'bg-rose-50 text-rose-700 border-rose-100' :
                'bg-slate-50 text-slate-600 border-slate-200';
              const puedeRetirar = estado === 'ACCEPTED' || estado === 'PENDING';
              return (
                <>
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-xs font-extrabold text-slate-800 mb-0.5">Estado del acceso</h4>
                      <p className="text-[10px] text-slate-500 font-semibold">{member.email}</p>
                    </div>
                    <span className={`text-[10px] font-extrabold px-2.5 py-0.5 rounded-full border uppercase leading-none ${tono}`}>
                      {etiqueta}
                    </span>
                  </div>
                  {origenDatos === 'REAL' ? (
                    <div className="flex gap-2">
                      <Link
                        href={`/settings?invitar=${encodeURIComponent(member.id)}#invitaciones`}
                        className="flex-1 py-2.5 bg-teal-700 hover:bg-teal-800 text-white font-extrabold text-[11px] rounded-xl shadow-sm transition-colors text-center"
                      >
                        {estado === 'PENDING' || estado === 'EXPIRED' ? 'Reenviar invitación' : 'Invitar por correo y WhatsApp'}
                      </Link>
                      {puedeRetirar && (
                        <button
                          onClick={async () => {
                            const ok = await confirmar({
                              titulo: 'Retirar acceso',
                              descripcion: `${member.fullName} dejará de poder entrar al expediente.`,
                              etiquetaConfirmar: 'Retirar acceso',
                              tono: 'peligro',
                            });
                            if (!ok || !member.email) return;
                            try {
                              await revokeInvitation(normalizarEmail(member.email));
                              avisar(`Acceso retirado a ${member.fullName}.`);
                            } catch (err) {
                              avisar(mensajeDeInvitacion(err));
                            }
                          }}
                          className="flex-1 py-2.5 bg-rose-700 hover:bg-rose-800 text-white font-extrabold text-[11px] rounded-xl shadow-sm transition-colors text-center"
                        >
                          Retirar acceso
                        </button>
                      )}
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-600 font-semibold">
                      En la demostración no se envían invitaciones. Con la hoja de tu familia, se invita desde Ajustes ▸ Accesos e Invitaciones.
                    </p>
                  )}
                </>
              );
            })()}
          </section>
        </>
      )}

      {/* Compartición segura Google-native */}
      <h3 className="font-extrabold text-slate-800 text-sm tracking-wide uppercase px-1 mt-4">Compartición segura</h3>
      <section className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm flex flex-col gap-4">
        {!member.email ? (
          <div className="bg-amber-50 p-4 border border-amber-100 rounded-2xl flex flex-col gap-1">
            <h4 className="text-xs font-extrabold text-amber-800">Compartición inhabilitada</h4>
            <p className="text-[10px] text-amber-700 leading-relaxed font-semibold">
              Agrega un correo al miembro para habilitar la compartición segura.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-4">

            {/* List of shared documents */}
            {documents.filter(d => d.memberId === member.id && d.shareStatus === 'SHARED').length > 0 && (
              <div className="flex flex-col gap-2.5 mt-2">
                <span className="text-[10px] font-extrabold text-slate-500 uppercase tracking-wide px-1">Documentos compartidos</span>
                <div className="flex flex-col gap-2">
                  {documents
                    .filter(d => d.memberId === member.id && d.shareStatus === 'SHARED')
                    .map((doc) => (
                      <div key={doc.id} className="bg-slate-50 border border-slate-100 p-3 rounded-2xl flex items-center justify-between gap-3">
                        <div className="flex flex-col gap-0.5 min-w-0">
                          <span className="text-[10px] font-extrabold text-slate-800 truncate">{doc.fileName}</span>
                          <span className="text-[9px] text-slate-500 font-semibold truncate">
                            Compartido con: {doc.sharedWithEmail}
                          </span>
                        </div>
                        <button
                          onClick={async () => {
                            try {
                              await revokeDocumentShare(doc.id);
                            } catch (err: any) {
                              avisar(`Error al revocar: ${err.message}`);
                            }
                          }}
                          className="bg-rose-50 border border-rose-100 text-rose-700 hover:bg-rose-100 p-2 rounded-xl text-[9px] font-black shrink-0 transition-colors"
                        >
                          Revocar
                        </button>
                      </div>
                    ))}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Acciones de Administración (solo TITULAR) */}
      {capacidades.puedeGestionarMiembros && (
        <>
          <h3 className="font-extrabold text-slate-800 text-sm tracking-wide uppercase px-1 mt-4">Acciones de Administración</h3>
          <section className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm flex flex-col gap-3">
            <div className="flex flex-wrap gap-2.5">
              {(member.status || 'ACTIVE') !== 'INACTIVE' ? (
                <button
                  onClick={async () => {
                    const aceptado = await confirmar({
                      titulo: 'Inactivar familiar',
                      descripcion: `${member.fullName} dejará de aparecer en las pantallas principales. Su historial clínico se conserva y puede reactivarse en cualquier momento.`,
                      etiquetaConfirmar: 'Inactivar familiar',
                      tono: 'primario',
                    });
                    if (aceptado) inactivateMember(member.id);
                  }}
                  className="flex-1 min-w-[140px] py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-extrabold text-xs rounded-xl shadow-sm transition-colors text-center"
                >
                  Inactivar Familiar
                </button>
              ) : (
                <button
                  onClick={() => {
                    reactivateMember(member.id);
                    avisar(`${member.fullName} ha sido reactivado.`);
                  }}
                  className="flex-1 min-w-[140px] py-2.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-extrabold text-xs rounded-xl border border-emerald-100 shadow-sm transition-colors text-center"
                >
                  Reactivar Familiar
                </button>
              )}

              <button
                onClick={async () => {
                  const aceptado = await confirmar({
                    titulo: 'Eliminar familiar permanentemente',
                    descripcion: `Se borrará la ficha de ${member.fullName} de este dispositivo. Esta acción no se puede deshacer. Si tiene historial clínico asociado no podrá borrarse: inactívalo en su lugar.`,
                    etiquetaConfirmar: 'Eliminar definitivamente',
                    tono: 'peligro',
                  });
                  if (!aceptado) return;
                  if (deleteMember(member.id)) {
                    router.push('/members');
                  } else {
                    // Error recuperable: la ficha sigue ahí y la alternativa
                    // —inactivar— está a un botón de distancia.
                    avisar(`No se puede eliminar a ${member.fullName} porque tiene historial médico asociado (citas, vacunas, documentos, exámenes, etc.). Por favor, inactívalo en su lugar.`);
                  }
                }}
                className="flex-1 min-w-[140px] py-2.5 bg-rose-50 hover:bg-rose-100 text-rose-700 font-extrabold text-xs rounded-xl border border-rose-100 shadow-sm transition-colors text-center"
              >
                Eliminar Familiar
              </button>
            </div>
          </section>
        </>
      )}

    </div>
  );
}
