'use client';

/**
 * RestauradorSesion — persistencia de sesión al recargar (F5) o reabrir la app
 * ════════════════════════════════════════════════════════════════════════════
 *
 * En `localStorage` solo vive el token opaco firmado (`pate:sesion:v2`, sin
 * correos, sin `sub` y sin datos clínicos). Tras un `F5` o al cerrar y volver
 * a abrir la aplicación:
 *
 *   1. Si existe un token guardado, muestra brevemente «Verificando sesión...»
 *      y lo revalida contra `validarSesion` en el servidor antes de montar las
 *      pantallas protegidas (evitando redirecciones prematuras a `/login`).
 *   2. Si el servidor confirma la sesión, hidrata la identidad en memoria RAM
 *      y abre directamente el expediente sin volver a pedir la cuenta Google.
 *   3. Si el token venció, está corrupto o fue revocado, limpia el almacén y
 *      redirige a `/login` con un mensaje claro en español.
 *   4. Si falla la red al verificar, NO cierra la sesión ni borra el token:
 *      ofrece reintentar cuando vuelva la conexión.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Activity, RefreshCw, WifiOff } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { sesionDeLaAplicacion } from '@/lib/identidad';
import { hojaDelEnlace } from '@/lib/invitacionEntrante';
import {
  activarGrupoDeCuenta,
  agregarOActivarGrupo,
  huellaDeCuentaSincrona,
  salDeGrupos,
  type RolGrupoRegistrado,
} from '@/lib/registroGrupos';
import {
  CLAVE_AVISO_SESION,
  descartarSesionInvalida,
  inspeccionarSesionParaArranque,
  puertoTicket,
  validarSesionEnServidor,
} from '@/lib/ticketSesion';

type FaseRestauracion = 'pendiente' | 'verificando' | 'error_red' | 'lista';

const ROLES_GRUPO: readonly RolGrupoRegistrado[] = ['TITULAR', 'CUIDADOR', 'MIEMBRO', 'LECTOR'];

function esRolGrupo(valor: string | null): valor is RolGrupoRegistrado {
  return valor !== null && (ROLES_GRUPO as readonly string[]).includes(valor);
}

function guardarAvisoParaLogin(mensaje: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(CLAVE_AVISO_SESION, mensaje);
  } catch {
    /* sessionStorage no disponible */
  }
}

