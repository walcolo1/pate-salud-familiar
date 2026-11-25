'use client';

/**
 * `/invitacion` — entrada en un solo clic y recuperación multidispositivo (Fase 4)
 * ════════════════════════════════════════════════════════════════════════════
 *
 * Cubre en una sola pantalla y sin doble login:
 *   · Aceptación de invitación nueva (`?t=…&backend=…`), mostrando antes el
 *     aviso de confidencialidad y finalidad clínica (Ley 1581 de 2012).
 *   · Reconexión multidispositivo con enlace ya usado (`INVITACION_YA_USADA` /
 *     `INVITACION_DESCONOCIDA`) o con enlace permanente (`?hoja=…`), entrando
 *     directo al expediente si la cuenta ya figura `ACTIVO` en `ACCESO`.
 *   · Cuenta Google equivocada (`INVITACION_DESTINATARIO_INVALIDO` o
 *     `ACCESO_DENEGADO`): muestra con qué cuenta intentó entrar y ofrece el
 *     botón «Cambiar de cuenta de Google» forzando el selector de GIS.
 *   · Registro automático en `pate:grupos:v2`, persistencia limpia del ticket
 *     de 30 días en `pate:sesion:v2` sin envenenar `canjeDescartadoPara`,
 *     hidratación directa en `AppContext` (`signIn`) y redirección a `/dashboard`.
 */

