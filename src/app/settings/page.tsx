'use client';

import React, { useState, useEffect } from 'react';
import EstadoCarga from '@/components/ui/EstadoCarga';
import { useRouter } from 'next/navigation';
import { useApp } from '@/context/AppContext';
import { useConfirmacion } from '@/context/Confirmacion';
import { useAviso } from '@/context/Avisos';
import { mensajeRechazo } from '@/lib/origenDatos';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import Link from 'next/link';
import { 
  Inbox,
  ShieldCheck, 
  LogOut, 
  ChevronDown, 
  ChevronUp, 
  Loader2, 
  CheckCircle2,
  Download,
  Database,
  RotateCcw,
  Trash2,
  Clock,
  AlertCircle,
  Lock,
  Timer,
} from 'lucide-react';
import TarjetaHojaFamiliar from '@/components/ajustes/TarjetaHojaFamiliar';
import PanelAccesosFamiliares from '@/components/ajustes/PanelAccesosFamiliares';
import { sesionDeLaAplicacion } from '@/lib/identidad';


export default function SettingsPage() {
  const router = useRouter();
  const { 
    user, 
    
    
    isLoading,
    clearAllData,
    solicitarCierreDeSesion,
    origenDatos,
    restoreDemoData,
    clearDemoData,
    exportState,
    currentUserRole,
    simulatedRole,
    simulatedEmail,
    setSimulatedRole,
    setSimulatedEmail,
    runAppointmentRetentionCleanup,
    appointments,
    members,
    importBackupJSON,
    documents,
    validateDataIntegrity,
    medicalOrders,
    medicationPrescriptions,
    medicationDoseReminders,

    // Importación de citas (Bloque B: manual)
    gmailOnlyFutureAppointments,
    setGmailOnlyFutureAppointments,
    appointmentCandidates,
    sessionLocked,
    sessionLockedAt,
    autoLockEnabled,
    autoLockMinutes,
    nightLockEnabled,
    nightLockStart,
    nightLockEnd,
    unlockSession,
    setAutoLockEnabled,
    setAutoLockMinutes,
    setNightLockEnabled,
    setNightLockStart,
    setNightLockEnd,
    capacidades,
    hayQueEntrar,
  } = useApp();
  const confirmar = useConfirmacion();
  const avisar = useAviso();

  // A6-F3 · Rechazo de importación cruzada, mostrado en diálogo accesible.
  // Va junto al resto de hooks, ANTES de cualquier retorno temprano: si se
  // declara después, React lo llama de forma condicional entre renders.
  const [rechazoImportacion, setRechazoImportacion] = useState<{ titulo: string; descripcion: string } | null>(null);
  const [showLegal, setShowLegal] = useState(false);
  const [integrityReport, setIntegrityReport] = useState<any | null>(null);
  const [isCheckingIntegrity, setIsCheckingIntegrity] = useState(false);

  const activeApptsCount = appointments.filter(a => (a.retentionStatus || 'ACTIVE') !== 'PURGED').length;
  const purgedApptsCount = appointments.filter(a => (a.retentionStatus || 'ACTIVE') === 'PURGED').length;
  
  const totalMembers = members.filter(m => m.status !== 'DELETED').length;
  const activeMembers = members.filter(m => m.status === 'ACTIVE' || !m.status).length;
  const inactiveMembers = members.filter(m => m.status === 'INACTIVE').length;
  const totalDocs = documents.filter(d => !d.deletedAt).length;
  const totalAppointments = appointments.filter(a => (a.retentionStatus || 'ACTIVE') !== 'PURGED' && !a.deletedAt).length;
  const totalOrders = medicalOrders.filter(o => !o.deletedAt).length;
  const totalMeds = medicationPrescriptions.filter(p => !p.deletedAt).length;
  const pendingDoses = medicationDoseReminders.filter(d => d.status === 'PENDING' && !d.deletedAt).length;

  const now = new Date();
  const eligibleCount = appointments.filter(a => {
    if ((a.retentionStatus || 'ACTIVE') === 'PURGED') return false;
    const scheduledDate = new Date(a.scheduledAt);
    if (a.status === 'COMPLETED') {
      const completedDate = a.completedAt ? new Date(a.completedAt) : scheduledDate;
      const diffYears = (now.getTime() - completedDate.getTime()) / (1000 * 60 * 60 * 24 * 365);
      return diffYears >= 2;
    } else if (a.status !== 'CANCELLED') {
      const diffYears = (now.getTime() - scheduledDate.getTime()) / (1000 * 60 * 60 * 24 * 365);
      return diffYears >= 1;
    }
    return false;
  }).length;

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

  const handleImportFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const parsed = JSON.parse(event.target?.result as string);
        if (!parsed || typeof parsed !== 'object') {
          avisar('El archivo no tiene un formato JSON válido.');
          return;
        }

        // Validación básica de campos requeridos
        if (!Array.isArray(parsed.members) || !Array.isArray(parsed.appointments)) {
          avisar('El archivo no corresponde a una copia de seguridad válida de Paté Salud Familiar (faltan miembros o citas).');
          return;
        }

        const mCount = parsed.members.filter((m: any) => m.status !== 'DELETED').length;
        const aCount = parsed.appointments.filter((a: any) => (a.retentionStatus || 'ACTIVE') !== 'PURGED' && !a.deletedAt).length;
        const dCount = Array.isArray(parsed.documents) ? parsed.documents.filter((d: any) => !d.deletedAt).length : 0;
        const oCount = Array.isArray(parsed.medicalOrders) ? parsed.medicalOrders.filter((o: any) => !o.deletedAt).length : 0;
        const pCount = Array.isArray(parsed.medicationPrescriptions) ? parsed.medicationPrescriptions.filter((p: any) => !p.deletedAt).length : 0;

        // El resumen dice CUÁNTO se restaura, nunca QUÉ: ni un nombre, ni un
        // documento, ni un dato clínico salen del archivo a la pantalla.
        const resumen = (
          <>
            <p>Se reemplazarán todos los datos locales de este dispositivo por el contenido de la copia:</p>
            <ul className="mt-2 list-disc pl-5">
              <li>Miembros de la familia: {mCount}</li>
              <li>Citas médicas: {aCount}</li>
              <li>Documentos clínicos: {dCount}</li>
              <li>Órdenes médicas: {oCount}</li>
              <li>Medicamentos: {pCount}</li>
            </ul>
          </>
        );

        if (await confirmar({
          titulo: 'Restaurar copia de seguridad',
          descripcion: resumen,
          etiquetaConfirmar: 'Restaurar copia',
          tono: 'peligro',
        })) {
          // A6-F3 · El rechazo de importación cruzada se decide en AppContext,
          // que es el único punto por el que pasan todas las importaciones.
          // El mensaje describe el motivo sin exponer contenido del respaldo.
          const r = importBackupJSON(parsed);
          if (r.ok) {
            avisar('Copia de seguridad restaurada.');
          } else {
            const m = mensajeRechazo(r.codigo);
            setRechazoImportacion(m);
          }
        }
      } catch (err: any) {
        avisar(`Error al procesar el archivo JSON: ${err.message}`);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };


  // Estado real de la sesión, no la hora a la que se entró por primera vez.
  const sesionHasta = sesionDeLaAplicacion.ticketCaduca;
  const estadoSesion =
    user.provider !== 'google'
      ? { texto: 'Sesión de demostración', clase: 'bg-amber-50 text-amber-800 border-amber-100' }
      : hayQueEntrar
        ? { texto: 'Sesión de Google pausada: vuelve a entrar', clase: 'bg-amber-50 text-amber-800 border-amber-100' }
        : sesionHasta
          ? {
              texto: `Sesión guardada en este dispositivo hasta el ${new Date(sesionHasta).toLocaleDateString('es-CO', { day: 'numeric', month: 'long' })}`,
              clase: 'bg-emerald-50 text-emerald-800 border-emerald-100',
            }
          : { texto: 'Sesión activa', clase: 'bg-emerald-50 text-emerald-800 border-emerald-100' };

  return (
    <div className="flex flex-col gap-6 pb-12">

      <section className="px-1">
        <h2 className="text-2xl font-black text-slate-900 leading-tight">Ajustes</h2>
        <p className="text-sm font-semibold text-slate-700 mt-1">Tu cuenta, la hoja de la familia y quién puede entrar.</p>
      </section>

      {/* Cuenta */}
      <section aria-label="Tu cuenta" className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm flex items-center gap-4">
        {user.photoUrl ? (
          <img
            src={user.photoUrl}
            alt="Foto de perfil"
            className="h-14 w-14 rounded-full border border-slate-200 shrink-0 object-cover"
            referrerPolicy="no-referrer"
          />
        ) : (
          <div aria-hidden="true" className="h-14 w-14 rounded-full bg-teal-600/10 text-teal-700 border border-teal-600/20 flex items-center justify-center font-black text-base shrink-0">
            {user.displayName.substring(0, 2).toUpperCase()}
          </div>
        )}
        <div className="flex-1 min-w-0">
          <h3 className="text-base font-extrabold text-slate-900 leading-tight mb-1">{user.displayName}</h3>
          <p className="text-xs text-slate-700 font-bold truncate leading-snug mb-2">{user.email}</p>
          <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-extrabold border ${estadoSesion.clase}`}>
            {estadoSesion.texto}
          </span>
        </div>
      </section>

      {/* G4b · Dónde está la hoja de la familia. Va arriba: sin ella, nada de
          lo que se escribe en la aplicación llega a ninguna parte. */}
      {origenDatos === 'REAL' && <TarjetaHojaFamiliar />}

      {/* Quién puede entrar (exclusivo del TITULAR — Fase 4) */}
      {user.provider === 'google' && capacidades.puedeAdministrarAccesos && (
        <PanelAccesosFamiliares />
      )}

      {/* Fase 5 · Red de continuidad del titular */}
      {user.provider === 'google' && origenDatos === 'REAL' && capacidades.puedeAdministrarAccesos && (
        <section
          aria-label="Continuidad del titular"
          className="bg-teal-50/70 p-5 rounded-3xl border border-teal-200 shadow-sm flex flex-col gap-2.5"
        >
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-5 w-5 text-teal-800 shrink-0" aria-hidden="true" />
            <h4 className="font-extrabold text-sm text-teal-950">Continuidad y respaldo de tu expediente</h4>
          </div>
          <p className="text-sm text-slate-800 font-semibold leading-relaxed">
            El mantenimiento diario guarda una copia semanal restaurable en{' '}
            <code>Paté · Salud Familiar/Respaldos</code> (conservando las últimas 8 copias). Para proteger a tu familia
            en caso de ausencia prolongada, configura el{' '}
            <a
              href="https://myaccount.google.com/inactive"
              target="_blank"
              rel="noopener noreferrer"
              className="font-extrabold text-teal-900 underline hover:text-teal-700"
            >
              Administrador de cuentas inactivas de Google
            </a>{' '}
            y registra a tu persona de confianza en la columna <code>sucesor_email</code> de la pestaña{' '}
            <code>CONFIG</code>.
          </p>
        </section>
      )}

      {/* Ficha: Importación de citas (Bloque B — manual, sin Gmail) */}
        <section className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm flex flex-col gap-5">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-violet-50 text-violet-700 rounded-xl">
              <Inbox className="h-5 w-5" />
            </div>
            <div>
              <h4 className="font-extrabold text-sm text-slate-900 tracking-tight">Importación de citas</h4>
              <p className="text-xs text-slate-600 font-semibold leading-relaxed">
                Pega el texto del correo de tu EPS o adjunta el documento. La aplicación no lee tu correo.
              </p>
            </div>
          </div>

          <hr className="border-slate-100" />

          <div className="flex items-center justify-between gap-3">
            <div>
              <span id="etiqueta-solo-futuras" className="font-extrabold text-slate-800 block text-sm mb-0.5">Solo importar citas futuras</span>
              <p className="text-xs text-slate-600 font-semibold">Marca como ignoradas las citas cuya fecha ya pasó.</p>
            </div>
            <button
              id="btn-toggle-future-only"
              type="button"
              role="switch"
              aria-checked={gmailOnlyFutureAppointments}
              aria-labelledby="etiqueta-solo-futuras"
              onClick={() => setGmailOnlyFutureAppointments(!gmailOnlyFutureAppointments)}
              className={`w-12 h-6.5 rounded-full p-1 transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 flex shrink-0 ${
                gmailOnlyFutureAppointments ? 'bg-teal-700 justify-end' : 'bg-slate-200 justify-start'
              }`}
            >
              <span className="w-4 h-4 rounded-full bg-white shadow self-center" />
            </button>
          </div>

          <div className="border-t border-slate-100 pt-3.5 flex items-center justify-between gap-3">
            <div className="flex flex-col">
              <span className="text-slate-600 font-bold uppercase text-xs leading-none mb-1">Pendientes de revisión</span>
              <span className={`font-extrabold text-sm ${
                appointmentCandidates.filter(c => c.status === 'PENDING_REVIEW').length > 0 ? 'text-amber-800' : 'text-emerald-800'
              }`}>
                {appointmentCandidates.filter(c => c.status === 'PENDING_REVIEW').length} borradores
              </span>
            </div>
            <Link
              href="/appointments/import"
              id="link-importar-cita"
              className="py-2.5 px-4 bg-violet-700 hover:bg-violet-800 text-white font-extrabold text-sm rounded-xl shadow-sm transition-all"
            >
              Importar una cita
            </Link>
          </div>
        </section>


      {/* ─── Seguridad de Sesión ─────────────────────────────────────────── */}
      <section className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm flex flex-col gap-4">
        <div className="flex items-center gap-3">
          <Lock className="h-5 w-5 text-slate-600" />
          <h4 className="font-extrabold text-sm text-slate-900 tracking-wide uppercase">Seguridad de Sesión</h4>
        </div>
        <hr className="border-slate-100" />

        {/* Estado actual de bloqueo */}
        {sessionLocked && (
          <div className="bg-rose-50 border border-rose-200 rounded-2xl p-3.5 flex items-start gap-2.5">
            <Lock className="h-4 w-4 text-rose-700 mt-0.5 flex-shrink-0" />
            <div className="flex-1">
              <p className="text-sm font-extrabold text-rose-800">Sesión bloqueada</p>
              <p className="text-xs font-semibold text-rose-700">
                Bloqueada a las {sessionLockedAt ? new Date(sessionLockedAt).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }) : '-'}
              </p>
            </div>
            <button
              id="btn-unlock-session"
              onClick={() => unlockSession()}
              className="py-2 px-3.5 bg-rose-700 hover:bg-rose-800 text-white font-extrabold text-xs rounded-xl transition-all"
            >
              Desbloquear
            </button>
          </div>
        )}

        {/* Bloqueo por inactividad */}
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p id="etiqueta-autolock" className="text-sm font-extrabold text-slate-900">Bloqueo por inactividad</p>
              <p className="text-xs text-slate-600 font-semibold leading-normal">Bloquea la sesión automáticamente si el usuario no interactúa.</p>
            </div>
            <button
              id="btn-toggle-autolock"
              aria-labelledby="etiqueta-autolock"
              onClick={() => setAutoLockEnabled(!autoLockEnabled)}
              className={`relative w-11 h-6 rounded-full transition-colors duration-200 flex-shrink-0 ${autoLockEnabled ? 'bg-teal-700' : 'bg-slate-200'}`}
              role="switch"
              aria-checked={autoLockEnabled}
            >
              <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform duration-200 ${autoLockEnabled ? 'translate-x-5' : 'translate-x-0.5'}`} />
            </button>
          </div>
          {autoLockEnabled && (
            <div className="flex items-center gap-2 pl-1">
              <Timer className="h-4 w-4 text-slate-600 flex-shrink-0" />
              <label htmlFor="autolock-minutes" className="text-xs font-semibold text-slate-700 flex-shrink-0">Minutos de inactividad:</label>
              <input
                id="autolock-minutes"
                type="number"
                min={1}
                max={120}
                value={autoLockMinutes}
                onChange={e => setAutoLockMinutes(Math.max(1, parseInt(e.target.value) || 15))}
                className="w-20 px-2.5 py-1.5 text-sm font-bold border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
              <span className="text-xs text-slate-700 font-semibold">min</span>
            </div>
          )}
        </div>

        <hr className="border-slate-100" />

        {/* Cierre lógico nocturno */}
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p id="etiqueta-nightlock" className="text-sm font-extrabold text-slate-900">Cierre lógico nocturno</p>
              <p className="text-xs text-slate-600 font-semibold leading-normal">Bloquea automáticamente la sesión durante una ventana horaria configurada.</p>
            </div>
            <button
              id="btn-toggle-nightlock"
              aria-labelledby="etiqueta-nightlock"
              onClick={() => setNightLockEnabled(!nightLockEnabled)}
              className={`relative w-11 h-6 rounded-full transition-colors duration-200 flex-shrink-0 ${nightLockEnabled ? 'bg-indigo-700' : 'bg-slate-200'}`}
              role="switch"
              aria-checked={nightLockEnabled}
            >
              <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform duration-200 ${nightLockEnabled ? 'translate-x-5' : 'translate-x-0.5'}`} />
            </button>
          </div>
          {nightLockEnabled && (
            <div className="flex flex-col gap-2 pl-1">
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-slate-600 flex-shrink-0" />
                <label htmlFor="nightlock-start" className="text-xs font-semibold text-slate-700 w-24 flex-shrink-0">Inicio bloqueo:</label>
                <input
                  id="nightlock-start"
                  type="time"
                  value={nightLockStart}
                  onChange={e => setNightLockStart(e.target.value)}
                  className="px-2.5 py-1.5 text-sm font-bold border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-slate-600 flex-shrink-0" />
                <label htmlFor="nightlock-end" className="text-xs font-semibold text-slate-700 w-24 flex-shrink-0">Fin bloqueo:</label>
                <input
                  id="nightlock-end"
                  type="time"
                  value={nightLockEnd}
                  onChange={e => setNightLockEnd(e.target.value)}
                  className="px-2.5 py-1.5 text-sm font-bold border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <p className="text-xs text-indigo-800 font-semibold pl-6">
                La sesión se bloqueará automáticamente entre las {nightLockStart} y las {nightLockEnd}.
              </p>
            </div>
          )}
        </div>
      </section>


      {/* Instalar la aplicación */}
      <section className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm flex items-start gap-3.5">
        <div aria-hidden="true" className="p-2.5 bg-teal-50 text-teal-700 rounded-xl shrink-0">
          <ShieldCheck className="h-5 w-5" />
        </div>
        <div>
          <h4 className="text-sm font-extrabold text-slate-900 leading-tight mb-1">Instálala en tu celular o computador</h4>
          <p className="text-xs text-slate-700 font-semibold leading-relaxed">
            En el menú del navegador, elige <strong>«Instalar aplicación»</strong> o <strong>«Agregar a la pantalla de inicio»</strong>.
            El expediente vive en la hoja de tu familia, así que entras desde cualquier dispositivo y ves lo mismo.
          </p>
        </div>
      </section>

      {/* Herramientas avanzadas: plegadas, para que Ajustes sea sencillo para
          cualquier familiar. Nada de aquí hace falta en el uso diario. */}
      <details id="herramientas-avanzadas" className="group bg-white rounded-3xl border border-slate-100 shadow-sm">
        <summary className="cursor-pointer list-none p-5 flex items-center justify-between gap-3 rounded-3xl focus-visible:outline-2 focus-visible:outline-teal-600">
          <span className="flex items-center gap-3">
            <Database aria-hidden="true" className="h-5 w-5 text-slate-600" />
            <span>
              <span className="block text-sm font-extrabold text-slate-900">Herramientas avanzadas</span>
              <span className="block text-xs text-slate-600 font-semibold mt-0.5">Diagnóstico, copias de seguridad y datos de este dispositivo</span>
            </span>
          </span>
          <ChevronDown aria-hidden="true" className="h-4.5 w-4.5 text-slate-500 transition-transform group-open:rotate-180" />
        </summary>

        <div className="flex flex-col gap-5 px-5 pb-5">
          {user.provider === 'google' && (
            <>
          {/* Ficha Nueva: Diagnóstico de Datos e Integridad */}
          <section className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm flex flex-col gap-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-teal-50 text-teal-700 rounded-xl">
                  <Database className="h-5 w-5" />
                </div>
                <div>
                  <h4 className="font-extrabold text-sm text-slate-900 tracking-tight">Diagnóstico y Salud de Datos</h4>
                  <p className="text-xs text-slate-600 font-semibold">Cuántos registros tiene este dispositivo y si son coherentes entre sí.</p>
                </div>
              </div>
              
              {integrityReport ? (
                <span className={`text-xs font-black px-3 py-1 rounded-full border uppercase leading-none ${
                  integrityReport.status === 'ok' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' :
                  integrityReport.status === 'warnings' ? 'bg-amber-50 text-amber-800 border-amber-200' :
                  'bg-rose-50 text-rose-800 border-rose-200'
                }`}>
                  Integridad: {integrityReport.status === 'ok' ? 'Correcto' :
                               integrityReport.status === 'warnings' ? 'Advertencias' : 'Errores'}
                </span>
              ) : (
                <span className="text-xs font-bold px-3 py-1 rounded-full bg-slate-50 text-slate-700 border border-slate-200 uppercase leading-none">
                  Sin verificar
                </span>
              )}
            </div>

            <hr className="border-slate-100" />

            {/* Grid de Cantidades */}
            <div>
              <span className="text-xs font-black text-slate-700 uppercase tracking-wide block mb-3">Registros en memoria local</span>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200/60 flex flex-col justify-between">
                  <span className="text-xs font-bold text-slate-600 uppercase leading-none mb-1">Miembros</span>
                  <div className="mt-1 flex items-baseline gap-1.5 flex-wrap">
                    <span className="text-lg font-black text-slate-900 leading-none">{totalMembers}</span>
                    <span className="text-xs font-semibold text-slate-600 leading-none">({activeMembers} act / {inactiveMembers} inact)</span>
                  </div>
                </div>

                <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200/60 flex flex-col justify-between">
                  <span className="text-xs font-bold text-slate-600 uppercase leading-none mb-1">Citas médicas</span>
                  <span className="text-lg font-black text-slate-900 leading-none mt-1">{totalAppointments}</span>
                </div>

                <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200/60 flex flex-col justify-between">
                  <span className="text-xs font-bold text-slate-600 uppercase leading-none mb-1">Documentos clínicos</span>
                  <span className="text-lg font-black text-slate-900 leading-none mt-1">{totalDocs}</span>
                </div>

                <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200/60 flex flex-col justify-between">
                  <span className="text-xs font-bold text-slate-600 uppercase leading-none mb-1">Órdenes Médicas</span>
                  <span className="text-lg font-black text-slate-900 leading-none mt-1">{totalOrders}</span>
                </div>

                <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200/60 flex flex-col justify-between">
                  <span className="text-xs font-bold text-slate-600 uppercase leading-none mb-1">Medicamentos</span>
                  <span className="text-lg font-black text-slate-900 leading-none mt-1">{totalMeds}</span>
                </div>

                <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200/60 flex flex-col justify-between">
                  <span className="text-xs font-bold text-slate-600 uppercase leading-none mb-1">Tomas pendientes hoy</span>
                  <span className={`text-lg font-black leading-none mt-1 ${pendingDoses > 0 ? 'text-teal-700' : 'text-slate-900'}`}>{pendingDoses}</span>
                </div>
              </div>
            </div>

            {/* Ejecución de Validación de Integridad */}
            <div className="flex flex-col gap-3 pt-1">
              <button
                id="btn-validate-integrity"
                onClick={() => {
                  setIsCheckingIntegrity(true);
                  setTimeout(() => {
                    const result = validateDataIntegrity();
                    setIntegrityReport(result);
                    setIsCheckingIntegrity(false);
                  }, 600);
                }}
                disabled={isCheckingIntegrity}
                className="w-full h-11 bg-teal-700 hover:bg-teal-800 active:bg-teal-900 text-white font-extrabold text-sm rounded-xl flex items-center justify-center gap-2 transition-colors shadow-sm disabled:opacity-75"
              >
                {isCheckingIntegrity ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Validando consistencia de datos...</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="h-4 w-4" />
                    <span>Validar Integridad de Datos</span>
                  </>
                )}
              </button>

              {/* Resultados de la validación */}
              {integrityReport && (
                <div className={`p-4 rounded-2xl border flex flex-col gap-2 font-semibold text-xs ${
                  integrityReport.status === 'ok' ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900' :
                  integrityReport.status === 'warnings' ? 'bg-amber-50/70 border-amber-200 text-amber-900' :
                  'bg-rose-50/70 border-rose-200 text-rose-900'
                }`}>
                  <div className="flex items-center gap-2">
                    {integrityReport.status === 'ok' ? (
                      <CheckCircle2 className="h-4.5 w-4.5 text-emerald-700 flex-shrink-0" />
                    ) : (
                      <AlertCircle className="h-4.5 w-4.5 text-amber-700 flex-shrink-0" />
                    )}
                    <span className="font-bold text-sm block">
                      {integrityReport.status === 'ok' && '¡Excelente! No se encontraron problemas de consistencia en tus datos.'}
                      {integrityReport.status === 'warnings' && 'Sugerencias de integridad encontradas (Advertencias)'}
                      {integrityReport.status === 'errors' && 'Conflictos críticos detectados (Errores)'}
                    </span>
                  </div>
                  
                  {integrityReport.errors.length > 0 && (
                    <div className="mt-1 flex flex-col gap-1">
                      <span className="font-bold text-xs uppercase text-rose-800">Errores:</span>
                      <ul className="list-disc pl-4 space-y-1 text-rose-800 text-xs">
                        {integrityReport.errors.map((err: string, idx: number) => (
                          <li key={idx}>{err}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {integrityReport.warnings.length > 0 && (
                    <div className="mt-1 flex flex-col gap-1">
                      <span className="font-bold text-xs uppercase text-amber-800">Advertencias:</span>
                      <ul className="list-disc pl-4 space-y-1 text-amber-800 text-xs">
                        {integrityReport.warnings.map((warn: string, idx: number) => (
                          <li key={idx}>{warn}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  
                  <div className="text-xs text-slate-600 font-bold border-t border-slate-200 pt-2 mt-1">
                    Verificado el: {new Date(integrityReport.checkedAt).toLocaleString('es-CO')}
                  </div>
                </div>
              )}
            </div>
          </section>


            </>
          )}

          <section className="flex flex-col gap-3 border-t border-slate-100 pt-5">
        {/* Backup JSON */}
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-indigo-50 text-indigo-700 rounded-xl">
              <Download className="h-4.5 w-4.5" />
            </div>
            <div>
              <h5 className="text-sm font-extrabold text-slate-900 leading-tight">Copia de Seguridad</h5>
              <p className="text-xs text-slate-600 font-semibold leading-snug mt-0.5">Exporta o importa el expediente clínico familiar en JSON</p>
            </div>
          </div>
          
          <input
            type="file"
            id="import-backup-file-input"
            aria-label="Archivo de copia de seguridad"
            accept=".json"
            onChange={handleImportFileChange}
            className="hidden"
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-1">
            <button
              onClick={exportState}
              className="h-11 bg-indigo-50 hover:bg-indigo-100 active:bg-indigo-200 text-indigo-800 font-extrabold text-sm rounded-xl flex items-center justify-center gap-2 transition-colors border border-indigo-200 shadow-sm"
            >
              <Download className="h-4 w-4" />
              <span>Exportar Copia (.json)</span>
            </button>

            <button
              onClick={() => {
                document.getElementById('import-backup-file-input')?.click();
              }}
              className="h-11 bg-white hover:bg-slate-50 text-indigo-800 font-extrabold text-sm rounded-xl flex items-center justify-center gap-2 transition-colors border border-indigo-200 shadow-sm"
            >
              <Download className="h-4 w-4 rotate-180" />
              <span>Importar Copia (.json)</span>
            </button>
          </div>
        </div>

          </section>

          <section className="flex flex-col gap-3 border-t border-slate-100 pt-5">
            <h4 className="text-sm font-extrabold text-slate-900">Retención de citas antiguas</h4>
        <div className="flex flex-col gap-3">
          <div className="flex items-start gap-3">
            <div className="p-2 bg-rose-50 text-rose-700 rounded-xl shrink-0 mt-0.5">
              <Clock className="h-4.5 w-4.5" />
            </div>
            <div>
              <h5 className="text-sm font-extrabold text-slate-900 leading-tight">Políticas de Depuración de Citas</h5>
              <div className="text-xs text-slate-600 font-semibold leading-normal mt-1 space-y-1">
                <p>• Citas completadas: Depuradas 2 años después de finalizar.</p>
                <p>• Citas no completadas: Depuradas 1 año después del agendamiento.</p>
              </div>
            </div>
          </div>

          {/* Metrics list */}
          <div className="grid grid-cols-3 gap-2.5 mt-1">
            <div className="bg-slate-50 p-3 rounded-xl border border-slate-200/60 text-center flex flex-col gap-0.5">
              <span className="text-xs font-extrabold text-slate-600 uppercase leading-none">Citas Activas</span>
              <strong className="text-base font-black text-slate-800 leading-none mt-1">{activeApptsCount}</strong>
            </div>
            <div className="bg-slate-50 p-3 rounded-xl border border-slate-200/60 text-center flex flex-col gap-0.5">
              <span className="text-xs font-extrabold text-slate-600 uppercase leading-none">Depuradas</span>
              <strong className="text-base font-black text-slate-800 leading-none mt-1">{purgedApptsCount}</strong>
            </div>
            <div className="bg-slate-50 p-3 rounded-xl border border-slate-200/60 text-center flex flex-col gap-0.5">
              <span className="text-xs font-extrabold text-slate-600 uppercase leading-none">Elegibles</span>
              <strong className={`text-base font-black leading-none mt-1 ${eligibleCount > 0 ? 'text-amber-800' : 'text-slate-800'}`}>{eligibleCount}</strong>
            </div>
          </div>

          <p className="text-xs font-semibold leading-relaxed text-amber-900 bg-amber-50 p-3 rounded-xl border border-amber-200">
            <span>⚠ Advertencia: La depuración de citas realiza un borrado lógico ocultando los registros del expediente. Los eventos en tu Google Calendar y archivos asociados en Drive <strong>no</strong> se borrarán. Te recomendamos exportar a JSON antes de depurar.</span>
          </p>

          <button
            onClick={() => {
              runAppointmentRetentionCleanup();
              avisar('Limpieza de citas ejecutada.');
            }}
            className="w-full h-11 bg-rose-700 hover:bg-rose-800 active:bg-rose-900 text-white font-extrabold text-sm rounded-xl flex items-center justify-center gap-2 transition-colors shadow-sm"
          >
            <span>Ejecutar limpieza de historial</span>
          </button>
        </div>
          </section>

          <section className="flex flex-col gap-3 border-t border-slate-100 pt-5">
        {/* Database state tools */}
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-slate-100 text-slate-700 rounded-xl">
              <Database className="h-4.5 w-4.5" />
            </div>
            <div>
              <h5 className="text-sm font-extrabold text-slate-900 leading-tight">Almacenamiento Local</h5>
              <p className="text-xs text-slate-600 font-semibold leading-snug mt-0.5">Lo que guarda este navegador. La hoja de la familia no se toca.</p>
            </div>
          </div>
          
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 mt-1">
            {user?.provider === 'mock' ? (
              <>
                <button
                  onClick={async () => {
                    const aceptado = await confirmar({
                      titulo: 'Restaurar la demostración',
                      descripcion: 'Los cambios que hayas hecho en el modo demostración se perderán y volverá la base original de ejemplo.',
                      etiquetaConfirmar: 'Restaurar demostración',
                      tono: 'peligro',
                    });
                    if (!aceptado) return;
                    restoreDemoData();
                    avisar('Base de demostración restaurada.');
                  }}
                  className="h-10 bg-amber-50 hover:bg-amber-100 active:bg-amber-200 text-amber-700 font-extrabold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-colors border border-amber-100"
                >
                  <RotateCcw className="h-4 w-4" />
                  <span>Restaurar Demo</span>
                </button>
                
                <button
                  onClick={async () => {
                    const aceptado = await confirmar({
                      titulo: 'Eliminar los datos de demostración',
                      descripcion: 'Se borrarán de este navegador todos los datos de la demostración y se cerrará la sesión.',
                      etiquetaConfirmar: 'Eliminar datos demo',
                      tono: 'peligro',
                    });
                    if (!aceptado) return;
                    clearDemoData();
                    clearAllData();
                    avisar('Datos de demostración eliminados de este navegador.');
                    router.push('/login');
                  }}
                  className="h-10 bg-rose-50 hover:bg-rose-100 active:bg-rose-200 text-rose-700 font-extrabold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-colors border border-rose-100"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>Limpiar Datos Demo</span>
                </button>
              </>
            ) : (
              <>
                <button
                  onClick={async () => {
                    const aceptado = await confirmar({
                      titulo: 'Reiniciar la cuenta en este navegador',
                      descripcion: 'Se borrarán los datos locales de esta cuenta en este navegador. Lo que está en la hoja de la familia no se toca.',
                      etiquetaConfirmar: 'Reiniciar cuenta',
                      tono: 'peligro',
                    });
                    if (!aceptado) return;
                    clearAllData();
                    avisar('Datos locales de la cuenta reiniciados.');
                    router.push('/login');
                  }}
                  className="h-10 bg-rose-50 hover:bg-rose-100 active:bg-rose-200 text-rose-700 font-extrabold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-colors border border-rose-100"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>Reiniciar Cuenta Actual</span>
                </button>

                <button
                  onClick={async () => {
                    const aceptado = await confirmar({
                      titulo: 'Eliminar los datos de demostración',
                      descripcion: 'Se borrarán de este navegador los datos de la demostración. Tus datos reales no se tocan.',
                      etiquetaConfirmar: 'Eliminar datos demo',
                      tono: 'peligro',
                    });
                    if (!aceptado) return;
                    clearDemoData();
                    avisar('Datos de demostración eliminados de este navegador.');
                  }}
                  className="h-10 bg-slate-50 hover:bg-slate-100 active:bg-slate-200 text-slate-700 font-extrabold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-colors border border-slate-100"
                >
                  <RotateCcw className="h-4 w-4" />
                  <span>Limpiar Datos Demo</span>
                </button>
              </>
            )}
          </div>
        </div>
          </section>

          {/* El simulador de roles es una herramienta de pruebas: con una hoja
              real, quién puede qué lo decide ACCESO, no este selector. */}
          {origenDatos === 'DEMO' && (
            <section className="flex flex-col gap-3 border-t border-slate-100 pt-5">
              <h4 className="text-sm font-extrabold text-slate-900">Simulador de roles (demostración)</h4>
        <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 flex flex-col gap-3.5 font-semibold text-xs text-slate-700">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="simulador-rol" className="text-xs font-extrabold text-slate-700 uppercase">Rol del portal actual</label>
            <select
              id="simulador-rol"
              value={simulatedRole || 'FAMILY_ADMIN'}
              onChange={(e) => {
                const val = e.target.value;
                setSimulatedRole(val === 'FAMILY_ADMIN' ? null : val as any);
                avisar(`Rol simulado cambiado a: ${val}.`);
              }}
              className="h-11 px-3 bg-white border border-slate-200 focus:border-teal-500 rounded-xl text-sm font-semibold text-slate-900 outline-none"
            >
              <option value="FAMILY_ADMIN">Administrador Familiar (Completo)</option>
              <option value="MEMBER_SELF">Miembro Familiar Propio (MEMBER_SELF)</option>
              <option value="VIEWER">Visualizador (Viewer)</option>
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="ajustes-correo-de-simulacion" className="text-xs font-extrabold text-slate-700 uppercase">Correo de simulación</label>
            <div className="flex gap-2">
              <input
                id="ajustes-correo-de-simulacion"
                type="email"
                defaultValue={simulatedEmail || ''}
                placeholder="Escribe el email del miembro habilitado..."
                onBlur={(e) => {
                  const val = e.target.value;
                  setSimulatedEmail(val.trim() || null);
                }}
                className="flex-1 h-11 px-3 bg-white border border-slate-200 focus:border-teal-500 rounded-xl text-sm font-semibold text-slate-900 outline-none"
              />
              <button
                type="button"
                onClick={() => avisar('Correo de simulación establecido.')}
                className="h-11 px-4 bg-teal-700 hover:bg-teal-800 active:bg-teal-900 text-white font-extrabold text-sm rounded-xl transition-colors shrink-0"
              >
                Aplicar
              </button>
            </div>
            <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
              Si el correo coincide con un miembro activo que tiene habilitado el acceso, la app limitará su vista y permisos automáticamente al guardar los cambios o recargar la pestaña.
            </p>
          </div>
        </div>
            </section>
          )}
        </div>
      </details>

      {/* Privacidad */}
      <section className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm flex flex-col gap-3">
        <button
          type="button"
          onClick={() => setShowLegal(!showLegal)}
          aria-expanded={showLegal}
          className="flex items-center justify-between w-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 rounded-xl"
        >
          <div className="flex items-center gap-3 text-slate-900">
            <ShieldCheck aria-hidden="true" className="h-5 w-5 text-slate-600" />
            <span className="text-sm font-extrabold">Privacidad y aviso médico</span>
          </div>
          {showLegal ? <ChevronUp aria-hidden="true" className="h-4.5 w-4.5 text-slate-600" /> : <ChevronDown aria-hidden="true" className="h-4.5 w-4.5 text-slate-600" />}
        </button>

        {showLegal && (
          <div className="flex flex-col gap-3 mt-2 text-xs text-slate-700 leading-relaxed font-semibold">
            <p>
              Todo el expediente vive en <strong>la hoja de Google de tu familia</strong>, en la cuenta del titular. No hay
              servidores de terceros: la aplicación habla directamente con el Apps Script de esa hoja.
            </p>
            <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200 flex flex-col gap-2 text-xs text-slate-700">
              <p>
                <strong>• Google Sheets:</strong> es la base de datos. Cada cambio se añade como una fila nueva; nada se borra, las bajas son lógicas.
              </p>
              <p>
                <strong>• Google Drive:</strong> guarda los archivos (fotos o PDF) de los documentos clínicos.
              </p>
              <p>
                <strong>• Gmail:</strong> la aplicación <strong>no pide acceso a tu correo</strong>. Para registrar una cita pegas el texto o adjuntas el documento, y se analiza en tu dispositivo.
              </p>
              <p>
                <strong>• Sesión:</strong> se mantiene con un ticket que firma tu propia hoja y que <strong>no contiene tu correo ni tu nombre</strong>. Dura 30 días y se renueva solo; cerrar sesión lo borra de este dispositivo, y quitar a alguien de los accesos lo deja fuera al instante.
              </p>
            </div>
            <p className="italic text-rose-800 border-t border-slate-100 pt-2 mt-1">
              Aviso médico: la información y los recordatorios de esta aplicación son organizativos. No reemplazan el diagnóstico, el tratamiento ni las prescripciones de un profesional de la salud.
            </p>
          </div>
        )}
      </section>

      {/* Bloque H · el cierre pasa por el diálogo: con cambios sin enviar,
          avisa antes de nada. Llamar a signOut() directamente lo saltaba. */}
      <button
        type="button"
        onClick={() => solicitarCierreDeSesion()}
        className="w-full py-3.5 bg-rose-700 hover:bg-rose-800 active:bg-rose-900 text-white font-extrabold rounded-2xl flex flex-col items-center justify-center shadow-md shadow-rose-700/10 transition-colors duration-200"
      >
        <span className="flex items-center gap-2 text-sm">
          <LogOut aria-hidden="true" className="h-5 w-5" />
          <span>Cerrar sesión</span>
        </span>
        <span className="text-xs font-semibold text-white mt-0.5">
          {' '}y borrar datos de este dispositivo. Lo que está en la hoja no se toca.
        </span>
      </button>

      {/* A6-F3 · Rechazo de importación cruzada, accesible y sin exponer contenido */}
      <ConfirmDialog
        abierto={rechazoImportacion !== null}
        titulo={rechazoImportacion?.titulo ?? ''}
        descripcion={rechazoImportacion?.descripcion ?? ''}
        opciones={[
          {
            id: 'entendido',
            etiqueta: 'Entendido',
            tono: 'primario',
            focoInicial: true,
            onSelect: () => setRechazoImportacion(null),
          },
        ]}
        onCerrar={() => setRechazoImportacion(null)}
      />

    </div>
  );
}
