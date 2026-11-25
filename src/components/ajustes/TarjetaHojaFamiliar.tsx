'use client';

/**
 * Gestión de expedientes familiares conectados (`pate:grupos:v2`) — Fase 3
 * ════════════════════════════════════════════════════════════════════════════
 *
 * Permite consultar los grupos familiares registrados para la cuenta activa en
 * este navegador, alternar entre ellos, conectar un nuevo expediente (sin pisar
 * los anteriores) y copiar el enlace permanente de reconexión (`?hoja=…`) para
 * abrir el expediente en otro teléfono o computador donde ya se figure como
 * usuario activo en `ACCESO`.
 */

import React, { useEffect, useId, useState } from 'react';
import { sesionBackend, sesionDeLaAplicacion } from '@/lib/identidad';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  ExternalLink,
  Link2,
  Loader2,
  Plus,
  Smartphone,
  Trash2,
} from 'lucide-react';
import { useAviso } from '@/context/Avisos';
import { enlaceReconexionDispositivo, hojaDelEnlace } from '@/lib/invitacionEntrante';
import { useApp } from '@/context/AppContext';
import { MENSAJES_REGISTRO } from '@/lib/registroBackend';
import { abrirHojaEnPestana } from '@/lib/abrirHoja';

function extraerUrlBackendDeEntrada(entrada: string): string {
  const limpio = entrada.trim();
  if (!limpio) return '';
  try {
    if (limpio.includes('?hoja=') || limpio.includes('&hoja=')) {
      const u = new URL(limpio);
      const extraida = hojaDelEnlace(u.search);
      if (extraida) return extraida;
    }
  } catch {
    /* si no es URL completa, se prueba como /exec directa */
  }
  return limpio;
}

