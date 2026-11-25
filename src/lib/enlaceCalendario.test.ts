import { describe, it, expect } from 'vitest';
import {
  construirEnlaceGoogleCalendar,
  sincronizarCitaCalendarioBackend,
} from './enlaceCalendario';
import type { MedicalAppointment } from '../domain/models';
import type { SesionBackend } from './repositorioBackend';

const CITA_EJEMPLO: MedicalAppointment = {
  id: 'appt-201',
  memberId: 'p_camila',
  doctorName: 'Dra. Sofía Ejemplo',
  specialty: 'Pediatría',
  scheduledAt: '2026-11-20T08:30',
  date: '2026-11-20',
  time: '08:30',
  location: 'Centro Médico Ejemplo Norte',
  reason: 'Control de crecimiento',
  notes: 'Llevar carnet de vacunación',
  status: 'SCHEDULED',
  documentIds: [],
};

describe('construirEnlaceGoogleCalendar · enlace universal sin OAuth', () => {
  it('genera una URL oficial action=TEMPLATE con hora local y zona America/Bogota', () => {
    const url = construirEnlaceGoogleCalendar(CITA_EJEMPLO, 'Camila Ejemplo');
    expect(url).not.toBeNull();
    const parsed = new URL(url!);
    expect(parsed.origin).toBe('https://calendar.google.com');
    expect(parsed.pathname).toBe('/calendar/render');
    expect(parsed.searchParams.get('action')).toBe('TEMPLATE');
    expect(parsed.searchParams.get('dates')).toBe('20261120T083000/20261120T090000');
    expect(parsed.searchParams.get('ctz')).toBe('America/Bogota');
    expect(parsed.searchParams.get('text')).toBe('Cita médica · Pediatría · Camila Ejemplo');
    expect(parsed.searchParams.get('location')).toBe('Centro Médico Ejemplo Norte');
  });

  it('devuelve null ante una fecha mal formada en lugar de fabricar un enlace roto', () => {
    expect(
      construirEnlaceGoogleCalendar(
        { ...CITA_EJEMPLO, scheduledAt: 'sin-fecha', date: '', time: '' },
        'Camila Ejemplo',
      ),
    ).toBeNull();
  });
});

describe('sincronizarCitaCalendarioBackend · comportamiento estrictamente no bloqueante', () => {
  it('devuelve el evento cuando el Web App del titular lo crea con éxito', async () => {
    const sesion: SesionBackend = {
      url: () => 'https://script.google.com/macros/s/AKfycbxEjemploFicticio0002/exec',
      idToken: async () => 'token.ficticio.ok',
      fetch: async () =>
        new Response(
          JSON.stringify({
            ok: true,
            data: {
              sincronizado: true,
              eventoId: 'ev_123',
              enlaceHtml: 'https://www.google.com/calendar/event?eid=ev_123',
              aviso: null,
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    };

    const r = await sincronizarCitaCalendarioBackend(CITA_EJEMPLO, 'Camila Ejemplo', sesion);
    expect(r).toEqual({
      sincronizado: true,
      eventoId: 'ev_123',
      enlaceHtml: 'https://www.google.com/calendar/event?eid=ev_123',
      aviso: null,
    });
  });

  it('nunca lanza excepciones si el rol es MIEMBRO o si el script aún no conoce la acción', async () => {
    for (const codigo of ['PERMISO_INSUFICIENTE', 'ACCION_DESCONOCIDA'] as const) {
      const sesion: SesionBackend = {
        url: () => 'https://script.google.com/macros/s/AKfycbxEjemploFicticio0002/exec',
        idToken: async () => 'token.ficticio.ok',
        fetch: async () =>
          new Response(JSON.stringify({ ok: false, error: codigo }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
      };

      const r = await sincronizarCitaCalendarioBackend(CITA_EJEMPLO, 'Camila Ejemplo', sesion);
      expect(r.sincronizado, codigo).toBe(false);
      expect(r.aviso, codigo).toBeTruthy();
    }
  });
});
