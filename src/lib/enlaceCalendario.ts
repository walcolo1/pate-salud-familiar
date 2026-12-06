/**
 * Integración con Google Calendar sin ámbitos OAuth en el navegador (Fase 2)
 * ════════════════════════════════════════════════════════════════════════════
 *
 * Dos caminos complementarios y cero ventanas emergentes de permisos:
 *
 *   1. **Enlace universal «Añadir a mi Google Calendar»** (`action=TEMPLATE`):
 *      funciona para cualquier rol (`TITULAR`, `CUIDADOR`, `MIEMBRO`, `LECTOR`)
 *      sobre su propio calendario personal sin pedir un solo permiso OAuth.
 *   2. **Sincronización no bloqueante en el calendario del titular** mediante
 *      `sincronizarCitaCalendario` en el Web App GAS (únicamente cuando el `TITULAR`
 *      agenda o edita directamente la cita).
 */

import type { MedicalAppointment } from '../domain/models';
import { sesionDelNavegador, type SesionBackend } from './repositorioBackend';
import { ZONA_HORARIA_POR_DEFECTO } from './router';
import { ErrorBackend, pedir } from './transporteBackend';

export interface OpcionesEnlaceCalendario {
  duracionMinutos?: number;
  zonaHoraria?: string;
}

/**
 * Construye el enlace oficial `https://calendar.google.com/calendar/render?action=TEMPLATE`
 * usando hora local (`YYYYMMDDTHHMMSS`) + `ctz=America/Bogota` para que la hora
 * agendada nunca se corra por diferencias de huso horario del dispositivo.
 */
