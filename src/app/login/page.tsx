'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useApp } from '@/context/AppContext';
import { decodeGoogleToken } from '@/lib/googleAuth';
import { Activity, ShieldAlert, Heart, AlertTriangle } from 'lucide-react';
import { clientIdConfigurado, MENSAJE_SIN_CLIENT_ID } from '@/lib/importacionManual';
import { arrancarIdentidad } from '@/lib/identidadGis';
import { CLAVE_AVISO_SESION } from '@/lib/ticketSesion';

export default function LoginPage() {
  const router = useRouter();
  const { user, signIn, isLoading } = useApp();
  const [localLoading, setLocalLoading] = useState(false);
  const [clientId, setClientId] = useState<string | null>(null);
  const [avisoSesion, setAvisoSesion] = useState<string | null>(null);

  useEffect(() => {
    try {
      const pendiente = window.sessionStorage.getItem(CLAVE_AVISO_SESION);
      if (pendiente) {
        window.sessionStorage.removeItem(CLAVE_AVISO_SESION);
        queueMicrotask(() => setAvisoSesion(pendiente));
      }
    } catch {
      /* sessionStorage no disponible */
    }
  }, []);

  /**
   * Bloque B · Aquí había un Client ID incrustado como valor por defecto.
   *
   * Eso ataba el binario a un proyecto de Google Cloud concreto y convertía
   * una configuración ausente en un fallo silencioso: en lugar de avisar, la
   * aplicación intentaba autenticar contra un proyecto ajeno. Ahora, si falta
   * la variable, no se inicia Google Identity Services y se dice por qué.
   */
  useEffect(() => {
    const id = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
    setClientId(clientIdConfigurado(id) ? id!.trim() : null);
  }, []);

  useEffect(() => {
    if (user) {
      router.replace('/dashboard');
    }
  }, [user, router]);

  /**
   * G3b · el botón, pedido al propietario único de GIS.
   *
   * Antes esta pantalla llamaba a `google.accounts.id.initialize` por su
   * cuenta, y `/invitacion` también. Dos inicializaciones son un solo dueño de
   * la devolución de llamada: el último se queda las credenciales y al otro
   * deja de llamársele, sin error y sin rastro. Ahora hay un solo dueño, y
   * esta pantalla solo se suscribe y pide su botón.
   */
  useEffect(() => {
    if (!clientId) return;

    const identidad = arrancarIdentidad({
      clientId,
      alRecibirCredencial: (credencial) => {
        const decoded = decodeGoogleToken(credencial);
        if (!decoded) return;

        setLocalLoading(true);
        void signIn(
          {
            googleId: decoded.sub,
            displayName: decoded.name,
            email: decoded.email,
            photoUrl: decoded.picture || null,
          },
          credencial,
        );
      },
    });

    identidad.renderizarBoton(document.getElementById('googleBtnParent'), {
      theme: 'filled_blue',
      size: 'large',
      width: 320,
      shape: 'pill',
      logo_alignment: 'left',
    });

    return () => identidad.soltar();
  }, [clientId, signIn]);

  const handleSignIn = async () => {
    setLocalLoading(true);
    await signIn();
    setLocalLoading(false);
  };

  return (
    <div className="min-h-screen flex flex-col justify-between p-8 bg-gradient-to-tr from-teal-800 via-teal-700 to-slate-900 text-white font-sans">
      
      {/* ── Top Branding Section ────────────────────────────────────────── */}
      <div className="flex-1 flex flex-col items-center justify-center text-center gap-6 mt-12 max-w-md mx-auto">
        <div className="h-20 w-20 rounded-3xl bg-white/10 backdrop-blur-md flex items-center justify-center border border-white/20 shadow-xl shadow-teal-900/30 scale-100 hover:scale-105 active:scale-95 transition-all duration-300">
          <Activity className="h-10 w-10 text-white animate-pulse" />
        </div>
        <div>
          <h1 className="text-4xl font-extrabold tracking-tight">Paté</h1>
          <p className="text-lg font-light text-teal-100 tracking-wide">Salud Familiar</p>
        </div>
        <p className="text-sm text-teal-50/90 max-w-xs leading-relaxed">
          Toda la salud de tu núcleo familiar, expedientes y vacunas organizados en un solo lugar con respaldo seguro.
        </p>
      </div>

      {/* ── Bottom Action Section ───────────────────────────────────────── */}
      <div className="max-w-md w-full mx-auto flex flex-col gap-6 mt-8" id="loginContainer">
        {avisoSesion && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-2xl border border-amber-300/40 bg-amber-950/75 p-4 text-left text-xs font-semibold leading-relaxed text-amber-50"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
            <span>{avisoSesion}</span>
          </div>
        )}

        {/* Renderizado Condicional del Botón según la configuración de variables de entorno */}
        {clientId ? (
          <div className="flex flex-col gap-3 items-center w-full">
            <div 
              id="googleBtnParent" 
              className="w-full min-h-12 flex justify-center scale-100 hover:scale-102 active:scale-98 transition-all duration-200" 
            />
            {localLoading && (
              <div className="flex items-center gap-2 text-xs font-semibold text-teal-100">
                <div className="h-4.5 w-4.5 border-2 border-teal-200 border-t-transparent rounded-full animate-spin" />
                <span>Iniciando sesión con Google...</span>
              </div>
            )}
            <p className="text-xs text-teal-100/85 leading-relaxed font-semibold tracking-wide mt-1 text-center">
              Autenticación de sesión operada y provista directamente por Google OAuth.
            </p>
            <button
              onClick={handleSignIn}
              disabled={isLoading || localLoading}
              className="mt-3 text-xs font-bold text-teal-100 hover:text-white transition-colors duration-200 underline decoration-dashed decoration-teal-100/60 underline-offset-4"
            >
              ¿Quieres probar la app sin tu cuenta de Google? Iniciar en Modo Demostración
            </button>
          </div>
        ) : (
          /* Error de configuración: sin Client ID no se inicia sesión con Google */
          <div
            id="error-config-client-id"
            role="alert"
            className="flex flex-col gap-3 p-4 bg-amber-600/10 border border-amber-500/20 rounded-2xl text-center text-amber-100"
          >
            <div className="flex items-center justify-center gap-1.5 font-black text-xs text-amber-300">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>Falta configuración</span>
            </div>
            <p className="text-[10px] text-amber-200/80 leading-relaxed font-bold">
              {MENSAJE_SIN_CLIENT_ID} Defínela en <code className="bg-slate-900/60 p-0.5 px-1 rounded font-mono">.env.local</code> y vuelve a compilar. Mientras tanto puedes explorar la aplicación en modo demostración, con datos ficticios.
            </p>
            <button
              onClick={handleSignIn}
              disabled={isLoading || localLoading}
              className="w-full h-12 mt-1 bg-amber-500 hover:bg-amber-600 active:bg-amber-700 text-white font-extrabold text-xs rounded-xl shadow-md shadow-amber-950/20 active:translate-y-0.5 transition-colors flex items-center justify-center gap-2"
            >
              {localLoading ? (
                <div className="h-4.5 w-4.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                <>
                  <Heart className="h-4 w-4 fill-red-500 text-red-500 animate-pulse" />
                  <span>Continuar con Sesión Demo</span>
                </>
              )}
            </button>
          </div>
        )}

        {/* View onboarding */}
        <button
          onClick={() => router.push('/onboarding')}
          className="py-3 text-sm font-semibold text-teal-100/80 hover:text-white transition-colors duration-200"
        >
          Ver cómo funciona la aplicación
        </button>

        {/* Bloque M · la puerta de entrada de una familia nueva */}
        <button
          onClick={() => router.push('/crear-expediente')}
          className="py-2 text-sm font-extrabold text-white underline underline-offset-4 hover:text-teal-50 transition-colors duration-200"
        >
          ¿Tu familia todavía no usa Paté? Crea su expediente
        </button>

        <hr className="border-white/10 my-1 mx-8" />

        {/* Security disclaimer footer */}
        <div className="flex gap-3 p-4 rounded-xl bg-white/5 border border-white/10 backdrop-blur-sm">
          <ShieldAlert className="h-5 w-5 text-teal-300 shrink-0 mt-0.5" />
          <p className="text-[10px] text-teal-100/60 leading-relaxed font-semibold">
            🔒 <strong>Dónde viven tus datos:</strong> en la hoja de cálculo de tu familia, en tu propio Google Drive. Este dispositivo guarda una copia para seguir trabajando sin conexión. En el modo demostración los datos son ficticios y no salen del navegador. Esta app no reemplaza el diagnóstico médico.
          </p>
        </div>
      </div>
    </div>
  );
}
