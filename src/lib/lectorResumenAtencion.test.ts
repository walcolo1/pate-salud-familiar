import { describe, it, expect } from 'vitest';
import { parsearResumenAtencionPdf } from './lectorResumenAtencion';

describe('lectorResumenAtencion · parser determinista offline de consulta externa', () => {
  it('extrae estructura institucional colombiana completa (bloques, medicamentos y controles con plazo)', () => {
    const resumenFicticio = [
      'HOSPITAL UNIVERSITARIO FICTICIO DEL VALLE',
      'CONSULTA EXTERNA',
      'FECHA: 14/08/2026',
      'CÓDIGO DE CONSULTA: 890301',
      'ESPECIALIDAD: Endocrinología',
      'PROFESIONAL: Dra. Valentina Ficticia RM 990011',
      'DIAGNÓSTICO PRINCIPAL:',
      'E119 - Trastorno metabólico sintético de prueba',
      'ANÁLISIS:',
      'Paciente ficticio en seguimiento periódico con adecuada adherencia al plan nutricional.',
      'TRATAMIENTO:',
      'Continuar plan de alimentación saludable, actividad física moderada y toma de medicamentos.',
      'FORMULACIÓN DE MEDICAMENTOS:',
      '1. Metformina Ficticia 850 mg tabletas · Tomar 1 tableta cada 12 horas por 90 días · Cantidad: 180',
      '2. Vitamina D3 Ficticia 2000 UI cápsulas · Tomar 1 cápsula cada 24 horas por 60 días · Cantidad: 60',
      'ÓRDENES PROCEDIMIENTOS:',
      '- Control por Endocrinología en 3 meses con resultados de control.',
      '- Revaloración laboratorio en 12 semanas.',
    ].join('\n');

    const res = parsearResumenAtencionPdf(resumenFicticio);
    expect(res).toMatchObject({
      fecha: '2026-08-14',
      tipoAtencion: 'Consulta externa',
      cups: '890301',
      especialidad: 'Endocrinología',
      profesional: 'Dra. Valentina Ficticia',
      institucion: 'HOSPITAL UNIVERSITARIO FICTICIO DEL VALLE',
      diagnosticoPrincipal: 'E119 - Trastorno metabólico sintético de prueba',
      confianza: 'ALTA',
      especieDetectada: null,
    });
    expect(res.analisis).toContain('adecuada adherencia');
    expect(res.tratamiento).toContain('actividad física moderada');

    expect(res.medicamentos).toHaveLength(2);
    expect(res.medicamentos[0]).toMatchObject({
      nombre: 'Metformina Ficticia',
      dosis: '850 mg',
      frecuenciaTipo: 'TWICE_DAILY',
      intervaloHoras: 12,
      duracionDias: 90,
      cantidad: 180,
      cantidadUnidad: 'tablets',
    });
    expect(res.medicamentos[1]).toMatchObject({
      nombre: 'Vitamina D3 Ficticia',
      dosis: '2000 UI',
      frecuenciaTipo: 'ONCE_DAILY',
      duracionDias: 60,
      cantidad: 60,
      cantidadUnidad: 'capsules',
    });

    expect(res.controles).toHaveLength(2);
    expect(res.controles[0]).toMatchObject({
      plazoTexto: 'en 3 meses',
      fechaObjetivo: '2026-11-14',
    });
    expect(res.controles[1]).toMatchObject({
      plazoTexto: 'en 12 semanas',
      fechaObjetivo: '2026-11-06',
    });
  });

  it('tolera un formato genérico alternativo con etiquetas distintas', () => {
    const generico = [
      'CLÍNICA SINTÉTICA CENTRAL',
      'Fecha atención: 2026-10-02',
      'Servicio: Medicina General',
      'Médico tratante: Dr. Andrés Ficticio',
      'Impresión diagnóstica: Cefalea tensional ficticia',
      'Plan de manejo: Hidratación y control médico en 1 mes si persisten síntomas.',
    ].join('\n');

    const res = parsearResumenAtencionPdf(generico);
    expect(res.fecha).toBe('2026-10-02');
    expect(res.especialidad).toBe('Medicina General');
    expect(res.profesional).toBe('Dr. Andrés Ficticio');
    expect(res.diagnosticoPrincipal).toBe('Cefalea tensional ficticia');
    expect(res.controles[0]).toMatchObject({
      plazoTexto: 'en 1 mes',
      fechaObjetivo: '2026-11-02',
    });
  });

  it('marca especie veterinaria y advierte para aislar de ficha humana', () => {
    const vet = [
      'CLINICA VETERINARIA FICTICIA',
      'Especie: Felino  Paciente: Bigotes',
      'Fecha: 05/09/2026',
      'Diagnóstico principal: Revisión preventiva veterinaria',
    ].join('\n');

    const res = parsearResumenAtencionPdf(vet);
    expect(res.especieDetectada).toBe('MASCOTA');
    expect(res.avisos.some((a) => /veterinarias/i.test(a))).toBe(true);
  });
});
