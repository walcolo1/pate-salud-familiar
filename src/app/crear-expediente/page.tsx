'use client';

/**
 * Bloque M + Fase 5 · crear el expediente de una familia nueva.
 *
 * Guía asistida de tres pasos sobre la plantilla maestra (`/copy`): copiar,
 * instalar y conectar, incorporando:
 *   · Autorización previa de datos sensibles (Ley 1581 de 2012).
 *   · Guía visual serena para superar «Google no ha verificado esta aplicación»
 *     (Errata E-1: Configuración avanzada ▸ Ir a… ▸ Permitir).
 *   · Advertencia inequívoca en el desplegable de Apps Script: elegir
 *     «Cualquier usuario» (`ANYONE_ANONYMOUS`) y NO «Cualquier usuario con una
 *     cuenta de Google» (`ANYONE`, que produce redirección 302).
 *   · Detección dinámica de `URL_PWA` desde el origen actual del cliente.
 *   · Red de continuidad del titular (Administrador de cuentas inactivas de
 *     Google, `sucesor_email` en `CONFIG` y respaldos semanales automáticos).
 */

import React, { useId, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  HeartHandshake,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { urlPlantilla } from '@/lib/altaFamilia';
import { urlPwaEfectiva } from '@/lib/planInstalacion';

export default function CrearExpedientePage() {
  const [acepta, setAcepta] = useState(false);
  const idAviso = useId();
  const plantilla = urlPlantilla();
  const origenActual =
    typeof window !== 'undefined' ? urlPwaEfectiva(undefined, window.location.origin) : urlPwaEfectiva(undefined);

  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-10 text-slate-900">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-black text-slate-900">Crea el expediente de tu familia</h1>
        <p className="text-sm font-semibold leading-relaxed text-slate-700">
          Paté guarda todo en una hoja de cálculo en <strong>tu propio Google Drive</strong>. No hay un servidor nuestro
          en medio: nadie más ve tus datos salvo las personas que tú invites. Se configura una sola vez, en unos cinco
          minutos, con una cuenta de Google normal.
        </p>
      </header>

      <section
        aria-labelledby={`${idAviso}-t`}
        className="flex flex-col gap-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm"
      >
        <h2 id={`${idAviso}-t`} className="flex items-center gap-2 text-base font-extrabold text-slate-900">
          <ShieldCheck className="h-5 w-5 shrink-0 text-teal-700" aria-hidden="true" />
          Antes de empezar: tus datos de salud
        </h2>
        <p className="text-sm font-semibold leading-relaxed text-slate-700">
          Vas a registrar información de salud, que la Ley 1581 de 2012 trata como dato sensible. Se guarda solo en tu
          cuenta de Google; tú decides quién entra y puedes borrar la hoja cuando quieras.
        </p>
        <label className="flex cursor-pointer items-start gap-3 text-sm font-semibold leading-relaxed text-slate-800">
          <input
            type="checkbox"
            checked={acepta}
            onChange={(e) => setAcepta(e.target.checked)}
            className="mt-1 h-5 w-5 shrink-0 accent-teal-700"
          />
          <span>
            Autorizo el tratamiento de los datos de salud de mi familia en mi propia hoja, y me comprometo a contar con
            la autorización de cada familiar (o de su representante, si es menor de edad) y a invitar solo a quien deba
            verlos.
          </span>
        </label>
      </section>

      <ol className="flex flex-col gap-4">
        {/* Paso 1 · Copia */}
        <li className="flex gap-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
          <span
            aria-hidden="true"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-teal-700 text-sm font-black text-white"
          >
            1
          </span>
          <div className="flex flex-col gap-3">
            <h2 className="text-base font-extrabold text-slate-900">Haz tu copia de la plantilla</h2>
            <p className="text-sm font-semibold leading-relaxed text-slate-700">
              Google te preguntará «¿Quieres hacer una copia?». Pulsa <strong>Hacer una copia</strong>. Ponle el nombre
              que quieras (por ejemplo, «Paté · Familia Pérez»): la copia es tuya y vive en tu Drive.
            </p>
            {acepta ? (
              <a
                href={plantilla}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-11 w-fit items-center justify-center gap-2 rounded-2xl bg-teal-700 px-5 text-sm font-extrabold text-white hover:bg-teal-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
              >
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
                Hacer mi copia de la plantilla
                <span className="sr-only"> (se abre en otra pestaña)</span>
              </a>
            ) : (
              <p className="text-xs font-bold text-slate-700">
                Marca la autorización de arriba para habilitar el enlace de la plantilla.
              </p>
            )}
          </div>
        </li>

        {/* Paso 2 · Instalar + Guía visual Errata E-1 */}
        <li className="flex gap-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
          <span
            aria-hidden="true"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-teal-700 text-sm font-black text-white"
          >
            2
          </span>
          <div className="flex flex-col gap-3">
            <h2 className="text-base font-extrabold text-slate-900">
              En tu copia: Paté ▸ Instalar o actualizar
            </h2>
            <p className="text-sm font-semibold leading-relaxed text-slate-700">
              El menú <strong>Paté</strong> aparece junto a «Ayuda» (puede tardar unos segundos tras abrir la copia).
              La instalación crea las pestañas, las carpetas privadas en tu Drive y el respaldo semanal automático en
              menos de un minuto.
            </p>

            {/* Guía visual serena · Errata E-1 */}
            <div
              role="note"
              aria-label="Cómo superar el aviso de aplicación no verificada de Google"
              className="flex flex-col gap-2.5 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-950"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
                <div>
                  <h3 className="text-sm font-extrabold">
                    ¿Ves «Google no ha verificado esta aplicación»? Es completamente normal
                  </h3>
                  <p className="mt-1 text-xs font-semibold leading-relaxed text-amber-900">
                    Google muestra ese aviso porque el programa vive dentro de <strong>tu propia copia privada</strong>{' '}
                    y no pertenece a una empresa externa. Tú eres el único dueño que lo autoriza en su propia cuenta.
                  </p>
                </div>
              </div>
              <ol className="flex flex-col gap-1.5 pl-6 text-xs font-bold text-amber-950 list-decimal">
                <li>
                  En la esquina inferior izquierda del aviso, pulsa <strong>Configuración avanzada</strong>.
                </li>
                <li>
                  Abajo, pulsa <strong>Ir a Paté · Salud Familiar (no seguro)</strong>.
                </li>
                <li>
                  Revisa los permisos de tu propia hoja y pulsa <strong>Permitir</strong>.
                </li>
              </ol>
            </div>
          </div>
        </li>

        {/* Paso 3 · Publicar Web App + Advertencia crítica ANYONE_ANONYMOUS vs ANYONE */}
        <li className="flex gap-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
          <span
            aria-hidden="true"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-teal-700 text-sm font-black text-white"
          >
            3
          </span>
          <div className="flex flex-col gap-3">
            <h2 className="text-base font-extrabold text-slate-900">
              Publica tu expediente y pulsa Paté ▸ Conectar con la aplicación
            </h2>
            <p className="text-sm font-semibold leading-relaxed text-slate-700">
              En tu hoja, abre <strong>Extensiones ▸ Apps Script ▸ Implementar ▸ Nueva implementación</strong>, elige
              el tipo <strong>Aplicación web</strong>, selecciona <strong>Ejecutar como: Yo</strong> y presta especial
              atención al desplegable <strong>Quién tiene acceso</strong>:
            </p>

            {/* Comparativa visual inequívoca · ANYONE_ANONYMOUS vs ANYONE */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5 rounded-2xl border-2 border-emerald-500 bg-emerald-50 p-3.5 text-emerald-950">
                <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wide text-emerald-800">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Correcto (elige esta)</span>
                </div>
                <p className="text-sm font-extrabold">«Cualquier usuario»</p>
                <p className="text-xs font-semibold leading-relaxed text-emerald-900">
                  Permite que la app se comunique con tu hoja. <strong>Nadie entra sin invitación</strong>: el backend
                  exige inicio de sesión Google y valida tu lista privada <code>ACCESO</code>.
                </p>
              </div>

              <div className="flex flex-col gap-1.5 rounded-2xl border-2 border-rose-400 bg-rose-50 p-3.5 text-rose-950">
                <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wide text-rose-800">
                  <XCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Incorrecto (NO la elijas)</span>
                </div>
                <p className="text-sm font-extrabold">«Cualquier usuario con una cuenta de Google»</p>
                <p className="text-xs font-semibold leading-relaxed text-rose-900">
                  Hace que Google devuelva una redirección 302 en lugar de datos JSON y{' '}
                  <strong>bloquea la conexión</strong> desde la aplicación web.
                </p>
              </div>
            </div>

            <p className="text-sm font-semibold leading-relaxed text-slate-700">
              Copia la URL terminada en <code>/exec</code>, vuelve a tu hoja en{' '}
              <strong>Paté ▸ Conectar con la aplicación</strong>, pégala y pulsa <strong>Abrir Paté ya conectado</strong>.
              Para el celular, usa <strong>Enviarme el enlace por correo</strong>.
            </p>

            <p className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs font-semibold text-slate-700">
              Dirección activa de esta aplicación (<code>URL_PWA</code>):{' '}
              <strong className="break-all text-slate-900">{origenActual}</strong>
            </p>
          </div>
        </li>
      </ol>

      {/* Red de continuidad del titular */}
      <section className="flex flex-col gap-2.5 rounded-3xl border border-teal-200 bg-teal-50/70 p-5 text-slate-900">
        <h2 className="flex items-center gap-2 text-base font-extrabold text-teal-950">
          <HeartHandshake className="h-5 w-5 shrink-0 text-teal-700" aria-hidden="true" />
          Red de continuidad para tu familia (recomendado)
        </h2>
        <p className="text-sm font-semibold leading-relaxed text-slate-800">
          Como el expediente vive exclusivamente en tu cuenta de Google, conviene dejar un plan de continuidad en caso
          de emergencia o ausencia prolongada:
        </p>
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm font-semibold leading-relaxed text-slate-800">
          <li>
            Configura el{' '}
            <a
              href="https://myaccount.google.com/inactive"
              target="_blank"
              rel="noopener noreferrer"
              className="font-extrabold text-teal-900 underline hover:text-teal-700"
            >
              Administrador de cuentas inactivas de Google
            </a>{' '}
            para que una persona de confianza pueda recibir acceso a tu Drive si tu cuenta queda inactiva.
          </li>
          <li>
            Anota el correo de esa persona en la columna <code>sucesor_email</code> de la pestaña <code>CONFIG</code>{' '}
            de tu hoja familiar.
          </li>
          <li>
            Cada semana, el mantenimiento automático guarda un respaldo restaurable en{' '}
            <code>Paté · Salud Familiar/Respaldos</code> (conservando las últimas 8 copias).
          </li>
        </ul>
      </section>

      <section className="flex flex-col gap-2 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-extrabold text-slate-900">Después: invita a tu familia</h2>
        <p className="text-sm font-semibold leading-relaxed text-slate-700">
          Ya dentro, entra a <strong>Ajustes ▸ Quién puede entrar</strong>. Cada familiar recibe un correo y además
          obtienes el enlace para compartir por WhatsApp; tus familiares entran con su cuenta de Google sin instalar
          nada ni ver pantallas de permisos.
        </p>
      </section>

      <section className="flex flex-col gap-2 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-extrabold text-slate-900">Si algo no sale</h2>
        <ul className="flex list-disc flex-col gap-2 pl-5 text-sm font-semibold leading-relaxed text-slate-700">
          <li>
            <strong>No aparece el menú Paté:</strong> recarga la hoja. Si sigue sin salir, la copia no se llevó el
            programa: vuelve a copiarla desde el enlace del paso 1.
          </li>
          <li>
            <strong>La URL no responde al comprobarla:</strong> revisa en Apps Script que elegiste{' '}
            <strong>Cualquier usuario</strong> y no «Cualquier usuario con una cuenta de Google».
          </li>
          <li>
            <strong>«Esta cuenta todavía no tiene un expediente aquí»:</strong> abriste la aplicación sin el enlace de
            tu hoja. Usa «Abrir Paté ya conectado» desde el menú de tu hoja.
          </li>
          <li>
            <strong>¿Te invitaron?</strong> No hagas nada de esto: abre el enlace que te enviaron por correo o WhatsApp.
          </li>
        </ul>
      </section>

      <Link
        href="/login"
        className="w-fit text-sm font-extrabold text-teal-800 underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
      >
        Volver a la entrada
      </Link>
    </main>
  );
}