export function construirEnlaceGoogleCalendar(
  cita: Pick<
    MedicalAppointment,
    'specialty' | 'doctorName' | 'scheduledAt' | 'date' | 'time' | 'location' | 'reason' | 'notes'
  >,
  nombreFamiliar: string,
  opciones: OpcionesEnlaceCalendario = {},
): string | null {
  if (!cita) return null;

  let fecha = (cita.date ?? '').trim();
  let hora = (cita.time ?? '').trim();
  const programada = (cita.scheduledAt ?? '').trim();
  if ((!fecha || !hora) && programada.includes('T')) {
    const [f, h] = programada.split('T');
    if (!fecha) fecha = f.slice(0, 10);
    if (!hora) hora = h.slice(0, 5);
  } else if (!fecha && /^\d{4}-\d{2}-\d{2}$/.test(programada)) {
    fecha = programada;
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return null;
  if (!/^\d{2}:\d{2}$/.test(hora)) hora = '09:00';

  const [anio, mes, dia] = fecha.split('-').map(Number);
  const [hh, mm] = hora.split(':').map(Number);
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31 || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return null;
  }

  const duracion =
    opciones.duracionMinutos && opciones.duracionMinutos >= 10 && opciones.duracionMinutos <= 240
      ? Math.floor(opciones.duracionMinutos)
      : 30;

  const inicioUtc = Date.UTC(anio, mes - 1, dia, hh, mm, 0);
  const fin = new Date(inicioUtc + duracion * 60 * 1000);
  const dos = (n: number) => String(n).padStart(2, '0');
  const marcaInicio = `${anio}${dos(mes)}${dos(dia)}T${dos(hh)}${dos(mm)}00`;
  const marcaFin =
    `${fin.getUTCFullYear()}${dos(fin.getUTCMonth() + 1)}${dos(fin.getUTCDate())}` +
    `T${dos(fin.getUTCHours())}${dos(fin.getUTCMinutes())}00`;

  const familiar = (nombreFamiliar || 'Familiar').trim();
  const especialidad = (cita.specialty || 'Consulta médica').trim();
  const titulo = `Cita médica · ${especialidad} · ${familiar}`;

  const detalles = [
    `Familiar: ${familiar}`,
    cita.doctorName ? `Profesional: ${cita.doctorName}` : '',
    `Especialidad: ${especialidad}`,
    cita.reason ? `Motivo: ${cita.reason}` : '',
    cita.notes ? `Indicaciones: ${cita.notes}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: titulo,
    dates: `${marcaInicio}/${marcaFin}`,
    ctz: opciones.zonaHoraria || ZONA_HORARIA_POR_DEFECTO,
    details: detalles,
  });
  if (cita.location && cita.location.trim().length > 0) {
    params.set('location', cita.location.trim());
  }

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export interface ResultadoSincronizacionCalendario {
  sincronizado: boolean;
  eventoId: string | null;
  enlaceHtml: string | null;
  aviso: string | null;
}

/**
 * Envía `sincronizarCitaCalendario` al Web App GAS de forma estrictamente no
 * bloqueante: cualquier error de permiso (p. ej. rol `MIEMBRO`), versión previa
 * (`ACCION_DESCONOCIDA`) o red devuelve `{ sincronizado: false, aviso }` sin
 * lanzar excepciones que interfieran con el guardado clínico.
 */
export async function sincronizarCitaCalendarioBackend(
  cita: MedicalAppointment,
  nombreFamiliar: string,
  sesion: SesionBackend = sesionDelNavegador(),
): Promise<ResultadoSincronizacionCalendario> {
  const url = sesion.url();
  if (!url) {
    return {
      sincronizado: false,
      eventoId: null,
      enlaceHtml: null,
      aviso: 'Sin hoja conectada: usa «Añadir a mi Google Calendar» para agendarla.',
    };
  }
  const idToken = await sesion.idToken();
  if (!idToken) {
    return {
      sincronizado: false,
      eventoId: null,
      enlaceHtml: null,
      aviso: 'Sesión en pausa: la cita quedó guardada en el expediente.',
    };
  }

  const notasTexto = cita.notes ?? '';
  const consM = notasTexto.match(/\bConsultorio\s*:\s*([^·\n]+)/i);
  const dirM = notasTexto.match(/\bDirecci[oó]n\s*:\s*([^·\n]+)/i);
  const cupsM = notasTexto.match(/\bCUPS\s*:\s*([0-9A-Za-z\-]+)/i);

  const ejecutar = (credencial: string) =>
    pedir<ResultadoSincronizacionCalendario>(
      { url, idToken: credencial, fetch: sesion.fetch },
      'sincronizarCitaCalendario',
      {
        citaId: cita.id,
        pacienteId: cita.memberId,
        programadaEn: cita.scheduledAt,
        fecha: cita.date ?? '',
        hora: cita.time ?? '',
        especialidad: cita.specialty ?? '',
        profesional: cita.doctorName ?? '',
        institucion: cita.location ?? '',
        consultorio: consM ? consM[1].trim() : '',
        direccion: dirM ? dirM[1].trim() : '',
        cups: cupsM ? cupsM[1].trim() : '',
        motivo: cita.reason ?? '',
        notas: notasTexto,
        nombrePaciente: nombreFamiliar,
        eventoIdExistente: cita.googleCalendarEventId ?? '',
      },
    );

  try {
    return await ejecutar(idToken);
  } catch (err) {
    if ((err as ErrorBackend)?.codigo === 'TOKEN_INVALIDO' && sesion.renovar) {
      const renovado = await sesion.renovar();
      if (renovado) {
        try {
          return await ejecutar(renovado);
        } catch (errReintento) {
          err = errReintento;
        }
      }
    }
    const codigo = (err as ErrorBackend)?.codigo ?? '';
    if (codigo === 'PERMISO_INSUFICIENTE') {
      return {
        sincronizado: false,
        eventoId: null,
        enlaceHtml: null,
        aviso: 'Puedes agregar esta cita a tu propio calendario con el botón «Añadir a mi Google Calendar».',
      };
    }
    if (codigo === 'ACCION_DESCONOCIDA') {
      return {
        sincronizado: false,
        eventoId: null,
        enlaceHtml: null,
        aviso: 'Actualiza Pate.gs en la hoja familiar para activar el calendario automático del titular.',
      };
    }
    return {
      sincronizado: false,
      eventoId: null,
      enlaceHtml: null,
      aviso: 'La cita se guardó en el expediente; no se pudo conectar con el calendario del titular.',
    };
  }
}
