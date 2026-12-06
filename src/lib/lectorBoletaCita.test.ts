import { describe, it, expect } from 'vitest';
import { parsearBoletaCita } from './lectorBoletaCita';

describe('lectorBoletaCita · parser determinista offline de boletas de cita', () => {
  it('extrae todos los campos de una boleta institucional colombiana con datos ficticios', () => {
    const boletaFicticia = [
      'CLÍNICA FICTICIA DEL NORTE S.A.',
      'COMPROBANTE DE CITA MÉDICA',
      'Fecha de impresión: 01/12/2026',
      'Fecha cita: 18/12/2026',
      'Hora cita: 02:30 p.m.',
      'Especialidad: Cardiología',
      'Profesional: Dra. Carolina Ficticia',
      'Sede: Sede Principal Norte',
      'Dirección: Carrera 99 # 100 - 20',
      'Consultorio: 408 Torre B',
      'CUPS: 890301',
      'Clase de cita: Control',
      'Indicaciones: Traer últimos resultados de laboratorio y presentarse 20 minutos antes.',
      'En caso de no poder asistir, cancelar mínimo con 24 horas de anticipación.',
    ].join('\n');

    const res = parsearBoletaCita(boletaFicticia);
    expect(res).toMatchObject({
      fecha: '2026-12-18',
      hora: '14:30',
      especialidad: 'Cardiología',
      profesional: 'Dra. Carolina Ficticia',
      institucion: 'Sede Principal Norte',
      direccion: 'Carrera 99 # 100 - 20',
      consultorio: '408 Torre B',
      cups: '890301',
      claseCita: 'Control',
      motivo: 'Control · Cardiología',
      minutosAnticipacion: 20,
      especieDetectada: null,
      confianza: 'ALTA',
    });
    expect(res.politicaCancelacion).toContain('24 horas');
    expect(res.indicaciones).toContain('Consultorio: 408 Torre B');
    expect(res.indicaciones).toContain('CUPS: 890301');
  });

  it('tolera formatos libres de EPS sin etiquetas formales y convierte fecha en letras', () => {
    const textoLibre = [
      'Recordatorio de cita médica',
      'Su consulta de Medicina Interna con el Dr. Mateo Ficticio quedó asignada',
      'para el 22 de enero de 2027 a las 8:15 am en IPS Salud Ficticia Consultorio 205.',
      'Presentarse 15 minutos antes. Cancelar con 24 h de anticipación.',
    ].join('\n');

    const res = parsearBoletaCita(textoLibre);
    expect(res.fecha).toBe('2027-01-22');
    expect(res.hora).toBe('08:15');
    expect(res.especialidad).toBe('Medicina interna');
    expect(res.profesional).toBe('Mateo Ficticio');
    expect(res.minutosAnticipacion).toBe(15);
    expect(res.politicaCancelacion).toContain('24 h');
  });

  it('detecta marcas veterinarias y avisa incompatibilidad con ficha humana', () => {
    const boletaVet = [
      'CLÍNICA VETERINARIA SINTÉTICA',
      'Paciente: Nube   Especie: Canino   Raza: Criollo',
      'Fecha cita: 10/01/2027  Hora: 10:00 a.m.',
    ].join('\n');

    const res = parsearBoletaCita(boletaVet);
    expect(res.especieDetectada).toBe('MASCOTA');
    expect(res.avisos.some((a) => /veterinarias/i.test(a))).toBe(true);
  });

  it('avisa limpiamente cuando el texto no contiene datos de cita', () => {
    const res = parsearBoletaCita('Texto ilegible sin fechas ni especialidad');
    expect(res.confianza).toBe('BAJA');
    expect(res.avisos.length).toBeGreaterThan(0);
  });
});
