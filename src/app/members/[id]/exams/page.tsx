'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import EstadoError from '@/components/ui/EstadoError';
import EstadoVacio from '@/components/ui/EstadoVacio';
import EstadoCarga from '@/components/ui/EstadoCarga';
import Dialog from '@/components/ui/Dialog';
import { useRouter, useParams } from 'next/navigation';
import { useApp } from '@/context/AppContext';
import { useConfirmacion } from '@/context/Confirmacion';
import { useAviso } from '@/context/Avisos';
import {
  AlertTriangle,
  Beaker,
  Calendar,
  Info,
  Layers,
  PenLine,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import type { ExamResult, MedicalExam } from '@/domain/models';
import ComparativoHistorico, { ChipEstado } from '@/components/examenes/ComparativoHistorico';
import RegistroExamen, {
  EditorTramos,
  nuevaClaveVerificacion,
  tramosInicialesDesdeClasico,
  type DatosExamen,
} from '@/components/examenes/RegistroExamen';
import {
  codigoCanonico,
  construirComparativo,
  estaFueraDeRango,
  evaluarValorContraReferencia,
  fechaDeExamen,
  filaAResultado,
  filaDesdeResultado,
  formatearRangoLegible,
  normalizarUnidad,
  pistaFechaCorrupta,
  tramoATramoEditable,
  validarFilaDetallada,
  type FilaVerificacion,
  type PlantillaTramos,
  type ResultadoParaGuardar,
  type TramoEditable,
} from '@/lib/resultadosLaboratorio';
import { esValorFechaCorrupta } from '@/lib/mapeoFilas';
import { formatearFechaCortaEs } from '@/lib/edad';
import { fechaLocalHoy } from '@/lib/repositorioBackend';

function resumenResultadosExamen(resultados: ReadonlyArray<{ isAbnormal: boolean }>): string | null {
  if (resultados.length === 0) return null;
  const fuera = resultados.filter((r) => r.isAbnormal).length;
  return (
    `${resultados.length} ${resultados.length === 1 ? 'valor verificado' : 'valores verificados'}` +
    (fuera > 0
      ? `; ${fuera} fuera del rango impreso por el laboratorio.`
      : '; todos dentro del rango impreso por el laboratorio.')
  );
}

interface EdicionResultadoUnico {
  exam: MedicalExam;
  resultado: ExamResult;
  volverADetalle: boolean;
}

export default function ExamsPage() {
  const router = useRouter();
  const params = useParams();
  const id = params.id as string;
  const {
    user,
    members,
    exams,
    examResults,
    addExam,
    updateExam,
    updateExamResult,
    deleteExamResult,
    deleteExam,
    isLoading,
    capacidades,
  } = useApp();
  const confirmar = useConfirmacion();
  const avisar = useAviso();
  const puedeEscribir = capacidades.puedeEscribirClinico;

  const [showAddForm, setShowAddForm] = useState(false);
  const [selectedExamId, setSelectedExamId] = useState<string | null>(null);
  const [editingExamId, setEditingExamId] = useState<string | null>(null);
  const [edicionUnica, setEdicionUnica] = useState<EdicionResultadoUnico | null>(null);
  const [filaUnica, setFilaUnica] = useState<FilaVerificacion | null>(null);
  const [notaUnica, setNotaUnica] = useState('');
  const abiertoDesdeQueryRef = useRef(false);

  useEffect(() => {
    if (!isLoading && !user) {
      router.replace('/login');
    }
  }, [user, isLoading, router]);

  useEffect(() => {
    if (isLoading || !user || abiertoDesdeQueryRef.current) return;
    if (typeof window === 'undefined') return;
    const examParam = new URLSearchParams(window.location.search).get('examen');
    if (!examParam) {
      abiertoDesdeQueryRef.current = true;
      return;
    }
    const existe = exams.some((e) => e.id === examParam && e.memberId === id && !e.deletedAt);
    if (existe) {
      abiertoDesdeQueryRef.current = true;
      queueMicrotask(() => setSelectedExamId(examParam));
    }
  }, [exams, id, isLoading, user]);

  const validacionUnica = useMemo(
    () => (filaUnica ? validarFilaDetallada(filaUnica) : null),
    [filaUnica],
  );

  if (isLoading || !user) {
    return <EstadoCarga mensaje="Cargando tu expediente…" />;
  }

  const member = members.find((m) => m.id === id);

  if (!member) {
    return (
      <EstadoError
        variante="bloque"
        titulo="Familiar no encontrado"
        mensaje="Tu expediente se abrió correctamente, pero no hay ningún familiar con ese identificador. Puede que se haya eliminado, o que el enlace esté mal."
        accionSecundaria={{ etiqueta: 'Volver a la lista de familiares', href: '/members' }}
      />
    );
  }

  const selectedExam = selectedExamId
    ? exams.find((e) => e.id === selectedExamId && e.memberId === id && !e.deletedAt) ?? null
    : null;
  const editingExam = editingExamId
    ? exams.find((e) => e.id === editingExamId && e.memberId === id && !e.deletedAt) ?? null
    : null;

  const abrirEdicionResultadoUnico = (
    exam: MedicalExam,
    resultado: ExamResult,
    volverADetalle: boolean,
  ) => {
    if (!puedeEscribir) return;
    setSelectedExamId(null);
    setEdicionUnica({ exam, resultado, volverADetalle });
    setFilaUnica(filaDesdeResultado(resultado, nuevaClaveVerificacion()));
    setNotaUnica(exam.resultSummary ?? '');
  };

  const cerrarEdicionResultadoUnico = (reabrirDetalle = false) => {
    const examIdVolver = reabrirDetalle && edicionUnica?.volverADetalle ? edicionUnica.exam.id : null;
    setEdicionUnica(null);
    setFilaUnica(null);
    setNotaUnica('');
    if (examIdVolver) setSelectedExamId(examIdVolver);
  };

  const handleGuardar = (datos: DatosExamen, resultados: ResultadoParaGuardar[]) => {
    addExam(
      {
        memberId: id,
        examName: datos.examName,
        orderedBy: datos.orderedBy,
        orderedDate: datos.orderedDate,
        laboratory: datos.laboratory,
        status: 'COMPLETED',
        performedDate: datos.orderedDate,
        // Solo cuenta, no interpreta: la lectura clínica es del médico.
        resultSummary: datos.resultSummary ?? resumenResultadosExamen(resultados),
      },
      resultados,
    );
    setShowAddForm(false);
  };

  const handleGuardarEdicionExamen = (
    datos: DatosExamen,
    resultados: ResultadoParaGuardar[],
    idsEliminados: string[] = [],
  ) => {
    if (!editingExam) return;
    const examIdActual = editingExam.id;
    const previos = examResults[examIdActual] ?? [];
    const previoPorId = new Map(previos.map((r) => [r.id, r]));

    updateExam(
      examIdActual,
      {
        examName: datos.examName,
        orderedBy: datos.orderedBy,
        orderedDate: datos.orderedDate,
        performedDate: datos.orderedDate,
        laboratory: datos.laboratory,
        resultSummary: datos.resultSummary ?? resumenResultadosExamen(resultados),
      },
      resultados.map((r) => ({
        ...r,
        recordedAt: r.id ? previoPorId.get(r.id)?.recordedAt : undefined,
      })),
      idsEliminados,
    );
    setEditingExamId(null);
    setSelectedExamId(examIdActual);
    avisar('Examen actualizado correctamente.');
  };

  const handleGuardarResultadoUnico = (e: React.FormEvent) => {
    e.preventDefault();
    if (!puedeEscribir || !edicionUnica || !filaUnica || !validacionUnica) return;
    if (validacionUnica.errores.length > 0) return;

    const hoy = fechaLocalHoy();
    const filaMarcada: FilaVerificacion = { ...filaUnica, editada: true };
    const guardado = filaAResultado(filaMarcada, hoy);
    const actualizado: ExamResult = {
      ...edicionUnica.resultado,
      ...guardado,
      id: edicionUnica.resultado.id,
      examId: edicionUnica.exam.id,
      extractionConfidence: 'CORREGIDO',
    };

    updateExamResult(edicionUnica.exam.id, id, actualizado);

    const notaLimpia = notaUnica.trim() || null;
    if ((edicionUnica.exam.resultSummary ?? null) !== notaLimpia) {
      updateExam(edicionUnica.exam.id, { resultSummary: notaLimpia });
    }

    avisar(`Resultado de ${guardado.parameterName} actualizado.`);
    cerrarEdicionResultadoUnico(true);
  };

  const handleCorregirDesdeComparativo = (examId: string, claveSerie: string) => {
    if (!puedeEscribir) return;
    const exam = exams.find((e) => e.id === examId && e.memberId === id && !e.deletedAt);
    if (!exam) return;
    const lista = examResults[examId] ?? [];
    const coincidente =
      lista.find(
        (r) =>
          `${codigoCanonico(r.parameterName, 'HUMANO')}|${normalizarUnidad(r.unit)}` === claveSerie,
      ) ?? lista.find((r) => esValorFechaCorrupta(r.value));
    if (coincidente) {
      abrirEdicionResultadoUnico(exam, coincidente, false);
    } else {
      setEditingExamId(exam.id);
    }
  };

  const handleDarDeBajaResultado = async (exam: MedicalExam, res: ExamResult) => {
    if (!puedeEscribir) return;
    const ok = await confirmar({
      titulo: 'Dar de baja resultado',
      descripcion: `¿Seguro que deseas retirar «${res.parameterName}» del examen «${exam.examName}»? Quedará registro en auditoría sin borrar la historia.`,
      etiquetaConfirmar: 'Dar de baja',
      tono: 'peligro',
    });
    if (!ok) return;
    deleteExamResult(exam.id, id, res.id);
    avisar(`Resultado «${res.parameterName}» dado de baja.`);
  };

  const handleDarDeBajaExamen = async (exam: MedicalExam) => {
    if (!puedeEscribir) return;
    const ok = await confirmar({
      titulo: 'Dar de baja examen',
      descripcion: `¿Seguro que deseas dar de baja «${exam.examName}» y todos sus resultados asociados?`,
      etiquetaConfirmar: 'Dar de baja examen',
      tono: 'peligro',
    });
    if (!ok) return;
    setSelectedExamId(null);
    deleteExam(exam.id, id);
    avisar(`Examen «${exam.examName}» dado de baja.`);
  };

  const memberExams = exams
    .filter((e) => e.memberId === id && !e.deletedAt)
    .sort((a, b) => fechaDeExamen(b).localeCompare(fechaDeExamen(a)));

  // Las fichas de /members son personas: los rangos veterinarios nunca entran.
  const comparativo = construirComparativo(memberExams, examResults, id, { especie: 'HUMANO' });
  const currentResults = selectedExam ? (examResults[selectedExam.id] || []) : [];

  return (
    <div className="flex flex-col gap-6 pb-12">
      {/* Navigation Header */}
      {puedeEscribir && (
        <section className="flex justify-end items-center">
          <button
            onClick={() => setShowAddForm(true)}
            className="flex items-center gap-2 bg-teal-700 hover:bg-teal-800 active:bg-teal-900 text-white font-extrabold text-sm px-4 py-2.5 rounded-xl shadow-md active:translate-y-0.5 transition-all duration-200"
          >
            <Plus className="h-4 w-4" />
            <span>Registrar examen</span>
          </button>
        </section>
      )}

      {/* Header Info */}
      <section className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm">
        <h3 className="font-extrabold text-slate-900 text-base leading-tight mb-1">
          Exámenes de {member.fullName.split(' ')[0]}
        </h3>
        <p className="text-sm font-semibold text-slate-600">
          Resultados de laboratorio clínico y análisis diagnósticos.
        </p>
      </section>

      <ComparativoHistorico
        comparativo={comparativo}
        puedeEscribir={puedeEscribir}
        onCorregirResultado={puedeEscribir ? handleCorregirDesdeComparativo : undefined}
      />

      {/* Exams List */}
      <section className="flex flex-col gap-3.5" aria-label="Listado de exámenes">
        {memberExams.length === 0 ? (
          <EstadoVacio
            icono={Beaker}
            titulo="Sin exámenes clínicos"
            descripcion="Registra hemogramas, lipidogramas u otros análisis de laboratorio para ver las métricas de salud."
            accion={
              puedeEscribir
                ? { tipo: 'boton', etiqueta: 'Registrar examen', onClick: () => setShowAddForm(true) }
                : undefined
            }
          />
        ) : (
          memberExams.map((exam) => {
            const resultsForThis = examResults[exam.id] || [];
            const tieneCorrupto = resultsForThis.some((r) => esValorFechaCorrupta(r.value));
            const hasAlert = resultsForThis.some((r) => {
              if (esValorFechaCorrupta(r.value)) return false;
              const ev = evaluarValorContraReferencia(r.value, r.referenceRange, r.unit);
              return estaFueraDeRango(ev.estado) || (ev.estado === 'SIN_RANGO' && r.isAbnormal);
            });
            const fechaLegible = formatearFechaCortaEs(fechaDeExamen(exam)) || fechaDeExamen(exam);

            return (
              <button
                type="button"
                key={exam.id}
                onClick={() => setSelectedExamId(exam.id)}
                className="w-full text-left bg-white p-5 rounded-3xl border border-slate-100 shadow-sm hover:shadow-md transition-all duration-200 cursor-pointer flex flex-col gap-3 group"
              >
                <span className="flex justify-between items-start gap-2 w-full">
                  <span>
                    <span className="text-sm font-extrabold text-slate-800 group-hover:text-teal-700 transition-colors leading-tight mb-0.5 block">
                      {exam.examName}
                    </span>
                    <span className="text-[11px] text-slate-600 font-bold">
                      {[exam.orderedBy, exam.laboratory].filter(Boolean).join(' · ') || 'Sin laboratorio'}
                    </span>
                  </span>
                  <span className="flex flex-wrap items-center justify-end gap-1.5">
                    {tieneCorrupto && (
                      <span className="text-[10px] font-extrabold bg-amber-50 text-amber-900 px-2 py-0.5 rounded-full border border-amber-300 uppercase">
                        Valor por corregir
                      </span>
                    )}
                    {hasAlert ? (
                      <span className="text-[10px] font-extrabold bg-rose-50 text-rose-800 px-2 py-0.5 rounded-full border border-rose-200 uppercase">
                        Fuera de rango
                      </span>
                    ) : resultsForThis.length > 0 && !tieneCorrupto ? (
                      <span className="text-[10px] font-extrabold bg-emerald-50 text-emerald-800 px-2 py-0.5 rounded-full border border-emerald-200 uppercase">
                        En rango
                      </span>
                    ) : null}
                  </span>
                </span>

                {/* Details summary */}
                <span className="flex justify-between items-center w-full text-xs font-semibold text-slate-600 border-t border-slate-100 pt-3">
                  <span className="flex items-center gap-2">
                    <Calendar aria-hidden className="h-4 w-4 text-teal-700" />
                    <span>Realizado: {fechaLegible}</span>
                  </span>
                  <span className="text-[11px] font-extrabold text-teal-800 group-hover:translate-x-0.5 transition-transform flex items-center gap-0.5">
                    {resultsForThis.length} {resultsForThis.length === 1 ? 'valor' : 'valores'}{' '}
                    <Info aria-hidden className="h-3.5 w-3.5" />
                  </span>
                </span>

                {exam.resultSummary && (
                  <span className="block text-[11px] text-slate-700 font-medium bg-slate-50 p-2.5 rounded-xl border border-slate-100 leading-relaxed">
                    {exam.resultSummary}
                  </span>
                )}
              </button>
            );
          })
        )}
      </section>

      {/* Show Results Detail Modal */}
      <Dialog
        abierto={!!selectedExam}
        titulo="Resultados de Laboratorio"
        descripcion={selectedExam?.examName}
        ancho="lg"
        onCerrar={() => setSelectedExamId(null)}
      >
        {selectedExam && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-slate-700">
              <span>
                Fecha: <strong>{formatearFechaCortaEs(fechaDeExamen(selectedExam)) || fechaDeExamen(selectedExam)}</strong>
                {selectedExam.laboratory ? ` · ${selectedExam.laboratory}` : ''}
              </span>
              {selectedExam.orderedBy && <span>Ordenó: {selectedExam.orderedBy}</span>}
            </div>

            {selectedExam.resultSummary && (
              <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700">
                {selectedExam.resultSummary}
              </p>
            )}

            <div className="flex flex-col gap-3">
              {currentResults.length === 0 ? (
                <p className="text-xs text-slate-600 font-semibold text-center py-4">
                  No se capturaron métricas individuales.
                </p>
              ) : (
                currentResults.map((res) => {
                  const corrupto = esValorFechaCorrupta(res.value);
                  const pista = pistaFechaCorrupta(res.value);
                  const ev = evaluarValorContraReferencia(res.value, res.referenceRange, res.unit);
                  const refLegible = formatearRangoLegible(res.referenceRange);
                  const fuera =
                    !corrupto &&
                    (estaFueraDeRango(ev.estado) || (ev.estado === 'SIN_RANGO' && res.isAbnormal));
                  const precaucion = !corrupto && ev.estado === 'PRECAUCION';
                  return (
                    <div
                      key={res.id}
                      data-resultado-detalle={res.id}
                      className={`flex flex-col gap-2 p-3.5 rounded-2xl border ${
                        corrupto
                          ? 'bg-amber-50 border-amber-200 text-amber-900'
                          : precaucion
                            ? 'bg-amber-50/60 border-amber-200 text-amber-900'
                            : fuera
                              ? 'bg-rose-50/70 border-rose-200 text-rose-900'
                              : 'bg-slate-50/70 border-slate-200 text-slate-800'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h5 className="text-xs font-extrabold leading-tight">{res.parameterName}</h5>
                          <span className="text-[11px] text-slate-700 font-semibold block mt-0.5">
                            Ref.: {refLegible || 'sin rango'}
                          </span>
                          {!res.verifiedBy && (
                            <span className="text-[11px] text-slate-600 font-semibold block">
                              Sin verificar
                            </span>
                          )}
                        </div>
                        <div className="text-right flex flex-col items-end gap-1 shrink-0">
                          {corrupto ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-white px-2.5 py-0.5 text-[11px] font-extrabold text-amber-900">
                              <AlertTriangle aria-hidden className="h-3 w-3" />
                              Valor por corregir
                            </span>
                          ) : (
                            <>
                              <span className="text-sm font-black text-slate-900">
                                {res.value} <span className="text-[11px] font-semibold">{res.unit}</span>
                              </span>
                              <ChipEstado estado={ev.estado} etiqueta={ev.etiquetaEstado} />
                            </>
                          )}
                        </div>
                      </div>

                      {pista && (
                        <p className="text-[11px] font-semibold text-amber-900">{pista}</p>
                      )}

                      {puedeEscribir && (
                        <div className="flex flex-wrap justify-end gap-2 pt-1 border-t border-slate-200/70">
                          <button
                            type="button"
                            onClick={() => abrirEdicionResultadoUnico(selectedExam, res, true)}
                            aria-label={`${corrupto ? 'Corregir' : 'Editar'} resultado ${res.parameterName}`}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-extrabold text-slate-800 hover:bg-slate-100"
                          >
                            <PenLine aria-hidden className="h-3.5 w-3.5" />
                            {corrupto ? 'Corregir' : 'Editar'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDarDeBajaResultado(selectedExam, res)}
                            aria-label={`Dar de baja resultado ${res.parameterName}`}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 text-[11px] font-extrabold text-rose-800 hover:bg-rose-50"
                          >
                            <Trash2 aria-hidden className="h-3.5 w-3.5" />
                            Dar de baja
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {puedeEscribir && (
              <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    const objetivo = selectedExam.id;
                    setSelectedExamId(null);
                    setEditingExamId(objetivo);
                  }}
                  className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border border-teal-700 bg-teal-50 px-3 text-xs font-extrabold text-teal-900 hover:bg-teal-100"
                >
                  <PenLine aria-hidden className="h-4 w-4" />
                  Editar examen y resultados
                </button>
                <button
                  type="button"
                  onClick={() => handleDarDeBajaExamen(selectedExam)}
                  className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-rose-300 bg-white px-3 text-xs font-extrabold text-rose-800 hover:bg-rose-50"
                >
                  <Trash2 aria-hidden className="h-4 w-4" />
                  Dar de baja examen
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setSelectedExamId(null)}
              className="w-full h-11 bg-slate-800 hover:bg-slate-900 text-white font-extrabold text-xs rounded-xl"
            >
              Cerrar Resultados
            </button>
          </div>
        )}
      </Dialog>

      {/* Registro con bandeja de verificación (Bloque N) */}
      <Dialog
        abierto={showAddForm}
        titulo="Registrar examen clínico"
        descripcion="Sube el PDF, pega el texto o escribe los valores. Nada se guarda sin tu revisión."
        ancho="lg"
        onCerrar={() => setShowAddForm(false)}
      >
        {showAddForm && (
          <RegistroExamen
            especie="HUMANO"
            hoy={fechaLocalHoy()}
            onGuardar={handleGuardar}
            onCancelar={() => setShowAddForm(false)}
          />
        )}
      </Dialog>

      {/* Edición completa de examen y resultados */}
      <Dialog
        abierto={!!editingExam}
        titulo="Editar examen clínico"
        descripcion={editingExam?.examName}
        ancho="lg"
        onCerrar={() => setEditingExamId(null)}
      >
        {editingExam && (
          <RegistroExamen
            key={editingExam.id}
            especie="HUMANO"
            hoy={fechaLocalHoy()}
            modoEdicion
            examenInicial={editingExam}
            resultadosIniciales={examResults[editingExam.id] ?? []}
            onGuardar={handleGuardarEdicionExamen}
            onCancelar={() => setEditingExamId(null)}
          />
        )}
      </Dialog>

      {/* Edición / corrección rápida de un resultado individual */}
      <Dialog
        abierto={!!edicionUnica && !!filaUnica}
        titulo={
          edicionUnica && esValorFechaCorrupta(edicionUnica.resultado.value)
            ? 'Corregir valor histórico'
            : 'Editar resultado'
        }
        descripcion={
          edicionUnica ? `${edicionUnica.resultado.parameterName} · ${edicionUnica.exam.examName}` : undefined
        }
        ancho="lg"
        onCerrar={() => cerrarEdicionResultadoUnico(true)}
      >
        {edicionUnica && filaUnica && validacionUnica && (
          <form onSubmit={handleGuardarResultadoUnico} className="flex flex-col gap-4">
            {filaUnica.valorCorruptoOriginal && (
              <p role="note" className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-bold text-amber-900">
                <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{pistaFechaCorrupta(filaUnica.valorCorruptoOriginal)}</span>
              </p>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="flex flex-col gap-1 sm:col-span-3">
                <label htmlFor="edit-res-analito" className="text-[10px] font-extrabold uppercase text-slate-700">
                  Analito
                </label>
                <input
                  id="edit-res-analito"
                  value={filaUnica.analito}
                  onChange={(e) => setFilaUnica({ ...filaUnica, analito: e.target.value, editada: true })}
                  className="h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="edit-res-valor" className="text-[10px] font-extrabold uppercase text-slate-700">
                  Valor corregido
                </label>
                <input
                  id="edit-res-valor"
                  inputMode="decimal"
                  placeholder="Ej. 14,4"
                  value={filaUnica.valor}
                  onChange={(e) => setFilaUnica({ ...filaUnica, valor: e.target.value, editada: true })}
                  className="h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="edit-res-unidad" className="text-[10px] font-extrabold uppercase text-slate-700">
                  Unidad
                </label>
                <input
                  id="edit-res-unidad"
                  value={filaUnica.unidad}
                  onChange={(e) => setFilaUnica({ ...filaUnica, unidad: e.target.value, editada: true })}
                  className="h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900"
                />
              </div>

              <div className="flex flex-col gap-1">
                <span className="text-[10px] font-extrabold uppercase text-slate-700">Clasificación</span>
                <div className="flex h-10 items-center">
                  <ChipEstado estado={validacionUnica.estado} etiqueta={validacionUnica.etiquetaEstado} />
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[10px] font-extrabold uppercase text-slate-700">Rango de referencia</span>
                <div role="group" aria-label="Tipo de rango de referencia" className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5">
                  <button
                    type="button"
                    aria-pressed={filaUnica.modoRango !== 'tramos'}
                    onClick={() => {
                      const normal = (filaUnica.tramos ?? []).find((t) => t.nivel === 'NORMAL');
                      setFilaUnica({
                        ...filaUnica,
                        modoRango: 'clasico',
                        min: normal?.min ?? filaUnica.min,
                        max: normal?.max ?? filaUnica.max,
                        editada: true,
                      });
                    }}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-bold ${
                      filaUnica.modoRango !== 'tramos' ? 'bg-slate-800 text-white' : 'text-slate-700'
                    }`}
                  >
                    Rango clásico
                  </button>
                  <button
                    type="button"
                    aria-pressed={filaUnica.modoRango === 'tramos'}
                    onClick={() =>
                      setFilaUnica({
                        ...filaUnica,
                        modoRango: 'tramos',
                        tramos:
                          filaUnica.tramos && filaUnica.tramos.length >= 2
                            ? filaUnica.tramos
                            : tramosInicialesDesdeClasico(filaUnica.min, filaUnica.max, filaUnica.clave),
                        editada: true,
                      })
                    }
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-bold ${
                      filaUnica.modoRango === 'tramos' ? 'bg-teal-700 text-white' : 'text-slate-700'
                    }`}
                  >
                    <Layers aria-hidden className="h-3.5 w-3.5" />
                    Varios tramos
                  </button>
                </div>
              </div>

              {filaUnica.modoRango === 'tramos' ? (
                <EditorTramos
                  indiceFila={1}
                  tramos={filaUnica.tramos ?? []}
                  especie="HUMANO"
                  alertas={validacionUnica.alertasTramos}
                  onCambiarTramos={(nuevos: TramoEditable[]) =>
                    setFilaUnica({ ...filaUnica, tramos: nuevos, editada: true })
                  }
                  onAplicarPlantilla={(plantilla: PlantillaTramos) =>
                    setFilaUnica({
                      ...filaUnica,
                      analito: filaUnica.analito.trim() ? filaUnica.analito : plantilla.nombre,
                      unidad: filaUnica.unidad.trim() ? filaUnica.unidad : plantilla.unidad,
                      modoRango: 'tramos',
                      tramos: plantilla.tramos.map((t, idx) =>
                        tramoATramoEditable(t, `edit-tpl-${idx}-${Date.now()}`),
                      ),
                      editada: true,
                    })
                  }
                />
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-1">
                    <label htmlFor="edit-res-min" className="text-[10px] font-extrabold uppercase text-slate-700">
                      Mínimo / texto ref.
                    </label>
                    <input
                      id="edit-res-min"
                      value={filaUnica.min}
                      onChange={(e) => setFilaUnica({ ...filaUnica, min: e.target.value, editada: true })}
                      className="h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label htmlFor="edit-res-max" className="text-[10px] font-extrabold uppercase text-slate-700">
                      Máximo
                    </label>
                    <input
                      id="edit-res-max"
                      inputMode="decimal"
                      value={filaUnica.max}
                      onChange={(e) => setFilaUnica({ ...filaUnica, max: e.target.value, editada: true })}
                      className="h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="edit-res-notas" className="text-[10px] font-extrabold uppercase text-slate-700">
                Notas del examen (opcional)
              </label>
              <textarea
                id="edit-res-notas"
                rows={2}
                value={notaUnica}
                onChange={(e) => setNotaUnica(e.target.value)}
                className="rounded-xl border border-slate-300 bg-white p-3 text-xs font-semibold text-slate-900"
              />
            </div>

            {validacionUnica.errores.length > 0 && (
              <p role="alert" className="text-xs font-bold text-rose-800">
                {validacionUnica.errores.join(' ')}
              </p>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => cerrarEdicionResultadoUnico(true)}
                className="h-11 flex-1 rounded-xl border border-slate-300 text-xs font-extrabold text-slate-800 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={validacionUnica.errores.length > 0}
                className="flex h-11 flex-[2] items-center justify-center gap-1.5 rounded-xl bg-teal-700 text-xs font-extrabold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                <Save aria-hidden className="h-4 w-4" />
                Guardar corrección
              </button>
            </div>
          </form>
        )}
      </Dialog>
    </div>
  );
}
