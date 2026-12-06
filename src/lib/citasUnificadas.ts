/**
 * Unificación de Citas, Controles y Resumen Clínico de Atención
 * ═════════════════════════════════════════════════════════════
 *
 * Lógica pura y determinista (sin red ni dependencias de React):
 *   1. Formatea fechas de actualización clínica sin `Invalid Date`.
 *   2. Proyecta `CITAS` + `CONTROLES` humanos (excluyendo mascotas y registros
 *      dados de baja) en 3 etapas claras: Por agendar, Programadas, Completadas.
 *   3. Calcula fechas objetivo calendario-seguras (`YYYY-MM-DD`, sin desfase UTC-5)
 *      para seguimientos como «Control en 3 meses».
 *   4. Serializa y lee de forma legible el detalle clínico en `HISTORIAL` y las
 *      referencias `[orden:...]` / `[doc:...]` en `CONTROLES.notas`.
 */

import type {
  MedicalAppointment,
  MedicalHistoryEvent,
  MedicationPrescription,
  PeriodicCheckup,
} from '../domain/models';
import { formatearFechaCortaEs } from './edad';
import { normalizarFechaSolo } from './mapeoFilas';

export interface EntradaMedicamentoAtencion {
  name: string;
  dose: string;
  quantity?: number;
  quantityUnit?: MedicationPrescription['quantityUnit'];
  durationDays?: number;
  frequencyType?: MedicationPrescription['frequencyType'];
  frequencyIntervalHours?: number | null;
  instructions?: string | null;
}

export interface EntradaControlAtencion {
  checkupType: string;
  scheduledDate: string;
  notes?: string | null;
  responsibleEmail?: string | null;
}

export interface EntradaResumenAtencion {
  memberId: string;
  citaId?: string | null;
  soporteDocId?: string | null;
  fecha: string;
  especialidad: string;
  profesional?: string | null;
  institucion?: string | null;
  cups?: string | null;
  diagnosticoPrincipal: string;
  analisis?: string | null;
  tratamiento?: string | null;
  agregarDiagnosticoACronicas?: boolean;
  medicamentos?: EntradaMedicamentoAtencion[];
  controlesPorAgendar?: EntradaControlAtencion[];
}

export type EtapaCita = 'por-agendar' | 'programadas' | 'completadas';

export type UnidadPlazoControl = 'dias' | 'semanas' | 'meses' | 'anios';

export type RegistroCompletadoUnificado =
  | { tipo: 'cita'; id: string; fecha: string; item: MedicalAppointment }
  | { tipo: 'control'; id: string; fecha: string; item: PeriodicCheckup };

export interface CitasYControlesClasificados {
  porAgendar: PeriodicCheckup[];
  programadas: MedicalAppointment[];
  completadas: RegistroCompletadoUnificado[];
  canceladas: MedicalAppointment[];
  total: number;
}

export interface MetadatosNotaControl {
  textoLibre: string;
  ordenId: string | null;
  soporteDocId: string | null;
}

export interface ResumenAtencionParseado {
  especialidad: string;
  cups: string;
  diagnostico: string;
  analisis: string;
  tratamiento: string;
  medicamentos: string;
  seguimientos: string;
  soporteDocId: string | null;
  citaId: string | null;
}

const PAD = (n: number) => String(n).padStart(2, '0');

/**
 * Formatea una marca ISO o `YYYY-MM-DD` sin devolver jamás `Invalid Date`.
 */
export function formatearUltimaActualizacion(valor: string | null | undefined): string {
  const limpio = String(valor ?? '').trim();
  if (!limpio) return 'Sin actualizaciones registradas';
  const fechaSolo = normalizarFechaSolo(limpio);
  if (!fechaSolo) return 'Sin actualizaciones registradas';
  return formatearFechaCortaEs(fechaSolo) || 'Sin actualizaciones registradas';
}

/**
 * Aritmética pura de fechas calendario en hora local (`YYYY-MM-DD`).
 * Si se suman meses (p. ej. 31 de enero + 1 mes), ajusta al último día válido
 * del mes destino (28/29 de febrero) en lugar de saltar al mes siguiente.
 */
