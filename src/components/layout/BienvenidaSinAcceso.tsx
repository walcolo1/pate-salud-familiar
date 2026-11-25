'use client';

/**
 * Pantalla accionable para cuentas sin grupo conectado o sin acceso (Bloque M + Fase 3).
 *
 * Ofrece los dos caminos reales y autosuficientes:
 *   1. Conectar con un enlace de invitación (`?t=…&backend=…`), un enlace de
 *      reconexión de dispositivo (`?hoja=…`) o una dirección `/exec`.
 *   2. Crear el expediente soberano de su propia familia (`/crear-expediente`).
 */

import React, { useId, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FileSpreadsheet, Link2, Loader2, LogOut, Trash2, Users } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { hojaDelEnlace, leerParametros } from '@/lib/invitacionEntrante';
import { MENSAJES_REGISTRO } from '@/lib/registroBackend';

interface Props {
  email?: string | null;
  motivo?: 'SIN_GRUPO' | 'SIN_ACCESO';
}

function interpretarEnlacePegado(crudo: string):
  | { tipo: 'invitacion'; destino: string }
  | { tipo: 'backend'; urlBackend: string } {
  const texto = crudo.trim();
  try {
    const u = new URL(texto);
    const inv = leerParametros(u.searchParams);
    if (inv.ok) {
      return {
        tipo: 'invitacion',
        destino: `/invitacion?t=${encodeURIComponent(inv.token)}&backend=${encodeURIComponent(inv.backend)}`,
      };
    }
    const hoja = hojaDelEnlace(u.search);
    if (hoja) return { tipo: 'backend', urlBackend: hoja };
  } catch {
    /* si no es URL completa con parámetros, se evalúa como dirección /exec */
  }
  return { tipo: 'backend', urlBackend: texto };
}