export default function RestauradorSesion({ children }: { children: React.ReactNode }) {
  const { user, isLoading, signIn } = useApp();
  const pathname = usePathname();
  const router = useRouter();

  const [fase, setFase] = useState<FaseRestauracion>('pendiente');
  const [mensajeRed, setMensajeRed] = useState<string | null>(null);
  const [reintentando, setReintentando] = useState(false);
  const arranqueEjecutadoRef = useRef(false);

  const rutaExcluida =
    Boolean(pathname?.startsWith('/invitacion')) ||
    Boolean(pathname?.startsWith('/crear-expediente')) ||
    Boolean(pathname?.startsWith('/onboarding'));

  const ejecutarVerificacion = useCallback(async () => {
    await Promise.resolve();
    if (typeof window === 'undefined') {
      setFase('lista');
      return;
    }

    // Un enlace explícito `/?hoja=...` gestiona su propia vinculación
    if (window.location.pathname === '/' && hojaDelEnlace(window.location.search) !== null) {
      setFase('lista');
      return;
    }

    const almacen = window.localStorage;
    const inspeccion = inspeccionarSesionParaArranque(almacen);

    if (inspeccion.estado === 'SIN_SESION') {
      setFase('lista');
      return;
    }

    if (inspeccion.estado === 'INVALIDA_LOCAL') {
      descartarSesionInvalida(almacen, inspeccion.particion);
      guardarAvisoParaLogin(inspeccion.mensaje);
      setFase('lista');
      if (window.location.pathname !== '/login') {
        router.replace('/login');
      }
      return;
    }

    setFase('verificando');
    setMensajeRed(null);

    const resultado = await validarSesionEnServidor(inspeccion.urlBackend, inspeccion.ticket);

    if (resultado.estado === 'ERROR_RED') {
      setMensajeRed(resultado.mensaje);
      setFase('error_red');
      setReintentando(false);
      return;
    }

    if (resultado.estado === 'RECHAZADA') {
      descartarSesionInvalida(almacen, inspeccion.particion);
      guardarAvisoParaLogin(resultado.mensaje);
      setReintentando(false);
      setFase('lista');
      if (window.location.pathname !== '/login') {
        router.replace('/login');
      }
      return;
    }

    // Sesión válida confirmada por el servidor: sincronizar grupo y ticket en RAM
    const subEfectivo =
      resultado.sub || `cuenta-correo:${resultado.email.trim().toLowerCase()}`;
    const sal = salDeGrupos(almacen);
    const huellaActual = huellaDeCuentaSincrona(sal, subEfectivo);

    if (!inspeccion.hCuenta || huellaActual !== inspeccion.hCuenta) {
      agregarOActivarGrupo(almacen, subEfectivo, {
        urlBackend: inspeccion.urlBackend,
        aliasFamilia: inspeccion.aliasFamilia,
        ...(esRolGrupo(resultado.rol) ? { rolUltimo: resultado.rol } : {}),
      });
      puertoTicket({
        almacen: () => almacen,
        sub: () => subEfectivo,
        url: () => inspeccion.urlBackend,
      }).guardar(inspeccion.ticket);
      if (inspeccion.particion) {
        descartarSesionInvalida(almacen, inspeccion.particion);
        puertoTicket({
          almacen: () => almacen,
          sub: () => subEfectivo,
          url: () => inspeccion.urlBackend,
        }).guardar(inspeccion.ticket);
      }
    } else {
      activarGrupoDeCuenta(almacen, subEfectivo, inspeccion.urlBackend);
    }

    sesionDeLaAplicacion.fijarTicketExterno(inspeccion.ticket, { persistir: false });

    await signIn(
      {
        googleId: subEfectivo,
        displayName: resultado.nombre,
        email: resultado.email,
        photoUrl: null,
      },
      inspeccion.ticket,
    );

    const rutaActual = window.location.pathname;
    if (rutaActual === '/' || rutaActual === '/login') {
      router.replace('/dashboard');
    }

    setReintentando(false);
    setFase('lista');
  }, [router, signIn]);

  useEffect(() => {
    if (rutaExcluida || isLoading) return;
    if (user) {
      arranqueEjecutadoRef.current = true;
      return;
    }
    if (arranqueEjecutadoRef.current) return;
    arranqueEjecutadoRef.current = true;
    queueMicrotask(() => {
      void ejecutarVerificacion();
    });
  }, [ejecutarVerificacion, isLoading, rutaExcluida, user]);

  const manejarReintento = () => {
    setReintentando(true);
    void ejecutarVerificacion();
  };

  const irALoginSinBorrar = () => {
    setFase('lista');
    router.replace('/login');
  };

  if (rutaExcluida || user || fase === 'lista') {
    return <>{children}</>;
  }

  if (fase === 'error_red') {
    return (
      <main className="min-h-screen flex items-center justify-center bg-slate-50 px-4 py-10 text-slate-900">
        <div
          role="alert"
          className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm flex flex-col gap-4"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-800">
              <WifiOff className="h-6 w-6" aria-hidden="true" />
            </div>
            <h1 className="text-lg font-extrabold text-slate-900">
              No pudimos verificar tu sesión
            </h1>
          </div>
          <p className="text-sm font-medium leading-relaxed text-slate-700">
            {mensajeRed ??
              'Ocurrió un problema de red al comprobar tu sesión. No cerramos tu sesión para que no tengas que volver a ingresar tu cuenta.'}
          </p>
          <div className="flex flex-col gap-2.5 pt-1">
            <button
              type="button"
              onClick={manejarReintento}
              disabled={reintentando}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-teal-800 disabled:opacity-60"
            >
              <RefreshCw
                className={`h-4 w-4 ${reintentando ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{reintentando ? 'Verificando sesión...' : 'Reintentar conexión'}</span>
            </button>
            <button
              type="button"
              onClick={irALoginSinBorrar}
              className="inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-100"
            >
              Ir a la pantalla de inicio de sesión
            </button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main
      aria-busy="true"
      aria-live="polite"
      className="min-h-screen flex flex-col items-center justify-center gap-4 bg-slate-50 px-6 text-slate-800"
    >
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-teal-700 text-white shadow-sm">
        <Activity className="h-7 w-7 animate-pulse" aria-hidden="true" />
      </div>
      <div className="flex items-center gap-2.5 text-sm font-bold text-slate-800">
        <span
          className="h-4 w-4 rounded-full border-2 border-teal-700 border-t-transparent animate-spin"
          aria-hidden="true"
        />
        <span>Verificando sesión...</span>
      </div>
    </main>
  );
}