export function calcularFechaObjetivoControl(
  fechaBaseIso: string,
  cantidad: number,
  unidad: UnidadPlazoControl,
): string {
  const baseLimpia = normalizarFechaSolo(fechaBaseIso);
  if (!baseLimpia || !Number.isFinite(cantidad) || cantidad <= 0) {
    return baseLimpia ?? '';
  }
  const [anio, mes, dia] = baseLimpia.split('-').map(Number);
  const cant = Math.floor(cantidad);

  if (unidad === 'dias' || unidad === 'semanas') {
    const diasASumar = unidad === 'semanas' ? cant * 7 : cant;
    const d = new Date(anio, mes - 1, dia + diasASumar);
    return `${d.getFullYear()}-${PAD(d.getMonth() + 1)}-${PAD(d.getDate())}`;
  }

  const totalMeses = (anio * 12) + (mes - 1) + (unidad === 'anios' ? cant * 12 : cant);
  const nuevoAnio = Math.floor(totalMeses / 12);
  const nuevoMesIdx = totalMeses % 12;
  const ultimoDiaMes = new Date(nuevoAnio, nuevoMesIdx + 1, 0).getDate();
  const nuevoDia = Math.min(dia, ultimoDiaMes);
  return `${nuevoAnio}-${PAD(nuevoMesIdx + 1)}-${PAD(nuevoDia)}`;
}

/** Serializa una nota humana de `CONTROLES` conservando enlaces legibles a orden y documento. */
export function serializarNotaControl(entrada: {
  textoLibre?: string | null;
  ordenId?: string | null;
  soporteDocId?: string | null;
}): string | null {
  const texto = String(entrada.textoLibre ?? '')
    .replace(/\s*\[(orden|doc):[^\]]+\]/gi, '')
    .trim();
  const etiquetas: string[] = [];
  if (entrada.ordenId?.trim()) etiquetas.push(`[orden:${entrada.ordenId.trim()}]`);
  if (entrada.soporteDocId?.trim()) etiquetas.push(`[doc:${entrada.soporteDocId.trim()}]`);
  const unido = [texto, etiquetas.join(' ')].filter(Boolean).join(' ').trim();
  return unido || null;
}

/** Extrae el texto libre y los IDs vinculados `[orden:...]` / `[doc:...]` de `CONTROLES.results`. */
export function parsearNotaControl(notas: string | null | undefined): MetadatosNotaControl {
  const crudo = String(notas ?? '').trim();
  if (!crudo) return { textoLibre: '', ordenId: null, soporteDocId: null };
  const ordenMatch = crudo.match(/\[orden:([^\]]+)\]/i);
  const docMatch = crudo.match(/\[doc:([^\]]+)\]/i);
  const textoLibre = crudo.replace(/\s*\[(orden|doc):[^\]]+\]/gi, '').replace(/\s+/g, ' ').trim();
  return {
    textoLibre,
    ordenId: ordenMatch ? ordenMatch[1].trim() : null,
    soporteDocId: docMatch ? docMatch[1].trim() : null,
  };
}

function fechaHoraComparableCita(a: MedicalAppointment): string {
  const f = normalizarFechaSolo(a.date || a.scheduledAt) ?? '9999-12-31';
  const h = String(a.time ?? '').trim() ||
    (String(a.scheduledAt ?? '').includes('T') ? String(a.scheduledAt).split('T')[1].slice(0, 5) : '09:00');
  return `${f}T${h}`;
}

/**
 * Clasifica citas (`CITAS`) y controles humanos (`CONTROLES`) en las 3 etapas
 * unificadas de la vista de Citas. Conserva el 100 % de los controles históricos.
 */
export function clasificarCitasYControles(
  appointments: readonly MedicalAppointment[],
  checkups: readonly PeriodicCheckup[],
  memberId: string,
): CitasYControlesClasificados {
  const citasActivas = (appointments ?? []).filter(
    (a) =>
      a.memberId === memberId &&
      !a.deletedAt &&
      (a.retentionStatus || 'ACTIVE') !== 'PURGED',
  );

  const controlesActivos = (checkups ?? []).filter(
    (c) =>
      c.memberId === memberId &&
      !c.deletedAt &&
      !String(c.checkupType ?? '').toUpperCase().startsWith('VET_'),
  );

  const porAgendar = controlesActivos
    .filter((c) => c.status !== 'COMPLETED' && c.status !== 'CANCELLED')
    .slice()
    .sort((a, b) => (a.scheduledDate || '9999-12-31').localeCompare(b.scheduledDate || '9999-12-31'));

  const programadas = citasActivas
    .filter((a) => a.status === 'SCHEDULED' || a.status === 'OVERDUE' || a.status === 'IN_FOLLOW_UP')
    .slice()
    .sort((a, b) => fechaHoraComparableCita(a).localeCompare(fechaHoraComparableCita(b)));

  const completadas: RegistroCompletadoUnificado[] = [
    ...citasActivas
      .filter((a) => a.status === 'COMPLETED')
      .map((item) => ({
        tipo: 'cita' as const,
        id: item.id,
        fecha: normalizarFechaSolo(item.completedAt || item.date || item.scheduledAt) ?? '',
        item,
      })),
    ...controlesActivos
      .filter((c) => c.status === 'COMPLETED')
      .map((item) => ({
        tipo: 'control' as const,
        id: item.id,
        fecha: normalizarFechaSolo(item.completedDate || item.scheduledDate) ?? '',
        item,
      })),
  ].sort((a, b) => b.fecha.localeCompare(a.fecha));

  const canceladas = citasActivas
    .filter((a) => a.status === 'CANCELLED')
    .slice()
    .sort((a, b) => fechaHoraComparableCita(b).localeCompare(fechaHoraComparableCita(a)));

  return {
    porAgendar,
    programadas,
    completadas,
    canceladas,
    total: porAgendar.length + programadas.length + completadas.length,
  };
}