export default function BienvenidaSinAcceso({ email, motivo = 'SIN_GRUPO' }: Props) {
  const router = useRouter();
  const {
    registrarHojaFamiliar,
    gruposFamiliares,
    grupoActivo,
    cambiarFamiliaActiva,
    retirarGrupoFamiliar,
    solicitarCierreDeSesion,
  } = useApp();
  const idEnlace = useId();
  const idAlias = useId();

  const [enlace, setEnlace] = useState('');
  const [alias, setAlias] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const otrosGruposDisponibles = gruposFamiliares.filter(
    (g) => !g.activo && g.estado !== 'REVOCADO',
  );
  const esRevocado = motivo === 'SIN_ACCESO' && grupoActivo?.estado === 'REVOCADO';

  const conectar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enlace.trim()) return;
    setError(null);

    const interpretado = interpretarEnlacePegado(enlace);
    if (interpretado.tipo === 'invitacion') {
      router.push(interpretado.destino);
      return;
    }

    setOcupado(true);
    try {
      const r = await registrarHojaFamiliar(interpretado.urlBackend, alias.trim() || undefined);
      if (!r.ok) {
        setError(MENSAJES_REGISTRO[r.motivo]);
      } else {
        setEnlace('');
        setAlias('');
      }
    } finally {
      setOcupado(false);
    }
  };

  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-8">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-black text-slate-900">
          {esRevocado
            ? 'Acceso retirado'
            : motivo === 'SIN_ACCESO'
              ? 'Esta cuenta no tiene acceso activo a este expediente'
              : 'Conecta o crea tu expediente familiar'}
        </h1>
        <p className="text-sm font-semibold text-slate-700">
          {email ? (
            <>
              Iniciaste sesión como <strong>{email}</strong>.{' '}
            </>
          ) : null}
          {esRevocado
            ? `El titular retiró tu acceso al expediente «${grupoActivo?.aliasFamilia ?? 'esta familia'}». Puedes quitarlo de tu lista o cambiar a otro expediente familiar.`
            : motivo === 'SIN_ACCESO'
              ? 'La hoja con la que intentó hablar este navegador no incluye a tu cuenta entre sus accesos activos.'
              : 'En Paté cada familia guarda su información clínica en su propia hoja de cálculo privada en Google Drive.'}
        </p>
        {motivo === 'SIN_ACCESO' && grupoActivo && (
          <div className="pt-1">
            <button
              type="button"
              onClick={() => retirarGrupoFamiliar(grupoActivo.idGrupo)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-extrabold text-rose-800 hover:bg-rose-100"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Quitar «{grupoActivo.aliasFamilia}» de mi lista</span>
            </button>
          </div>
        )}
      </header>

      {otrosGruposDisponibles.length > 0 && (
        <section
          aria-labelledby="sa-otros-grupos"
          className="flex flex-col gap-2.5 rounded-3xl border border-teal-200 bg-white p-5 shadow-sm"
        >
          <h2 id="sa-otros-grupos" className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
            <Users className="h-4 w-4 text-teal-700" aria-hidden="true" />
            Otros expedientes guardados en este navegador
          </h2>
          <div className="flex flex-wrap gap-2">
            {otrosGruposDisponibles.map((g) => (
              <button
                key={g.idGrupo}
                type="button"
                onClick={() => void cambiarFamiliaActiva(g.idGrupo)}
                className="rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2 text-xs font-extrabold text-teal-900 hover:bg-teal-100"
              >
                Cambiar a {g.aliasFamilia}
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Camino 1: Conectar con un enlace de invitación o de expediente familiar */}
      <section
        aria-labelledby="sa-conectar"
        className="flex flex-col gap-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm"
      >
        <h2 id="sa-conectar" className="flex items-center gap-2 text-base font-extrabold text-slate-900">
          <Link2 className="h-5 w-5 text-teal-700" aria-hidden="true" />
          Conectar con un enlace de invitación o de expediente familiar
        </h2>
        <p className="text-sm font-semibold text-slate-700 leading-relaxed">
          Si te compartieron acceso por correo o WhatsApp, abre ese enlace con{' '}
          <strong>la misma cuenta</strong> invitada o pégalo aquí abajo. También sirve el enlace «Conectar otro
          de mis dispositivos» o la URL <code>/exec</code> de una hoja donde ya tengas acceso.
        </p>

        <form onSubmit={conectar} className="flex flex-col gap-2.5 pt-1">
          <div className="flex flex-col gap-1">
            <label htmlFor={idEnlace} className="text-xs font-extrabold text-slate-700">
              Enlace recibido o dirección /exec
            </label>
            <input
              id={idEnlace}
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              required
              value={enlace}
              onChange={(e) => setEnlace(e.target.value)}
              placeholder="Pega aquí el enlace de invitación, ?hoja=… o …/exec"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-semibold text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-500/20"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor={idAlias} className="text-xs font-extrabold text-slate-700">
              Nombre para identificar esta familia (opcional)
            </label>
            <input
              id={idAlias}
              type="text"
              maxLength={60}
              value={alias}
              onChange={(e) => setAlias(e.target.value)}
              placeholder="Ej. Mi familia o Padres"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-500/20"
            />
          </div>

          {error && (
            <p role="alert" className="rounded-xl bg-red-50 p-3 text-xs font-semibold text-red-700">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={ocupado || enlace.trim().length === 0}
            className="inline-flex h-11 w-fit items-center justify-center gap-2 rounded-2xl border border-teal-700 bg-white px-5 text-sm font-extrabold text-teal-800 hover:bg-teal-50 disabled:opacity-60"
          >
            {ocupado && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {ocupado ? 'Conectando…' : 'Conectar expediente'}
          </button>
        </form>
      </section>

      {/* Camino 2: Crear el expediente de mi familia */}
      <section
        aria-labelledby="sa-crear"
        className="flex flex-col gap-3 rounded-3xl border border-teal-200 bg-teal-50 p-5"
      >
        <h2 id="sa-crear" className="flex items-center gap-2 text-base font-extrabold text-slate-900">
          <FileSpreadsheet className="h-5 w-5 text-teal-700" aria-hidden="true" />
          Crear el expediente de mi familia
        </h2>
        <p className="text-sm font-semibold text-slate-700">
          Tres pasos guiados en unos minutos y una sola vez. La hoja y los documentos quedan exclusivamente en tu
          propio Google Drive.
        </p>
        <Link
          href="/crear-expediente"
          className="inline-flex h-11 w-fit items-center justify-center rounded-2xl bg-teal-700 px-5 text-sm font-extrabold text-white hover:bg-teal-800"
        >
          Crear el expediente de mi familia
        </Link>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-semibold text-slate-600">
        <span>
          ¿Prefieres revisar tu cuenta o cambiar de sesión?{' '}
          <Link href="/settings#hoja-familiar" className="font-extrabold text-teal-800 underline">
            Ir a Ajustes
          </Link>
        </span>
        <button
          type="button"
          onClick={() => solicitarCierreDeSesion()}
          className="inline-flex items-center gap-1.5 font-extrabold text-slate-700 hover:text-red-700"
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          Cerrar sesión
        </button>
      </div>
    </main>
  );
}