import React, { useEffect, useId, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { decodeGoogleToken } from '@/lib/googleAuth';
import { arrancarIdentidad, type Identidad } from '@/lib/identidadGis';
import { sesionDeLaAplicacion } from '@/lib/identidad';
import { mensajeDe, type Mensaje } from '@/lib/invitacionEntrante';
import {
  ejecutarEntradaInvitacion,
  leerEntradaInvitacion,
} from '@/lib/flujoInvitacion';
import { clientIdConfigurado, MENSAJE_SIN_CLIENT_ID } from '@/lib/importacionManual';

type Fase = 'IDENTIFICANDO' | 'ENVIANDO' | 'ACEPTADA' | 'RECHAZADA';

const CLIENT_ID = clientIdConfigurado(process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID)
  ? String(process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID).trim()
  : null;

export default function PantallaInvitacion() {
  const router = useRouter();
  const parametros = useSearchParams();
  const { signIn } = useApp();
  const idCheckboxLey = useId();

  const lectura = leerEntradaInvitacion(parametros);
  const modo = lectura.ok ? lectura.modo : null;
  const token = lectura.ok && lectura.modo === 'INVITACION' ? lectura.token : '';
  const backend = lectura.ok ? lectura.backend : '';
  const motivoParametro = lectura.ok ? null : lectura.motivo;

  const [fase, setFase] = useState<Fase>(motivoParametro ? 'RECHAZADA' : 'IDENTIFICANDO');
  const [mensaje, setMensaje] = useState<Mensaje | null>(
    motivoParametro ? mensajeDe(motivoParametro) : null,
  );
  const [emailIntentado, setEmailIntentado] = useState<string | null>(null);
  const [requiereCambiarCuenta, setRequiereCambiarCuenta] = useState(false);
  const [recuperado, setRecuperado] = useState(false);
  // En modo RECONEXION (`?hoja=…`) la persona ya aceptó antes; en INVITACION exige confirmar Ley 1581.
  const [aceptoAvisoDatos, setAceptoAvisoDatos] = useState(modo === 'RECONEXION');
  const [intento, setIntento] = useState(0);

  const identidadRef = useRef<Identidad | null>(null);
  const signInRef = useRef(signIn);
  useEffect(() => {
    signInRef.current = signIn;
  }, [signIn]);

  const clientId = CLIENT_ID;

  const rechazar = (codigo: string) => {
    setMensaje(mensajeDe(codigo));
    setFase('RECHAZADA');
  };

  const procesarCredencial = async (idToken: string) => {
    if (!modo || !backend) return;
    const perfil = decodeGoogleToken(idToken);
    if (!perfil || !perfil.sub || !perfil.email) {
      rechazar('TOKEN_INVALIDO');
      return;
    }

    setFase('ENVIANDO');
    setEmailIntentado(perfil.email);

    const entrada =
      modo === 'INVITACION'
        ? ({ ok: true, modo: 'INVITACION', token, backend } as const)
        : ({ ok: true, modo: 'RECONEXION', backend } as const);

    const resultado = await ejecutarEntradaInvitacion(
      entrada,
      idToken,
      {
        sub: perfil.sub,
        email: perfil.email,
        name: perfil.name,
        picture: perfil.picture || null,
      },
      {
        almacen: typeof window === 'undefined' ? null : window.localStorage,
        onTicketPersistido: (ticket) => {
          if (ticket) {
            // `ejecutarEntradaInvitacion` ya guardó el ticket en la partición
            // explícita `(perfil.sub, backend)`; no sobreescribir la partición
            // de la cuenta previa antes de completar `signIn`.
            sesionDeLaAplicacion.fijarTicketExterno(ticket, { persistir: false });
          } else {
            sesionDeLaAplicacion.sincronizarContexto();
          }
        },
      },
    );

    if (resultado.estado === 'RECHAZADA') {
      setMensaje(resultado.mensaje);
      setEmailIntentado(resultado.emailIntentado);
      setRequiereCambiarCuenta(resultado.requiereCambiarCuenta);
      setFase('RECHAZADA');
      return;
    }

    setRecuperado(resultado.recuperado);
    setFase('ACEPTADA');

    // Hidratación directa de AppContext y paso al expediente en un solo clic (sin segundo login)
    await signInRef.current(
      {
        googleId: perfil.sub,
        displayName: perfil.name,
        email: perfil.email,
        photoUrl: perfil.picture || null,
      },
      idToken,
    );
    router.replace('/dashboard');
  };

  const procesarCredencialRef = useRef(procesarCredencial);
  const rechazarRef = useRef(rechazar);
  useEffect(() => {
    procesarCredencialRef.current = procesarCredencial;
    rechazarRef.current = rechazar;
  });

  // Botón GIS con `autoSeleccionar: false` y `aplazarCanjeTicket: true` para no
  // envenenar `canjeDescartadoPara` antes de completar `aceptarInvitacion`.
  useEffect(() => {
    if (fase !== 'IDENTIFICANDO' || !clientId) return;
    if (modo === 'INVITACION' && !aceptoAvisoDatos) return;

    const identidad = arrancarIdentidad({
      clientId,
      autoSeleccionar: false,
      aplazarCanjeTicket: true,
      alRecibirCredencial: (credencial) => void procesarCredencialRef.current(credencial),
      alFaltarGis: () => rechazarRef.current('SIN_RED'),
    });
    identidadRef.current = identidad;

    identidad.renderizarBoton(document.getElementById('boton-google-invitacion'), {
      theme: 'filled_blue',
      size: 'large',
      width: 300,
      shape: 'pill',
      text: 'signin_with',
    });

    return () => {
      if (identidadRef.current === identidad) identidadRef.current = null;
      identidad.soltar();
    };
  }, [fase, clientId, modo, aceptoAvisoDatos, intento]);

  const cambiarCuentaGoogle = () => {
    identidadRef.current?.olvidarAutoSeleccion();
    sesionDeLaAplicacion.olvidar();
    setMensaje(null);
    setRequiereCambiarCuenta(false);
    setIntento((n) => n + 1);
    setFase('IDENTIFICANDO');
  };

  return (
    <main className="min-h-screen flex items-center justify-center bg-gradient-to-tr from-teal-800 via-teal-700 to-slate-900 p-6 text-white">
      <div className="w-full max-w-md rounded-3xl bg-white/10 p-8 backdrop-blur-md border border-white/20 shadow-xl">
        <div className="mb-6 flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white/10 border border-white/20">
            <Activity className="h-6 w-6" aria-hidden="true" />
          </span>
          <p className="text-sm font-medium tracking-wide text-teal-100">Paté · Salud Familiar</p>
        </div>

        <div aria-live="polite" aria-atomic="true">
          {fase === 'IDENTIFICANDO' && (
            <>
              <h1 className="text-2xl font-semibold">
                {modo === 'RECONEXION'
                  ? 'Conectar este dispositivo'
                  : 'Te han dado acceso al expediente'}
              </h1>
              <p className="mt-3 text-sm text-teal-50/90 leading-relaxed">
                {modo === 'RECONEXION' ? (
                  <>
                    Inicia sesión con tu cuenta de Google ya autorizada para abrir el expediente
                    familiar en este dispositivo.
                  </>
                ) : (
                  <>
                    Identifícate con Google para entrar en un solo paso. Usa{' '}
                    <strong>la misma cuenta Gmail</strong> a la que fue enviada esta invitación.
                  </>
                )}
              </p>

              {/* Aviso de confidencialidad y finalidad clínica (Ley 1581 de 2012) */}
              {modo === 'INVITACION' && (
                <div className="mt-5 rounded-2xl border border-white/20 bg-slate-950/30 p-4 text-xs leading-relaxed text-teal-50">
                  <div className="flex items-center gap-2 font-bold text-teal-100">
                    <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />
                    <span>Aviso de privacidad y confidencialidad (Ley 1581 de 2012)</span>
                  </div>
                  <p className="mt-2 text-teal-50/90">
                    Este expediente contiene datos sensibles de salud guardados exclusivamente en el
                    Google Drive privado del titular familiar, con finalidad estrictamente clínica y
                    de cuidado familiar. Tu acceso es personal, confidencial y revocable en cualquier
                    momento por el titular.
                  </p>
                  <label
                    htmlFor={idCheckboxLey}
                    className="mt-3 flex cursor-pointer items-start gap-2.5 font-semibold text-white"
                  >
                    <input
                      id={idCheckboxLey}
                      type="checkbox"
                      checked={aceptoAvisoDatos}
                      onChange={(e) => setAceptoAvisoDatos(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-white/40 accent-emerald-400"
                    />
                    <span>
                      Entiendo y acepto el tratamiento confidencial de estos datos clínicos conforme a
                      la Ley 1581 de 2012.
                    </span>
                  </label>
                </div>
              )}

              {clientId ? (
                modo === 'INVITACION' && !aceptoAvisoDatos ? (
                  <p className="mt-6 rounded-xl border border-white/15 bg-white/5 p-3.5 text-center text-xs font-semibold text-teal-100">
                    Marca la casilla del aviso de confidencialidad para habilitar el botón de Google.
                  </p>
                ) : (
                  <div className="mt-7 flex justify-center" id="boton-google-invitacion" />
                )
              ) : (
                <p className="mt-6 rounded-xl bg-amber-500/15 p-4 text-sm text-amber-100 border border-amber-300/30">
                  {MENSAJE_SIN_CLIENT_ID}
                </p>
              )}

              <p className="mt-6 text-xs text-teal-100/75">
                Solo confirmas tu identidad con Google: no tendrás que autorizar permisos sobre tu
                Drive ni instalar nada.
              </p>
            </>
          )}

          {fase === 'ENVIANDO' && (
            <Cargando
              texto={
                modo === 'RECONEXION'
                  ? 'Verificando tu acceso y conectando el dispositivo…'
                  : 'Activando tu acceso y abriendo el expediente…'
              }
            />
          )}

          {fase === 'ACEPTADA' && (
            <>
              <CheckCircle2 className="h-10 w-10 text-emerald-300" aria-hidden="true" />
              <h1 className="mt-4 text-2xl font-semibold">
                {recuperado ? 'Dispositivo conectado' : 'Ya estás dentro'}
              </h1>
              <p className="mt-3 text-sm text-teal-50/90">
                {recuperado
                  ? 'Reconocimos tu acceso activo en esta familia. Te llevamos directo al expediente…'
                  : 'Tu acceso quedó activo y tu sesión quedó lista. Te llevamos directo al expediente…'}
              </p>
              <button
                type="button"
                onClick={() => router.replace('/dashboard')}
                className="mt-8 w-full rounded-full bg-white px-6 py-3 font-semibold text-teal-800 hover:bg-teal-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                Ir al expediente
              </button>
            </>
          )}

          {fase === 'RECHAZADA' && mensaje && (
            <>
              <AlertTriangle className="h-10 w-10 text-amber-300" aria-hidden="true" />
              <h1 className="mt-4 text-2xl font-semibold">{mensaje.titulo}</h1>
              {emailIntentado && requiereCambiarCuenta && (
                <p className="mt-3 rounded-xl border border-amber-200/30 bg-amber-500/15 px-3.5 py-2.5 text-xs font-semibold text-amber-50">
                  Intentaste entrar con <strong>{emailIntentado}</strong>.
                </p>
              )}
              <p className="mt-3 text-sm text-teal-50/90 leading-relaxed">{mensaje.cuerpo}</p>

              {(mensaje.reintentable || requiereCambiarCuenta) && (
                <button
                  type="button"
                  onClick={cambiarCuentaGoogle}
                  className="mt-7 flex w-full items-center justify-center gap-2 rounded-full bg-white px-6 py-3 font-semibold text-teal-800 hover:bg-teal-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  <span>Cambiar de cuenta de Google</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </main>
  );
}

function Cargando({ texto }: { texto: string }) {
  return (
    <div className="flex items-center gap-3 py-6">
      <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
      <p className="text-teal-50">{texto}</p>
    </div>
  );
}