/** Serializa en texto legible el resumen de una atención para guardarlo en `HISTORIAL.descripcion`. */
export function serializarResumenAtencion(entrada: {
  especialidad?: string | null;
  institucion?: string | null;
  cups?: string | null;
  diagnosticoPrincipal?: string | null;
  analisis?: string | null;
  tratamiento?: string | null;
  medicamentosResumen?: string | null;
  seguimientosResumen?: string | null;
  soporteDocId?: string | null;
  citaId?: string | null;
}): string {
  const limpiar = (v: string | null | undefined) =>
    String(v ?? '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  const lineas: string[] = [];
  if (limpiar(entrada.especialidad)) lineas.push(`Especialidad: ${limpiar(entrada.especialidad)}`);
  if (limpiar(entrada.institucion)) lineas.push(`Institución: ${limpiar(entrada.institucion)}`);
  if (limpiar(entrada.cups)) lineas.push(`CUPS: ${limpiar(entrada.cups)}`);
  if (limpiar(entrada.diagnosticoPrincipal)) lineas.push(`Diagnóstico: ${limpiar(entrada.diagnosticoPrincipal)}`);
  if (limpiar(entrada.analisis)) lineas.push(`Análisis: ${limpiar(entrada.analisis)}`);
  if (limpiar(entrada.tratamiento)) lineas.push(`Tratamiento: ${limpiar(entrada.tratamiento)}`);
  if (limpiar(entrada.medicamentosResumen)) lineas.push(`Medicamentos: ${limpiar(entrada.medicamentosResumen)}`);
  if (limpiar(entrada.seguimientosResumen)) lineas.push(`Seguimientos: ${limpiar(entrada.seguimientosResumen)}`);
  if (limpiar(entrada.soporteDocId)) lineas.push(`Soporte: [doc:${limpiar(entrada.soporteDocId)}]`);
  if (limpiar(entrada.citaId)) lineas.push(`Cita: [cita:${limpiar(entrada.citaId)}]`);
  return lineas.join('\n');
}

/** Reconstruye los campos estructurados de un evento guardado en `HISTORIAL`. */
export function parsearResumenAtencion(ev: Pick<MedicalHistoryEvent, 'eventType' | 'title' | 'description' | 'relatedEntityId'>): ResumenAtencionParseado {
  const desc = String(ev.description ?? '');
  const campo = (etiqueta: string): string => {
    const m = desc.match(new RegExp(`^${etiqueta}\\s*:\\s*(.+)$`, 'im'));
    return m ? m[1].trim() : '';
  };
  const docMatch = desc.match(/\[doc:([^\]]+)\]/i);
  const citaMatch = desc.match(/\[cita:([^\]]+)\]/i);

  return {
    especialidad: campo('Especialidad') || ev.title,
    cups: campo('CUPS'),
    diagnostico: campo('Diagnóstico'),
    analisis: campo('Análisis'),
    tratamiento: campo('Tratamiento') || (!campo('Diagnóstico') ? desc.replace(/\s*\[(doc|cita):[^\]]+\]/gi, '').trim() : ''),
    medicamentos: campo('Medicamentos'),
    seguimientos: campo('Seguimientos'),
    soporteDocId: docMatch ? docMatch[1].trim() : (ev.eventType === 'DOCUMENT' ? ev.relatedEntityId ?? null : null),
    citaId: citaMatch ? citaMatch[1].trim() : (ev.eventType === 'APPOINTMENT' ? ev.relatedEntityId ?? null : null),
  };
}

export function esEventoAtencionClinica(ev: MedicalHistoryEvent): boolean {
  if (ev.deletedAt) return false;
  return ev.eventType === 'CLINICAL_VISIT' || ev.eventType === 'APPOINTMENT';
}
