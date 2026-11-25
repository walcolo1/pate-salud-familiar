'use client';

/**
 * Panel completo de accesos e invitaciones familiares (Fase 4)
 * ════════════════════════════════════════════════════════════════════════════
 *
 * Exclusivo del `TITULAR` (`capacidades.puedeAdministrarAccesos`). Permite:
 *   · Invitar en lenguaje cotidiano: «Toda la familia (personas y mascotas)» (`*`),
 *     «Solo su propia ficha» (`MIEMBRO` con ficha humana, nunca mascota) o
 *     «Personas o mascotas concretas» (p. ej. paseador o veterinario).
 *   · Copiar el enlace único o enviarlo por WhatsApp / compartir nativo sin
 *     datos clínicos (cero PHI), además del correo automático desde la cuenta
 *     del titular.
 *   · Gestionar accesos tanto `PENDIENTE` como `ACTIVO` (incluidos `CUIDADOR` y
 *     `LECTOR` sin ficha humana): cambiar rol/alcance (`cambiarRol`) y revocar
 *     acceso (`revocar`) con confirmación.
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Edit3,
  Loader2,
  Mail,
  MessageCircle,
  PawPrint,
  Plus,
  Share2,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { useConfirmacion } from '@/context/Confirmacion';
import { useAviso } from '@/context/Avisos';
import { mensajeDeInvitacion } from '@/lib/mensajesInvitacion';
import {
  construirEnlaceWhatsAppInvitacion,
  construirMensajeInvitacionSinPhi,
  describirAlcanceAcceso,
  ETIQUETA_ROL_CONTRATO,
} from '@/lib/permisosUi';
import type {
  FamilyInvitation,
  FamilyRole,
  OpcionesAlcanceAcceso,
  ResultadoCreacionInvitacion,
} from '@/lib/tiposAcceso';

type ModoAlcance = 'TODA_LA_FAMILIA' | 'SOLO_PROPIA' | 'SELECCION';
type RolAsignable = Exclude<FamilyRole, 'OWNER'>;

interface EstadoFormularioAlcance {
  rol: RolAsignable;
  modo: ModoAlcance;
  pacientePropioId: string;
  seleccionIds: string[];
}

function construirAlcanceDesdeFormulario(
  estado: EstadoFormularioAlcance,
): { ok: true; alcance: OpcionesAlcanceAcceso } | { ok: false; error: string } {
  if (estado.modo === 'TODA_LA_FAMILIA') {
    if (estado.rol === 'MEMBER') {
      return {
        ok: false,
        error: 'El rol «Miembro» requiere asociar su propia ficha humana o elegir un rol familiar.',
      };
    }
    return { ok: true, alcance: { pacientes: '*', pacientePropio: '' } };
  }

  if (estado.modo === 'SOLO_PROPIA') {
    if (!estado.pacientePropioId.trim()) {
      return { ok: false, error: 'Elige la ficha humana que pertenece a esta persona.' };
    }
    return {
      ok: true,
      alcance: {
        pacientes: estado.pacientePropioId.trim(),
        pacientePropio: estado.pacientePropioId.trim(),
      },
    };
  }

  const unicos = Array.from(new Set(estado.seleccionIds.filter((id) => id.trim().length > 0)));
  if (unicos.length === 0) {
    return { ok: false, error: 'Selecciona al menos una persona o mascota.' };
  }
  const propio = estado.rol === 'MEMBER' ? estado.pacientePropioId.trim() : '';
  return {
    ok: true,
    alcance: {
      pacientes: unicos.join(','),
      pacientePropio: propio,
    },
  };
}

export default function PanelAccesosFamiliares() {
  const {
    members,
    pets,
    invitations,
    grupoActivo,
    invitarConEnlace,
    cambiarRolAcceso,
    revokeInvitation,
    refrescarInvitaciones,
    origenDatos,
  } = useApp();
  const confirmar = useConfirmacion();
  const avisar = useAviso();

  const humanosActivos = useMemo(
    () => members.filter((m) => m.status !== 'DELETED'),
    [members],
  );
  const mascotasActivas = useMemo(
    () => (pets ?? []).filter((p) => p.activo && !p.deletedAt),
    [pets],
  );
  const nombresPorId = useMemo(() => {
    const mapa = new Map<string, string>();
    for (const m of humanosActivos) mapa.set(m.id, m.fullName);
    for (const p of mascotasActivas) mapa.set(p.id, `${p.nombre} (mascota)`);
    return mapa;
  }, [humanosActivos, mascotasActivas]);

  // Formulario de nueva invitación
  const [inviteEmail, setInviteEmail] = useState('');
  const [rol, setRol] = useState<RolAsignable>('CAREGIVER');
  const [modo, setModo] = useState<ModoAlcance>('TODA_LA_FAMILIA');
  const [pacientePropioId, setPacientePropioId] = useState('');
  const [seleccionIds, setSeleccionIds] = useState<string[]>([]);
  const [enviando, setEnviando] = useState(false);
  const [errorForm, setErrorForm] = useState<string | null>(null);
  const [ultimaInvitacion, setUltimaInvitacion] = useState<ResultadoCreacionInvitacion | null>(
    null,
  );

  // Edición en línea de rol/alcance para accesos PENDIENTE o ACTIVO
  const [editandoEmail, setEditandoEmail] = useState<string | null>(null);
  const [editEstado, setEditEstado] = useState<EstadoFormularioAlcance>({
    rol: 'CAREGIVER',
    modo: 'TODA_LA_FAMILIA',
    pacientePropioId: '',
    seleccionIds: [],
  });
  const [guardandoEdicion, setGuardandoEdicion] = useState(false);
  const [revocandoId, setRevocandoId] = useState<string | null>(null);

  useEffect(() => {
    if (origenDatos !== 'REAL') return;
    void refrescarInvitaciones();
  }, [origenDatos, refrescarInvitaciones]);

  // `?invitar=<id>` desde la ficha de un familiar rellena el formulario como Miembro (su propia ficha)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const id = new URLSearchParams(window.location.search).get('invitar');
    const familiar = id ? humanosActivos.find((m) => m.id === id) : undefined;
    if (!familiar) return;
    const timer = setTimeout(() => {
      setRol('MEMBER');
      setModo('SOLO_PROPIA');
      setPacientePropioId(familiar.id);
      if (familiar.email) setInviteEmail(familiar.email);
      document.getElementById('invitaciones')?.scrollIntoView({ block: 'start' });
    }, 0);
    return () => clearTimeout(timer);
  }, [humanosActivos]);

  const alCambiarRolNuevo = (nuevoRol: RolAsignable) => {
    setRol(nuevoRol);
    if (nuevoRol === 'MEMBER') {
      setModo('SOLO_PROPIA');
    } else if (modo === 'SOLO_PROPIA') {
      setModo('TODA_LA_FAMILIA');
    }
  };

  const toggleSeleccion = (lista: string[], id: string): string[] =>
    lista.includes(id) ? lista.filter((x) => x !== id) : [...lista, id];

  const enviarInvitacion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    setErrorForm(null);

    const armado = construirAlcanceDesdeFormulario({
      rol,
      modo,
      pacientePropioId,
      seleccionIds,
    });
    if (!armado.ok) {
      setErrorForm(armado.error);
      return;
    }

    setEnviando(true);
    try {
      const resultado = await invitarConEnlace(inviteEmail.trim(), rol, armado.alcance);
      setUltimaInvitacion(resultado);
      avisar(
        resultado.correoEnviado
          ? `Invitación creada y enviada por correo a ${resultado.email}. También puedes compartir el enlace por WhatsApp.`
          : `Invitación creada para ${resultado.email}. No se pudo enviar el correo, pero ya tienes el enlace listo para WhatsApp.`,
      );
      setInviteEmail('');
      setPacientePropioId('');
      setSeleccionIds([]);
    } catch (err: unknown) {
      const msg = mensajeDeInvitacion(err);
      setErrorForm(msg);
      avisar(msg);
    } finally {
      setEnviando(false);
    }
  };

  const copiarEnlaceInvitacion = async (enlace: string) => {
    try {
      await navigator.clipboard.writeText(enlace);
      avisar('Enlace único de invitación copiado (válido por 7 días).');
    } catch {
      avisar(`No se pudo copiar automáticamente. Copia este enlace: ${enlace}`);
    }
  };

  const compartirNativo = async (enlace: string) => {
    if (typeof navigator === 'undefined' || !navigator.share) return;
    try {
      await navigator.share({
        title: 'Invitación · Paté Salud Familiar',
        text: construirMensajeInvitacionSinPhi(enlace, grupoActivo?.aliasFamilia),
      });
    } catch {
      /* cancelado por la persona */
    }
  };

  const abrirEdicionAcceso = (inv: FamilyInvitation) => {
    const rolInicial: RolAsignable = inv.role === 'OWNER' ? 'CAREGIVER' : inv.role;
    const esTotal = inv.alcanceTotal === true || inv.invitedMemberId === '*';
    const idsActuales =
      inv.assignedPatientIds && inv.assignedPatientIds.length > 0
        ? inv.assignedPatientIds
        : inv.invitedMemberId && inv.invitedMemberId !== '*'
          ? [inv.invitedMemberId]
          : [];
    const modoInicial: ModoAlcance = esTotal
      ? 'TODA_LA_FAMILIA'
      : rolInicial === 'MEMBER' && idsActuales.length <= 1
        ? 'SOLO_PROPIA'
        : 'SELECCION';
    const propioInicial =
      inv.pacientePropio ??
      (rolInicial === 'MEMBER' && humanosActivos.some((h) => h.id === idsActuales[0])
        ? idsActuales[0]
        : '');

    setEditandoEmail(inv.invitedEmail);
    setEditEstado({
      rol: rolInicial,
      modo: modoInicial,
      pacientePropioId: propioInicial,
      seleccionIds: idsActuales,
    });
  };

  const guardarCambioRol = async (emailObjetivo: string) => {
    const armado = construirAlcanceDesdeFormulario(editEstado);
    if (!armado.ok) {
      avisar(armado.error);
      return;
    }
    setGuardandoEdicion(true);
    try {
      await cambiarRolAcceso(emailObjetivo, editEstado.rol, armado.alcance);
      setEditandoEmail(null);
      avisar(`Acceso actualizado para ${emailObjetivo}. Surte efecto de inmediato.`);
    } catch (err: unknown) {
      avisar(mensajeDeInvitacion(err));
    } finally {
      setGuardandoEdicion(false);
    }
  };

  const confirmarRevocacion = async (inv: FamilyInvitation) => {
    const aceptado = await confirmar({
      titulo: inv.status === 'ACCEPTED' ? 'Revocar acceso activo' : 'Cancelar invitación',
      descripcion:
        inv.status === 'ACCEPTED'
          ? `${inv.invitedEmail} perderá de inmediato el acceso al expediente, documentos y futuras actualizaciones de esta familia.`
          : `El enlace enviado a ${inv.invitedEmail} dejará de funcionar de inmediato.`,
      etiquetaConfirmar: inv.status === 'ACCEPTED' ? 'Revocar acceso' : 'Cancelar invitación',
      tono: 'peligro',
    });
    if (!aceptado) return;

    setRevocandoId(inv.id);
    try {
      await revokeInvitation(inv.invitedEmail);
      if (editandoEmail === inv.invitedEmail) setEditandoEmail(null);
      avisar(`Acceso retirado a ${inv.invitedEmail}.`);
    } catch (err: unknown) {
      avisar(mensajeDeInvitacion(err));
    } finally {
      setRevocandoId(null);
    }
  };

  const puedeCompartirNativo =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  return (
    <section
      id="invitaciones"
      aria-labelledby="titulo-accesos-familiares"
      className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm flex flex-col gap-5 scroll-mt-4"
    >
      <div className="flex items-center gap-3">
        <div className="p-2 bg-teal-50 text-teal-700 rounded-xl">
          <Users className="h-5 w-5" aria-hidden="true" />
        </div>
        <div>
          <h4 id="titulo-accesos-familiares" className="font-extrabold text-sm text-slate-800 tracking-tight">
            Accesos e Invitaciones Familiares
          </h4>
          <p className="text-[11px] text-slate-500 font-semibold">
            Invita familiares, cuidadores o lectores por correo y WhatsApp, cambia su rol o revoca su acceso al instante.
          </p>
        </div>
      </div>

      <hr className="border-slate-100" />

      {/* Formulario de nueva invitación */}
      <form
        onSubmit={enviarInvitacion}
        className="bg-slate-50 border border-slate-200/70 p-4 rounded-2xl flex flex-col gap-4"
      >
        <span className="font-extrabold text-slate-800 text-xs block leading-none">
          Invitar a una persona
        </span>

        {errorForm && (
          <div
            role="alert"
            className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 font-semibold text-xs flex items-center gap-2"
          >
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorForm}</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="ajustes-correo-electronico"
              className="text-[10px] text-slate-600 uppercase font-black tracking-wider px-1"
            >
              Correo Gmail de quien invitas
            </label>
            <input
              id="ajustes-correo-electronico"
              type="email"
              required
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="familiar@gmail.com"
              className="h-10 px-3 bg-white border border-slate-200 focus:outline-none focus:ring-2 focus:ring-teal-500/30 focus:border-teal-600 rounded-xl text-xs font-semibold text-slate-900"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="ajustes-rol-de-acceso"
              className="text-[10px] text-slate-600 uppercase font-black tracking-wider px-1"
            >
              Qué puede hacer (rol)
            </label>
            <select
              id="ajustes-rol-de-acceso"
              required
              value={rol}
              onChange={(e) => alCambiarRolNuevo(e.target.value as RolAsignable)}
              className="h-10 px-3 bg-white border border-slate-200 focus:outline-none focus:ring-2 focus:ring-teal-500/30 focus:border-teal-600 rounded-xl text-xs font-semibold text-slate-900"
            >
              <option value="CAREGIVER">Cuidador (consulta y registra citas, vacunas y documentos)</option>
              <option value="MEMBER">Miembro (gestiona su propia ficha y mascotas a su cargo)</option>
              <option value="VIEWER">Solo lectura (modo consulta, sin editar ni borrar)</option>
            </select>
          </div>
        </div>

        {/* Selector de alcance en lenguaje cotidiano */}
        <fieldset className="flex flex-col gap-2">
          <legend className="text-[10px] text-slate-600 uppercase font-black tracking-wider px-1 mb-1">
            A quiénes puede ver
          </legend>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {rol !== 'MEMBER' && (
              <button
                type="button"
                onClick={() => setModo('TODA_LA_FAMILIA')}
                className={`rounded-xl border px-3 py-2.5 text-left text-xs font-bold transition-colors ${
                  modo === 'TODA_LA_FAMILIA'
                    ? 'border-teal-600 bg-teal-50 text-teal-900'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                Toda la familia (personas y mascotas)
              </button>
            )}
            {rol === 'MEMBER' && (
              <button
                type="button"
                onClick={() => setModo('SOLO_PROPIA')}
                className={`rounded-xl border px-3 py-2.5 text-left text-xs font-bold transition-colors ${
                  modo === 'SOLO_PROPIA'
                    ? 'border-teal-600 bg-teal-50 text-teal-900'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                Solo su propia ficha
              </button>
            )}
            <button
              type="button"
              onClick={() => setModo('SELECCION')}
              className={`rounded-xl border px-3 py-2.5 text-left text-xs font-bold transition-colors ${
                modo === 'SELECCION'
                  ? 'border-teal-600 bg-teal-50 text-teal-900'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              Personas o mascotas concretas
            </button>
          </div>
        </fieldset>

        {modo === 'SOLO_PROPIA' && (
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="ajustes-ficha-propia"
              className="text-[10px] text-slate-600 uppercase font-black tracking-wider px-1"
            >
              Ficha humana de esta persona
            </label>
            <select
              id="ajustes-ficha-propia"
              required
              value={pacientePropioId}
              onChange={(e) => setPacientePropioId(e.target.value)}
              className="h-10 px-3 bg-white border border-slate-200 focus:outline-none focus:ring-2 focus:ring-teal-500/30 rounded-xl text-xs font-semibold text-slate-900"
            >
              <option value="">-- Seleccionar integrante --</option>
              {humanosActivos.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.fullName}
                </option>
              ))}
            </select>
            <p className="text-[10px] text-slate-500 font-semibold px-1">
              Las mascotas a cargo de esta persona se incluyen automáticamente; una mascota nunca puede ser ficha propia.
            </p>
          </div>
        )}

        {modo === 'SELECCION' && (
          <div className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3">
            <p className="text-[11px] font-bold text-slate-700">
              Marca las personas y/o mascotas que podrá ver (ideal para cuidador puntual, paseador o veterinario):
            </p>
            <div className="flex flex-wrap gap-2">
              {humanosActivos.map((m) => {
                const marcado = seleccionIds.includes(m.id);
                return (
                  <label
                    key={m.id}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold ${
                      marcado
                        ? 'border-teal-600 bg-teal-50 text-teal-900'
                        : 'border-slate-200 bg-slate-50 text-slate-700'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={marcado}
                      onChange={() => setSeleccionIds((prev) => toggleSeleccion(prev, m.id))}
                      className="accent-teal-700"
                    />
                    <User className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{m.fullName}</span>
                  </label>
                );
              })}
              {mascotasActivas.map((p) => {
                const marcado = seleccionIds.includes(p.id);
                return (
                  <label
                    key={p.id}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold ${
                      marcado
                        ? 'border-teal-600 bg-teal-50 text-teal-900'
                        : 'border-slate-200 bg-slate-50 text-slate-700'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={marcado}
                      onChange={() => setSeleccionIds((prev) => toggleSeleccion(prev, p.id))}
                      className="accent-teal-700"
                    />
                    <PawPrint className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{p.nombre}</span>
                  </label>
                );
              })}
            </div>
            {rol === 'MEMBER' && humanosActivos.length > 0 && (
              <div className="mt-1 flex flex-col gap-1 border-t border-slate-100 pt-2">
                <label
                  htmlFor="ajustes-propio-opcional"
                  className="text-[10px] font-bold text-slate-600"
                >
                  Ficha propia humana (opcional para Miembro):
                </label>
                <select
                  id="ajustes-propio-opcional"
                  value={pacientePropioId}
                  onChange={(e) => setPacientePropioId(e.target.value)}
                  className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-semibold text-slate-800"
                >
                  <option value="">Ninguna ficha propia</option>
                  {humanosActivos.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.fullName}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={enviando || !inviteEmail.trim()}
            className="h-10 px-5 bg-teal-700 hover:bg-teal-800 active:bg-teal-900 disabled:bg-teal-300 text-white font-extrabold text-xs rounded-xl shadow-md transition-colors flex items-center justify-center gap-1.5 cursor-pointer border-none"
          >
            {enviando ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Generando invitación…</span>
              </>
            ) : (
              <>
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Crear y enviar invitación</span>
              </>
            )}
          </button>
        </div>
      </form>

      {/* Tarjeta con enlace único para WhatsApp + Copiar (sin PHI) */}
      {ultimaInvitacion && (
        <div
          role="status"
          className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 flex flex-col gap-3"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2">
              <Check className="h-4 w-4 text-emerald-700 mt-0.5 shrink-0" aria-hidden="true" />
              <div className="text-xs font-semibold text-emerald-900">
                <p className="font-extrabold">
                  Invitación lista para {ultimaInvitacion.email}
                </p>
                <p className="mt-0.5 text-[11px] text-emerald-800">
                  {ultimaInvitacion.correoEnviado
                    ? `También enviamos el correo desde tu cuenta (caduca en ${ultimaInvitacion.expiraEn} días, un solo uso y exclusivo para ese Gmail).`
                    : `No se pudo enviar el correo automáticamente, pero puedes compartir el enlace único directamente por WhatsApp (caduca en ${ultimaInvitacion.expiraEn} días).`}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setUltimaInvitacion(null)}
              aria-label="Cerrar aviso de invitación creada"
              className="rounded-lg p-1 text-emerald-800 hover:bg-emerald-100"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {ultimaInvitacion.enlace ? (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void copiarEnlaceInvitacion(ultimaInvitacion.enlace!)}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-3.5 text-xs font-extrabold text-emerald-900 hover:bg-emerald-100"
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Copiar enlace</span>
              </button>
              <a
                href={construirEnlaceWhatsAppInvitacion(
                  ultimaInvitacion.enlace,
                  grupoActivo?.aliasFamilia,
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 text-xs font-extrabold text-white hover:bg-emerald-800"
              >
                <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Enviar por WhatsApp</span>
              </a>
              {puedeCompartirNativo && (
                <button
                  type="button"
                  onClick={() => void compartirNativo(ultimaInvitacion.enlace!)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-3.5 text-xs font-extrabold text-emerald-900 hover:bg-emerald-100"
                >
                  <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Compartir…</span>
                </button>
              )}
            </div>
          ) : (
            <p className="text-[11px] font-semibold text-emerald-800">
              <Mail className="inline h-3.5 w-3.5 mr-1" aria-hidden="true" />
              El enlace fue enviado por correo. Actualiza el script de la hoja a la última versión de <code>Pate.gs</code> para también copiarlo aquí y enviarlo por WhatsApp.
            </p>
          )}
        </div>
      )}

      {/* Listado de accesos (PENDIENTE, ACTIVO, EXPIRADA y REVOCADA) */}
      <div className="flex flex-col gap-3">
        <span className="font-extrabold text-slate-800 text-xs tracking-wide uppercase px-1">
          Personas con acceso o invitadas ({invitations.length})
        </span>

        {invitations.length === 0 ? (
          <p className="text-xs text-slate-500 font-semibold px-1 py-1">
            Todavía no has invitado a nadie a este expediente familiar.
          </p>
        ) : (
          <div className="flex flex-col gap-2.5">
            {invitations.map((inv) => {
              const esPendiente = inv.status === 'PENDING';
              const esActivo = inv.status === 'ACCEPTED';
              const esRevocado = inv.status === 'REVOKED';
              const gestionable = esPendiente || esActivo;
              const enEdicion = editandoEmail === inv.invitedEmail;
              const descripcionAlcance = describirAlcanceAcceso(inv, nombresPorId);

              return (
                <div
                  key={inv.id}
                  className="p-4 bg-slate-50 border border-slate-200/70 rounded-2xl flex flex-col gap-3 text-xs"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex flex-col gap-1 min-w-0">
                      <span className="font-extrabold text-slate-900 truncate">
                        {inv.invitedEmail}
                      </span>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-600 font-semibold">
                        <span>
                          Rol:{' '}
                          <strong className="text-slate-800">
                            {ETIQUETA_ROL_CONTRATO[inv.role]}
                          </strong>
                        </span>
                        <span>·</span>
                        <span>
                          Alcance: <strong className="text-slate-800">{descripcionAlcance}</strong>
                        </span>
                        {inv.ultimoAcceso && (
                          <>
                            <span>·</span>
                            <span className="text-slate-500">
                              Último acceso:{' '}
                              {new Date(inv.ultimoAcceso).toLocaleDateString('es-CO')}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0 self-end sm:self-center">
                      <span
                        className={`text-[10px] font-black px-2.5 py-0.5 rounded-full uppercase border ${
                          esActivo
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : esPendiente
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : esRevocado
                                ? 'bg-rose-50 text-rose-800 border-rose-200'
                                : 'bg-slate-200 text-slate-600 border-slate-300'
                        }`}
                      >
                        {esActivo
                          ? 'Activo'
                          : esPendiente
                            ? 'Pendiente'
                            : esRevocado
                              ? 'Revocado'
                              : 'Expirada'}
                      </span>

                      {gestionable && (
                        <button
                          type="button"
                          onClick={() =>
                            enEdicion ? setEditandoEmail(null) : abrirEdicionAcceso(inv)
                          }
                          className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-extrabold text-slate-700 hover:border-teal-600 hover:text-teal-800"
                        >
                          <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{enEdicion ? 'Cerrar' : 'Cambiar rol'}</span>
                        </button>
                      )}

                      {gestionable && (
                        <button
                          type="button"
                          onClick={() => void confirmarRevocacion(inv)}
                          disabled={revocandoId === inv.id}
                          className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-white px-2.5 py-1.5 text-[11px] font-extrabold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                        >
                          {revocandoId === inv.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>Revocar</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Editor en línea de rol y alcance (`cambiarRol`) */}
                  {enEdicion && (
                    <div className="border-t border-slate-200 pt-3 flex flex-col gap-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div className="flex flex-col gap-1">
                          <label
                            htmlFor={`edit-rol-${inv.id}`}
                            className="text-[10px] font-black uppercase text-slate-600"
                          >
                            Nuevo rol
                          </label>
                          <select
                            id={`edit-rol-${inv.id}`}
                            value={editEstado.rol}
                            onChange={(e) => {
                              const r = e.target.value as RolAsignable;
                              setEditEstado((prev) => ({
                                ...prev,
                                rol: r,
                                modo:
                                  r === 'MEMBER'
                                    ? 'SOLO_PROPIA'
                                    : prev.modo === 'SOLO_PROPIA'
                                      ? 'TODA_LA_FAMILIA'
                                      : prev.modo,
                              }));
                            }}
                            className="h-9 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-bold text-slate-800"
                          >
                            <option value="CAREGIVER">Cuidador</option>
                            <option value="MEMBER">Miembro</option>
                            <option value="VIEWER">Solo lectura</option>
                          </select>
                        </div>

                        <div className="flex flex-col gap-1">
                          <label
                            htmlFor={`edit-modo-${inv.id}`}
                            className="text-[10px] font-black uppercase text-slate-600"
                          >
                            Alcance
                          </label>
                          <select
                            id={`edit-modo-${inv.id}`}
                            value={editEstado.modo}
                            onChange={(e) =>
                              setEditEstado((prev) => ({
                                ...prev,
                                modo: e.target.value as ModoAlcance,
                              }))
                            }
                            className="h-9 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-bold text-slate-800"
                          >
                            {editEstado.rol !== 'MEMBER' && (
                              <option value="TODA_LA_FAMILIA">
                                Toda la familia (personas y mascotas)
                              </option>
                            )}
                            {editEstado.rol === 'MEMBER' && (
                              <option value="SOLO_PROPIA">Solo su propia ficha</option>
                            )}
                            <option value="SELECCION">Personas o mascotas concretas</option>
                          </select>
                        </div>
                      </div>

                      {editEstado.modo === 'SOLO_PROPIA' && (
                        <select
                          aria-label="Ficha humana propia"
                          value={editEstado.pacientePropioId}
                          onChange={(e) =>
                            setEditEstado((prev) => ({
                              ...prev,
                              pacientePropioId: e.target.value,
                            }))
                          }
                          className="h-9 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-800"
                        >
                          <option value="">-- Seleccionar ficha humana --</option>
                          {humanosActivos.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.fullName}
                            </option>
                          ))}
                        </select>
                      )}

                      {editEstado.modo === 'SELECCION' && (
                        <div className="flex flex-wrap gap-1.5">
                          {humanosActivos.map((m) => {
                            const marcado = editEstado.seleccionIds.includes(m.id);
                            return (
                              <label
                                key={m.id}
                                className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold ${
                                  marcado
                                    ? 'border-teal-600 bg-teal-50 text-teal-900'
                                    : 'border-slate-200 bg-white text-slate-700'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={marcado}
                                  onChange={() =>
                                    setEditEstado((prev) => ({
                                      ...prev,
                                      seleccionIds: toggleSeleccion(prev.seleccionIds, m.id),
                                    }))
                                  }
                                  className="accent-teal-700"
                                />
                                <span>{m.fullName}</span>
                              </label>
                            );
                          })}
                          {mascotasActivas.map((p) => {
                            const marcado = editEstado.seleccionIds.includes(p.id);
                            return (
                              <label
                                key={p.id}
                                className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold ${
                                  marcado
                                    ? 'border-teal-600 bg-teal-50 text-teal-900'
                                    : 'border-slate-200 bg-white text-slate-700'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={marcado}
                                  onChange={() =>
                                    setEditEstado((prev) => ({
                                      ...prev,
                                      seleccionIds: toggleSeleccion(prev.seleccionIds, p.id),
                                    }))
                                  }
                                  className="accent-teal-700"
                                />
                                <PawPrint className="h-3 w-3" aria-hidden="true" />
                                <span>{p.nombre}</span>
                              </label>
                            );
                          })}
                        </div>
                      )}

                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditandoEmail(null)}
                          className="h-9 rounded-xl px-3 text-xs font-bold text-slate-600 hover:bg-slate-200/60"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          disabled={guardandoEdicion}
                          onClick={() => void guardarCambioRol(inv.invitedEmail)}
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-teal-700 px-4 text-xs font-extrabold text-white hover:bg-teal-800 disabled:opacity-60"
                        >
                          {guardandoEdicion && (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          )}
                          <span>Guardar cambios</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