export default function TarjetaHojaFamiliar() {
  const {
    hojaRegistrada,
    registrarHojaFamiliar,
    gruposFamiliares,
    grupoActivo,
    cambiarFamiliaActiva,
    retirarGrupoFamiliar,
    urlDeLaHojaFamiliar,
    pendingSyncCount,
    sinAcceso,
    capacidades,
  } = useApp();
  const idCampo = useId();
  const idAlias = useId();
  const idAyuda = useId();

  const [url, setUrl] = useState('');
  const [alias, setAlias] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hecho, setHecho] = useState(false);
  const [abriendo, setAbriendo] = useState(false);
  const [errorAbrir, setErrorAbrir] = useState<string | null>(null);
  const [agregandoOtro, setAgregandoOtro] = useState(false);

  const conectada = hojaRegistrada && !sinAcceso;
  const formularioVisible = !conectada || agregandoOtro || error !== null;

  useEffect(() => sesionDeLaAplicacion.alRecibir(() => setErrorAbrir(null)), []);

  const avisar = useAviso();

  const copiarEnlaceReconexion = async () => {
    const urlActual = sesionBackend().url();
    if (!urlActual) return;
    const enlace = enlaceReconexionDispositivo(window.location.origin, urlActual);
    if (!enlace) return;
    try {
      await navigator.clipboard.writeText(enlace);
      avisar(
        'Enlace copiado. Ábrelo en tu otro teléfono o computador e inicia sesión con tu misma cuenta de Google.',
      );
    } catch {
      avisar(`No se pudo copiar automáticamente. Este es el enlace: ${enlace}`);
    }
  };

  const abrirHoja = async () => {
    setAbriendo(true);
    setErrorAbrir(null);
    try {
      setErrorAbrir(await abrirHojaEnPestana(urlDeLaHojaFamiliar));
    } finally {
      setAbriendo(false);
    }
  };

  const comprobar = async (evento: React.FormEvent) => {
    evento.preventDefault();
    setOcupado(true);
    setError(null);
    setHecho(false);
    try {
      const urlObjetivo = extraerUrlBackendDeEntrada(url);
      const resultado = await registrarHojaFamiliar(urlObjetivo, alias.trim() || undefined);
      if (resultado.ok) {
        setHecho(true);
        setUrl('');
        setAlias('');
        setAgregandoOtro(false);
      } else {
        setError(MENSAJES_REGISTRO[resultado.motivo]);
      }
    } finally {
      setOcupado(false);
    }
  };

  return (
    <section
      id="hoja-familiar"
      aria-labelledby={`${idCampo}-titulo`}
      className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm flex flex-col gap-4 scroll-mt-4"
    >
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-teal-50 text-teal-700 border border-teal-100">
          <Link2 className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="flex-1">
          <h3 id={`${idCampo}-titulo`} className="text-base font-extrabold text-slate-900">
            Expedientes familiares conectados
          </h3>
          <p className="text-sm text-slate-600 font-semibold mt-0.5 leading-relaxed">
            {sinAcceso
              ? 'Tu cuenta no figura como activa en el expediente seleccionado. Conecta otro expediente o pide una invitación vigente.'
              : hojaRegistrada
                ? `Conectado actualmente a «${grupoActivo?.aliasFamilia ?? 'Mi familia'}».`
                : 'Este navegador todavía no tiene ningún expediente familiar conectado para tu cuenta.'}
          </p>
        </div>
        {sinAcceso && (
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-extrabold text-amber-900 border border-amber-200">
            Sin acceso
          </span>
        )}
        {conectada && (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-extrabold text-emerald-800 border border-emerald-200">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            Conectada
          </span>
        )}
      </div>

      {/* Fase 5 · Aviso amable no bloqueante para hojas con versión compatible anterior */}
      {conectada && grupoActivo?.requiereActualizacion && (
        <div
          role="note"
          aria-label="Actualización recomendada del script de tu hoja familiar"
          className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-950 flex flex-col gap-2"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-5 w-5 shrink-0 text-amber-700 mt-0.5" aria-hidden="true" />
            <div className="flex-1">
              <p className="text-sm font-extrabold">
                Hay una mejora disponible para tu hoja familiar (versión compatible{' '}
                {grupoActivo.versionBackend ?? 'anterior'})
              </p>
              <p className="mt-1 text-xs font-semibold leading-relaxed text-amber-900">
                Tu expediente sigue funcionando con normalidad. Cuando tengas 2 minutos, actualiza{' '}
                <code>Pate.gs</code> para activar respaldos semanales automáticos y enlaces rápidos por WhatsApp —{' '}
                <strong>no pierdes datos ni cambia tu dirección /exec</strong>:
              </p>
            </div>
          </div>
          <ol className="list-decimal pl-6 text-xs font-bold leading-relaxed text-amber-950 flex flex-col gap-1">
            <li>
              Abre tu hoja y entra al menú <strong>Extensiones ▸ Apps Script</strong>.
            </li>
            <li>
              Pega el código actualizado de <code>Pate.gs</code> y pulsa <strong>Guardar</strong>.
            </li>
            <li>
              Pulsa <strong>Implementar ▸ Administrar implementaciones ▸ Editar (✏️) ▸ Versión: Nueva versión ▸ Implementar</strong>.
            </li>
          </ol>
        </div>
      )}

      {/* Lista de grupos registrados en este navegador para la cuenta activa */}
      {gruposFamiliares.length > 0 && (
        <ul className="flex flex-col gap-2" aria-label="Expedientes registrados en este navegador">
          {gruposFamiliares.map((g) => (
            <li
              key={g.idGrupo}
              className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border p-3.5 text-sm ${
                g.activo
                  ? 'border-teal-200 bg-teal-50/50 text-slate-900'
                  : 'border-slate-200 bg-slate-50 text-slate-800'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0 flex-wrap">
                <span className="font-extrabold truncate">{g.aliasFamilia}</span>
                {g.activo && (
                  <span className="rounded-full bg-teal-700 px-2.5 py-0.5 text-xs font-extrabold text-white">
                    Activo
                  </span>
                )}
                {g.estado === 'REVOCADO' && (
                  <span className="rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-extrabold text-rose-900">
                    Acceso retirado
                  </span>
                )}
                {g.estado === 'SIN_ACCESO' && (
                  <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-extrabold text-amber-900">
                    Sin acceso
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                {!g.activo && (
                  <button
                    type="button"
                    onClick={() => void cambiarFamiliaActiva(g.idGrupo)}
                    className="rounded-xl border border-teal-200 bg-white px-3.5 py-2 text-xs font-extrabold text-teal-800 hover:bg-teal-50"
                  >
                    Abrir este expediente
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => retirarGrupoFamiliar(g.idGrupo)}
                  aria-label={`Quitar ${g.aliasFamilia} de este navegador`}
                  title="Quitar de este navegador"
                  className="rounded-xl p-2 text-slate-600 hover:bg-rose-50 hover:text-rose-700"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {conectada && (
        <div className="flex flex-col gap-3">
          {/* Conectar otro de mis dispositivos */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Smartphone className="h-4 w-4 text-teal-700 shrink-0 mt-1" aria-hidden="true" />
              <div>
                <p className="text-sm font-extrabold text-slate-900">Conectar otro de mis dispositivos</p>
                <p className="text-xs font-semibold text-slate-600 leading-relaxed mt-0.5">
                  Usa este enlace en otro celular o computador si tu cuenta ya tiene acceso activo a este expediente.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={copiarEnlaceReconexion}
              className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-teal-200 bg-white px-4 text-sm font-extrabold text-teal-800 hover:bg-teal-50"
            >
              <Copy className="h-4 w-4" aria-hidden="true" />
              Copiar enlace para otro dispositivo
            </button>
          </div>

          <div className="flex flex-col sm:flex-row flex-wrap gap-2">
            {capacidades.puedeAdministrarAccesos && (
              <button
                type="button"
                onClick={abrirHoja}
                disabled={abriendo}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 text-sm font-extrabold text-slate-800 hover:border-teal-600 hover:text-teal-800 disabled:opacity-60"
              >
                {abriendo ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                )}
                Abrir la hoja
                <span className="sr-only"> (se abre en otra pestaña)</span>
              </button>
            )}
            {!formularioVisible && (
              <button
                type="button"
                onClick={() => setAgregandoOtro(true)}
                aria-expanded={false}
                aria-controls={`${idCampo}-formulario`}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 text-sm font-extrabold text-slate-800 hover:border-teal-600 hover:text-teal-800"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Conectar otro expediente familiar
              </button>
            )}
          </div>
          {hecho && !formularioVisible && (
            <p role="status" className="rounded-xl bg-emerald-50 p-3 text-xs font-semibold text-emerald-900">
              Expediente conectado.{' '}
              {pendingSyncCount > 0
                ? `Quedan ${pendingSyncCount} cambio(s) por reenviar: se intentarán de nuevo solos.`
                : 'Los datos del expediente ya están sincronizados.'}
            </p>
          )}
          {errorAbrir && (
            <p role="alert" className="rounded-xl bg-red-50 p-3 text-xs font-semibold text-red-800">
              {errorAbrir}
            </p>
          )}
        </div>
      )}

      {formularioVisible && (
        <form id={`${idCampo}-formulario`} onSubmit={comprobar} className="flex flex-col gap-3 border-t border-slate-100 pt-3">
          <div className="flex flex-col gap-1">
            <label htmlFor={idAlias} className="text-xs font-extrabold text-slate-800">
              Nombre para reconocer este expediente (opcional)
            </label>
            <input
              id={idAlias}
              type="text"
              maxLength={60}
              value={alias}
              onChange={(e) => setAlias(e.target.value)}
              placeholder="Ej. Familia Nuclear o Abuelos Maternos"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-semibold text-slate-900 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/20"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor={idCampo} className="text-xs font-extrabold text-slate-800">
              {conectada ? 'Enlace o dirección /exec del otro expediente' : 'Enlace de conexión o dirección del despliegue (/exec)'}
            </label>
            <input
              id={idCampo}
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              required
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://script.google.com/macros/s/…/exec"
              aria-describedby={idAyuda}
              aria-invalid={error ? true : undefined}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-semibold text-slate-900 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/20"
            />
          </div>
          <p id={idAyuda} className="text-xs text-slate-600 font-semibold leading-relaxed">
            Pega el enlace «Conectar otro dispositivo» o, desde Apps Script,{' '}
            <strong>Implementar ▸ Administrar implementaciones</strong> (URL terminada en <code>/exec</code>).
          </p>

          {error && (
            <p role="alert" className="rounded-xl bg-red-50 p-3 text-xs font-semibold text-red-800">
              {error}
            </p>
          )}
          {hecho && (
            <p role="status" className="rounded-xl bg-emerald-50 p-3 text-xs font-semibold text-emerald-900">
              Expediente registrado.
            </p>
          )}

          <button
            type="submit"
            disabled={ocupado || url.trim().length === 0}
            className="mt-1 inline-flex h-11 items-center justify-center gap-2 rounded-2xl bg-teal-700 px-4 text-sm font-extrabold text-white hover:bg-teal-800 disabled:opacity-60"
          >
            {ocupado && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {ocupado ? 'Comprobando…' : 'Comprobar y conectar'}
          </button>
          {conectada && (
            <button
              type="button"
              onClick={() => {
                setAgregandoOtro(false);
                setError(null);
                setUrl('');
                setAlias('');
              }}
              className="inline-flex h-11 items-center justify-center rounded-2xl px-4 text-sm font-bold text-slate-700 hover:text-slate-900 hover:bg-slate-50"
            >
              Cancelar
            </button>
          )}
        </form>
      )}
    </section>
  );
}
