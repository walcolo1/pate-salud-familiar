import { describe, it, expect } from 'vitest';
import {
  calcularFechaObjetivoControl,
  clasificarCitasYControles,
  formatearUltimaActualizacion,
  parsearNotaControl,
  parsearResumenAtencion,
  serializarNotaControl,
  serializarResumenAtencion,
} from './citasUnificadas';
import type { MedicalAppointment, MedicalHistoryEvent, PeriodicCheckup } from '../domain/models';

describe('citasUnificadas · saneamiento de fechas y plazos', () => {
  it('formatearUltimaActualizacion nunca produce Invalid Date', () => {
    expect(formatearUltimaActualizacion('')).toBe('Sin actualizaciones registradas');
    expect(formatearUltimaActualizacion(undefined)).toBe('Sin actualizaciones registradas');
    expect(formatearUltimaActualizacion('no-es-fecha')).toBe('Sin actualizaciones registradas');

    const valida = formatearUltimaActualizacion('2026-10-05T15:00:00.000Z');
    expect(valida).not.toMatch(/Invalid Date/i);
    expect(valida).toContain('2026');
  });

  it('calcula fechas objetivo en calendario local sin saltarse fin de mes', () => {
    expect(calcularFechaObjetivoControl('2026-01-31', 1, 'meses')).toBe('2026-02-28');
    expect(calcularFechaObjetivoControl('2026-05-10', 3, 'meses')).toBe('2026-08-10');
    expect(calcularFechaObjetivoControl('2026-05-10', 6, 'semanas')).toBe('2026-06-21');
    expect(calcularFechaObjetivoControl('2026-05-10', 10, 'dias')).toBe('2026-05-20');
    expect(calcularFechaObjetivoControl('2026-05-10', 1, 'anios')).toBe('2027-05-10');
  });

  it('preserva referencias orden/doc en CONTROLES.notas sin JSON crudo', () => {
    const nota = serializarNotaControl({
      textoLibre: 'Pedir cita con resultados de laboratorio',
      ordenId: 'ord-101',
      soporteDocId: 'doc-202',
    });
    expect(nota).toBe('Pedir cita con resultados de laboratorio [orden:ord-101] [doc:doc-202]');
    expect(parsearNotaControl(nota)).toEqual({
      textoLibre: 'Pedir cita con resultados de laboratorio',
      ordenId: 'ord-101',
      soporteDocId: 'doc-202',
    });
  });
});

describe('citasUnificadas · etapas y resumen de atención', () => {
  const citas: MedicalAppointment[] = [
    {
      id: 'c1',
      memberId: 'm1',
      doctorName: 'Dra. Gómez Ficticia',
      specialty: 'Cardiología',
      scheduledAt: '2026-12-20T10:30',
      date: '2026-12-20',
      time: '10:30',
      reason: 'Control anual',
      status: 'SCHEDULED',
      documentIds: [],
    },
    {
      id: 'c2',
      memberId: 'm1',
      doctorName: 'Dr. Ríos Ficticio',
      specialty: 'Medicina Interna',
      scheduledAt: '2026-09-01T08:00',
      date: '2026-09-01',
      time: '08:00',
      completedAt: '2026-09-01T08:45:00Z',
      reason: 'Revisión general',
      status: 'COMPLETED',
      documentIds: ['doc-at1'],
    },
  ];

  const controles: PeriodicCheckup[] = [
    {
      id: 'k1',
      memberId: 'm1',
      checkupType: 'Control Cardiología en 3 meses',
      scheduledDate: '2027-03-01',
      status: 'SCHEDULED',
      responsibleEmail: 'cuidador.ficticio@example.invalid',
    },
    {
      id: 'k2',
      memberId: 'm1',
      checkupType: 'Control odontológico histórico',
      scheduledDate: '2026-04-12',
      completedDate: '2026-04-12',
      status: 'COMPLETED',
    },
    {
      id: 'k-vet',
      memberId: 'm1',
      checkupType: 'VET_DESPARASITACION',
      scheduledDate: '2026-12-12',
      status: 'SCHEDULED',
    },
  ];

  it('clasifica el 100 % de citas y controles humanos por etapa excluyendo VET_', () => {
    const res = clasificarCitasYControles(citas, controles, 'm1');
    expect(res.porAgendar.map((x) => x.id)).toEqual(['k1']);
    expect(res.programadas.map((x) => x.id)).toEqual(['c1']);
    expect(res.completadas.map((x) => `${x.tipo}:${x.id}`)).toEqual(['cita:c2', 'control:k2']);
    expect(res.total).toBe(4);
  });

  it('serializa y recompone el resumen clínico de HISTORIAL con docId y citaId', () => {
    const desc = serializarResumenAtencion({
      especialidad: 'Endocrinología',
      cups: '890301',
      diagnosticoPrincipal: 'E119 Control metabólico sintético',
      analisis: 'Evolución estable según últimos exámenes.',
      tratamiento: 'Continuar plan nutricional y control en 3 meses.',
      medicamentosResumen: 'Metformina Ficticia 850 mg',
      seguimientosResumen: 'Control Endocrinología (2027-03-01)',
      soporteDocId: 'doc-sum-1',
      citaId: 'c2',
    });

    const ev: MedicalHistoryEvent = {
      id: 'hist-1',
      memberId: 'm1',
      eventType: 'CLINICAL_VISIT',
      title: 'Atención · Endocrinología',
      description: desc,
      eventDate: '2026-12-01',
      relatedEntityId: 'doc-sum-1',
      professional: 'Dra. Vega Ficticia',
      createdAt: '2026-12-01T15:00:00Z',
    };

    expect(parsearResumenAtencion(ev)).toEqual({
      especialidad: 'Endocrinología',
      cups: '890301',
      diagnostico: 'E119 Control metabólico sintético',
      analisis: 'Evolución estable según últimos exámenes.',
      tratamiento: 'Continuar plan nutricional y control en 3 meses.',
      medicamentos: 'Metformina Ficticia 850 mg',
      seguimientos: 'Control Endocrinología (2027-03-01)',
      soporteDocId: 'doc-sum-1',
      citaId: 'c2',
    });
  });
});
