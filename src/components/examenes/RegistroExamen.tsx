'use client';

/**
 * Registro y edición de un examen con bandeja de verificación (Bloque N + Fase C).
 *
 * Tres maneras de traer los valores —PDF, texto pegado o a mano— más modo
 * edición sobre exámenes ya guardados, y una sola forma de persistirlos:
 * pasando por la tabla editable con soporte para rango clásico (mín–máx) o
 * varios tramos (3 o más niveles) y marcando la revisión humana.
 */

import React, { useId, useMemo, useState } from 'react';
import { FileUp, ClipboardPaste, PenLine, Plus, Trash2, AlertTriangle, Save, Layers } from 'lucide-react';
import { ChipEstado } from './ComparativoHistorico';
import type { ExamResult, MedicalExam } from '@/domain/models';
import {
  ETIQUETA_CONFIANZA,
  especieIncompatible,
  fechaDeExamen,
  filaAResultado,
  filaDesdeExtraida,
  filaDesdeResultado,
  filaVacia,
  obtenerPlantillasTramos,
  parsearInforme,
  pistaFechaCorrupta,
  tramoATramoEditable,
  validarFilaDetallada,
  type AlertaTramos,
  type Especie,
  type FilaVerificacion,
  type NivelTramo,
  type OperadorTramo,
  type PlantillaTramos,
  type ResultadoParaGuardar,
  type TramoEditable,
} from '@/lib/resultadosLaboratorio';
import { excedeTamanoPdf, extraerTextoPdf, type ResultadoPdf } from '@/lib/extraerTextoPdf';

export interface DatosExamen {
  examName: string;
  orderedDate: string;
  orderedBy: string | null;
  laboratory: string | null;
  resultSummary?: string | null;
}

export interface RegistroExamenProps {
  especie: Especie;
  hoy: string;
  modoEdicion?: boolean;
  examenInicial?: MedicalExam;
  resultadosIniciales?: ExamResult[];
  onGuardar: (examen: DatosExamen, resultados: ResultadoParaGuardar[], idsEliminados?: string[]) => void;
  onCancelar: () => void;
}

type Modo = 'pdf' | 'texto' | 'manual';

const MENSAJES_PDF: Record<Exclude<ResultadoPdf['estado'], 'ok'>, string> = {
  sin_texto: 'El PDF no tiene texto que se pueda leer (parece escaneado). Pega el texto o agrega los valores a mano.',
  ilegible: 'No se pudo leer el PDF: puede estar dañado o protegido con contraseña. Pega el texto o agrega los valores a mano.',
  demasiado_grande: 'El archivo supera los 8 MB.',
};

const CAMPO =
  'h-11 px-4 bg-white border border-slate-300 focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20 rounded-xl text-xs font-semibold text-slate-900 placeholder:text-slate-500 outline-none transition-colors';
const CELDA =
  'h-9 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-900 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20';

const OPERADORES_TRAMO: ReadonlyArray<{ valor: OperadorTramo; etiqueta: string }> = [
  { valor: '<', etiqueta: 'Menor que (<)' },
  { valor: '<=', etiqueta: 'Menor o igual (<=)' },
  { valor: 'entre', etiqueta: 'Entre (mín - máx)' },
  { valor: '>=', etiqueta: 'Mayor o igual (>=)' },
  { valor: '>', etiqueta: 'Mayor que (>)' },
];

const NIVELES_TRAMO: ReadonlyArray<{ valor: NivelTramo; etiqueta: string }> = [
  { valor: 'NORMAL', etiqueta: 'Normal' },
  { valor: 'PRECAUCION', etiqueta: 'Precaución' },
  { valor: 'ALTERADO', etiqueta: 'Alterado' },
];

let contador = 0;
export const nuevaClaveVerificacion = () => `fila-${Date.now()}-${contador++}`;

export function tramosInicialesDesdeClasico(min: string, max: string, prefijo: string): TramoEditable[] {
  const tieneMin = min.trim().length > 0;
  const tieneMax = max.trim().length > 0;
  if (tieneMin && tieneMax) {
    return [
      { clave: `${prefijo}-t0`, operador: '<', min: '', max: min.trim(), etiqueta: 'Bajo', nivel: 'PRECAUCION' },
      { clave: `${prefijo}-t1`, operador: 'entre', min: min.trim(), max: max.trim(), etiqueta: 'Normal', nivel: 'NORMAL' },
      { clave: `${prefijo}-t2`, operador: '>', min: max.trim(), max: '', etiqueta: 'Alto', nivel: 'ALTERADO' },
    ];
  }
  const corte = max.trim() || min.trim() || '5';
  return [
    { clave: `${prefijo}-t0`, operador: '<', min: '', max: corte, etiqueta: 'Normal', nivel: 'NORMAL' },
    { clave: `${prefijo}-t1`, operador: 'entre', min: corte, max: corte, etiqueta: 'Precaución', nivel: 'PRECAUCION' },
    { clave: `${prefijo}-t2`, operador: '>', min: corte, max: '', etiqueta: 'Alto', nivel: 'ALTERADO' },
  ];
}

export interface EditorTramosProps {
  indiceFila: number;
  tramos: TramoEditable[];
  especie: Especie;
  alertas: AlertaTramos[];
  onCambiarTramos: (nuevos: TramoEditable[]) => void;
  onAplicarPlantilla?: (plantilla: PlantillaTramos) => void;
}

/**
 * Editor reutilizable de bandas múltiples de referencia (<, <=, entre, >=, >).
 * Para `MASCOTA`, `obtenerPlantillasTramos` retorna `[]` (aislamiento de especie).
 */
export function EditorTramos({
  indiceFila,
  tramos,
  especie,
  alertas,
  onCambiarTramos,
  onAplicarPlantilla,
}: EditorTramosProps) {
  const plantillas = useMemo(() => obtenerPlantillasTramos(especie), [especie]);

  const actualizarTramo = (claveTramo: string, parches: Partial<TramoEditable>) => {
    onCambiarTramos(
      tramos.map((t) => (t.clave === claveTramo ? { ...t, ...parches } : t)),
    );
  };

  const agregarTramo = () => {
    onCambiarTramos([
      ...tramos,
      {
        clave: nuevaClaveVerificacion(),
        operador: 'entre',
        min: '',
        max: '',
        etiqueta: 'Nuevo nivel',
        nivel: 'PRECAUCION',
      },
    ]);
  };

  const quitarTramo = (claveTramo: string) => {
    onCambiarTramos(tramos.filter((t) => t.clave !== claveTramo));
  };

  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3">
      {plantillas.length > 0 && onAplicarPlantilla && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-bold text-slate-700">Plantillas editables:</span>
          {plantillas.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => onAplicarPlantilla(p)}
              className="rounded-lg border border-teal-200 bg-white px-2.5 py-1 text-[11px] font-extrabold text-teal-800 hover:bg-teal-50"
            >
              {p.nombre} ({p.unidad})
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-col gap-2">
        {tramos.map((t, idx) => {
          const nt = idx + 1;
          const pref = `Fila ${indiceFila}, tramo ${nt}`;
          const muestraMin = t.operador === 'entre' || t.operador === '>=' || t.operador === '>';
          const muestraMax = t.operador === 'entre' || t.operador === '<' || t.operador === '<=';
          return (
            <div key={t.clave} data-tramo-fila={`${indiceFila}-${nt}`} className="grid grid-cols-1 gap-1.5 sm:grid-cols-12 items-center">
              <div className="sm:col-span-3">
                <select
                  aria-label={`${pref}: operador`}
                  value={t.operador}
                  onChange={(e) => actualizarTramo(t.clave, { operador: e.target.value as OperadorTramo })}
                  className={CELDA}
                >
                  {OPERADORES_TRAMO.map((op) => (
                    <option key={op.valor} value={op.valor}>{op.etiqueta}</option>
                  ))}
                </select>
              </div>
              <div className="flex gap-1.5 sm:col-span-3">
                {muestraMin && (
                  <input
                    aria-label={`${pref}: ${t.operador === 'entre' ? 'mínimo' : 'límite inferior'}`}
                    placeholder={t.operador === 'entre' ? 'Mín.' : 'Desde'}
                    value={t.min}
                    inputMode="decimal"
                    onChange={(e) => actualizarTramo(t.clave, { min: e.target.value })}
                    className={CELDA}
                  />
                )}
                {muestraMax && (
                  <input
                    aria-label={`${pref}: ${t.operador === 'entre' ? 'máximo' : 'límite superior'}`}
                    placeholder={t.operador === 'entre' ? 'Máx.' : 'Hasta'}
                    value={t.max}
                    inputMode="decimal"
                    onChange={(e) => actualizarTramo(t.clave, { max: e.target.value })}
                    className={CELDA}
                  />
                )}
              </div>
              <div className="sm:col-span-3">
                <input
                  aria-label={`${pref}: etiqueta`}
                  placeholder="Ej. Pre-diabetes"
                  value={t.etiqueta}
                  onChange={(e) => actualizarTramo(t.clave, { etiqueta: e.target.value })}
                  className={CELDA}
                />
              </div>
              <div className="sm:col-span-2">
                <select
                  aria-label={`${pref}: nivel`}
                  value={t.nivel}
                  onChange={(e) => actualizarTramo(t.clave, { nivel: e.target.value as NivelTramo })}
                  className={CELDA}
                >
                  {NIVELES_TRAMO.map((nv) => (
                    <option key={nv.valor} value={nv.valor}>{nv.etiqueta}</option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-1 flex justify-end">
                <button
                  type="button"
                  onClick={() => quitarTramo(t.clave)}
                  disabled={tramos.length <= 2}
                  aria-label={`Quitar tramo ${nt} de fila ${indiceFila}`}
                  className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-700 hover:bg-rose-50 hover:text-rose-800 disabled:opacity-40"
                >
                  <Trash2 aria-hidden className="h-4 w-4" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={agregarTramo}
          className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-extrabold text-slate-800 hover:bg-slate-100"
        >
          <Plus aria-hidden className="h-3.5 w-3.5" /> Agregar tramo
        </button>
        <span className="text-[11px] font-semibold text-slate-600">
          Acepta coma o punto decimal (ej. 5,7 o 5.7).
        </span>
      </div>

      {alertas.length > 0 && (
        <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-2.5">
          <ul className="flex flex-col gap-1">
            {alertas.map((a, idx) => (
              <li key={`${a.tipo}-${idx}`} className="flex items-start gap-1.5 text-[11px] font-bold text-amber-900">
                <AlertTriangle aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{a.mensaje}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export default function RegistroExamen({
  especie,
  hoy,
  modoEdicion = false,
  examenInicial,
  resultadosIniciales,
  onGuardar,
  onCancelar,
}: RegistroExamenProps) {
  const ids = useId();
  const [examName, setExamName] = useState(() => examenInicial?.examName ?? '');
  const [orderedDate, setOrderedDate] = useState(() =>
    examenInicial ? (fechaDeExamen(examenInicial) || hoy) : hoy,
  );
  const [fechaTocada, setFechaTocada] = useState(Boolean(examenInicial));
  const [orderedBy, setOrderedBy] = useState(() => examenInicial?.orderedBy ?? '');
  const [laboratory, setLaboratory] = useState(() => examenInicial?.laboratory ?? '');
  const [resultSummary, setResultSummary] = useState(() => examenInicial?.resultSummary ?? '');

  const [modo, setModo] = useState<Modo>(modoEdicion ? 'manual' : 'pdf');
  const [texto, setTexto] = useState('');
  const [leyendo, setLeyendo] = useState(false);
  const [errorFuente, setErrorFuente] = useState<string | null>(null);
  const [avisos, setAvisos] = useState<string[]>([]);
  const [bloqueoEspecie, setBloqueoEspecie] = useState(false);
  const [filas, setFilas] = useState<FilaVerificacion[]>(() =>
    modoEdicion && resultadosIniciales
      ? resultadosIniciales.map((r) => filaDesdeResultado(r, nuevaClaveVerificacion()))
      : [],
  );
  const [revisado, setRevisado] = useState(false);
  const [lectura, setLectura] = useState<string | null>(null);

  const validaciones = useMemo(() => filas.map(validarFilaDetallada), [filas]);
  const hayErrores = validaciones.some((v) => v.errores.length > 0);
  const puedeGuardar =
    examName.trim().length > 0 &&
    orderedDate.length === 10 &&
    !bloqueoEspecie &&
    !hayErrores &&
    (filas.length === 0 || revisado);

  const analizar = (contenido: string, origen: string) => {
    const informe = parsearInforme(contenido, especie);
    const bloqueado = especieIncompatible(informe, especie);
    setBloqueoEspecie(bloqueado);
    setAvisos(informe.avisos);
    setRevisado(false);
    if (bloqueado) {
      setFilas([]);
      setLectura(null);
      return;
    }
    setFilas(informe.filas.map((f) => filaDesdeExtraida(f, nuevaClaveVerificacion())));
    if (informe.fecha && !fechaTocada) setOrderedDate(informe.fecha);
    if (informe.laboratorio && !laboratory.trim()) setLaboratory(informe.laboratorio);
    setLectura(
      `${origen}: ${informe.filas.length} ${informe.filas.length === 1 ? 'valor reconocido' : 'valores reconocidos'}` +
        `${informe.fecha ? `, fecha de muestra ${informe.fecha}` : ''}. Revísalos uno por uno antes de guardar.`,
    );
  };

  const alElegirPdf = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const archivo = e.target.files?.[0];
    e.target.value = '';
    setErrorFuente(null);
    if (!archivo) return;
    if (excedeTamanoPdf(archivo.size)) {
      setErrorFuente(MENSAJES_PDF.demasiado_grande);
      return;
    }
    setLeyendo(true);
    try {
      const r = await extraerTextoPdf(new Uint8Array(await archivo.arrayBuffer()), undefined, { conLineas: true });
      if (r.estado === 'ok') {
        setTexto(r.texto);
        analizar(r.texto, `«${archivo.name}»`);
      } else {
        setErrorFuente(MENSAJES_PDF[r.estado]);
      }
    } catch {
      setErrorFuente(MENSAJES_PDF.ilegible);
    } finally {
      setLeyendo(false);
    }
  };

  const cambiarFila = (
    clave: string,
    campo: 'analito' | 'valor' | 'unidad' | 'min' | 'max',
    valor: string,
  ) => {
    setRevisado(false);
    setFilas((prev) => prev.map((f) => (f.clave === clave ? { ...f, [campo]: valor, editada: true } : f)));
  };

  const cambiarModoRango = (clave: string, nuevoModo: 'clasico' | 'tramos') => {
    setRevisado(false);
    setFilas((prev) =>
      prev.map((f) => {
        if (f.clave !== clave) return f;
        if (nuevoModo === 'tramos') {
          const tramos =
            f.tramos && f.tramos.length >= 2
              ? f.tramos
              : tramosInicialesDesdeClasico(f.min, f.max, f.clave);
          return { ...f, modoRango: 'tramos', tramos, editada: true };
        }
        const normal = (f.tramos ?? []).find((t) => t.nivel === 'NORMAL');
        return {
          ...f,
          modoRango: 'clasico',
          min: normal?.min ?? f.min,
          max: normal?.max ?? f.max,
          editada: true,
        };
      }),
    );
  };

  const cambiarTramosFila = (clave: string, nuevosTramos: TramoEditable[]) => {
    setRevisado(false);
    setFilas((prev) =>
      prev.map((f) => (f.clave === clave ? { ...f, tramos: nuevosTramos, editada: true } : f)),
    );
  };

  const aplicarPlantillaAFila = (clave: string, plantilla: PlantillaTramos) => {
    setRevisado(false);
    setFilas((prev) =>
      prev.map((f) => {
        if (f.clave !== clave) return f;
        return {
          ...f,
          analito: f.analito.trim() ? f.analito : plantilla.nombre,
          unidad: f.unidad.trim() ? f.unidad : plantilla.unidad,
          modoRango: 'tramos',
          tramos: plantilla.tramos.map((t, idx) =>
            tramoATramoEditable(t, `${f.clave}-tpl-${idx}-${Date.now()}`),
          ),
          editada: true,
        };
      }),
    );
  };

  const agregarFila = () => {
    setRevisado(false);
    setFilas((prev) => [...prev, filaVacia(nuevaClaveVerificacion())]);
  };

  const quitarFila = (clave: string) => {
    setRevisado(false);
    setFilas((prev) => prev.filter((f) => f.clave !== clave));
  };

  const guardar = (e: React.FormEvent) => {
    e.preventDefault();
    if (!puedeGuardar) return;
    const idsVigentes = new Set(filas.map((f) => f.id).filter((id): id is string => Boolean(id)));
    const idsEliminados =
      modoEdicion && resultadosIniciales
        ? resultadosIniciales.map((r) => r.id).filter((id) => !idsVigentes.has(id))
        : [];
    onGuardar(
      {
        examName: examName.trim(),
        orderedDate,
        orderedBy: orderedBy.trim() || null,
        laboratory: laboratory.trim() || null,
        resultSummary: resultSummary.trim() || null,
      },
      filas.map((f) => filaAResultado(f, hoy)),
      idsEliminados,
    );
  };

  const MODOS: { id: Modo; etiqueta: string; Icono: typeof FileUp }[] = [
    { id: 'pdf', etiqueta: 'Subir PDF', Icono: FileUp },
    { id: 'texto', etiqueta: 'Pegar texto', Icono: ClipboardPaste },
    { id: 'manual', etiqueta: 'A mano', Icono: PenLine },
  ];

  return (
    <form onSubmit={guardar} className="flex flex-col gap-4" aria-describedby={!modoEdicion ? `${ids}-privacidad` : undefined}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <label htmlFor={`${ids}-nombre`} className="text-[10px] font-extrabold uppercase text-slate-700">Nombre del examen</label>
          <input id={`${ids}-nombre`} type="text" required value={examName} onChange={(e) => setExamName(e.target.value)}
            placeholder="Ej. Perfil lipídico, Hemograma completo" className={CAMPO} />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${ids}-fecha`} className="text-[10px] font-extrabold uppercase text-slate-700">Fecha de la muestra</label>
          <input id={`${ids}-fecha`} type="date" required value={orderedDate}
            onChange={(e) => { setOrderedDate(e.target.value); setFechaTocada(true); }} className={CAMPO} />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${ids}-lab`} className="text-[10px] font-extrabold uppercase text-slate-700">Laboratorio (opcional)</label>
          <input id={`${ids}-lab`} type="text" value={laboratory} onChange={(e) => setLaboratory(e.target.value)}
            placeholder="Ej. Laboratorio Clínico Niza" className={CAMPO} />
        </div>
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <label htmlFor={`${ids}-medico`} className="text-[10px] font-extrabold uppercase text-slate-700">Médico que ordena (opcional)</label>
          <input id={`${ids}-medico`} type="text" value={orderedBy} onChange={(e) => setOrderedBy(e.target.value)}
            placeholder="Ej. Dr. Ramírez" className={CAMPO} />
        </div>
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <label htmlFor={`${ids}-notas`} className="text-[10px] font-extrabold uppercase text-slate-700">Notas del examen (opcional)</label>
          <textarea
            id={`${ids}-notas`}
            rows={2}
            value={resultSummary}
            onChange={(e) => setResultSummary(e.target.value)}
            placeholder="Observaciones del informe o indicaciones para el control (opcional)"
            className="rounded-xl border border-slate-300 bg-white p-3 text-xs font-semibold text-slate-900 placeholder:text-slate-500 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20"
          />
        </div>
      </div>

      {!modoEdicion && (
        <fieldset className="flex flex-col gap-3 rounded-2xl border border-slate-200 p-3">
          <legend className="px-1 text-[10px] font-black uppercase text-slate-800">Valores del informe</legend>
          <p id={`${ids}-privacidad`} className="text-[11px] font-semibold text-slate-700">
            El PDF se lee en este dispositivo: no se sube ni se envía a ningún servicio.
          </p>

          <div role="group" aria-label="Cómo traer los valores" className="grid grid-cols-3 gap-2">
            {MODOS.map(({ id, etiqueta, Icono }) => (
              <button key={id} type="button" aria-pressed={modo === id} onClick={() => setModo(id)}
                className={`flex h-10 items-center justify-center gap-1.5 rounded-xl border text-[11px] font-extrabold transition-colors ${
                  modo === id ? 'border-teal-700 bg-teal-700 text-white' : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                }`}>
                <Icono aria-hidden className="h-4 w-4" />
                {etiqueta}
              </button>
            ))}
          </div>

          {modo === 'pdf' && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${ids}-pdf`} className="text-[10px] font-extrabold uppercase text-slate-700">Informe en PDF (hasta 8 MB)</label>
              <input id={`${ids}-pdf`} type="file" accept="application/pdf,.pdf" onChange={alElegirPdf} disabled={leyendo}
                className="text-xs font-semibold text-slate-700 file:mr-3 file:rounded-lg file:border-0 file:bg-teal-50 file:px-3 file:py-2 file:text-xs file:font-extrabold file:text-teal-800" />
              {leyendo && <p role="status" className="text-xs font-semibold text-slate-700">Leyendo el PDF…</p>}
            </div>
          )}

          {modo === 'texto' && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${ids}-texto`} className="text-[10px] font-extrabold uppercase text-slate-700">Texto del informe</label>
              <textarea id={`${ids}-texto`} rows={6} value={texto} onChange={(e) => setTexto(e.target.value)}
                placeholder={'GLUCOSA 95 mg/dL 70 - 100\nCOLESTEROL TOTAL 193 mg/dL 80 - 200'}
                className="rounded-xl border border-slate-300 bg-white p-3 font-mono text-xs text-slate-900 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20" />
              <button type="button" onClick={() => { setErrorFuente(null); analizar(texto, 'Texto pegado'); }} disabled={!texto.trim()}
                className="h-10 self-start rounded-xl bg-slate-800 px-4 text-xs font-extrabold text-white hover:bg-slate-900 disabled:opacity-50">
                Leer valores del texto
              </button>
            </div>
          )}

          {modo === 'manual' && filas.length === 0 && (
            <p className="text-xs font-semibold text-slate-700">Agrega una fila por cada valor del informe.</p>
          )}

          {errorFuente && <p role="alert" className="text-xs font-bold text-rose-800">{errorFuente}</p>}
          {lectura && <p role="status" className="text-xs font-semibold text-teal-800">{lectura}</p>}
          {avisos.length > 0 && (
            <ul className="flex flex-col gap-1 rounded-xl border border-amber-200 bg-amber-50 p-2.5" aria-label="Avisos de la lectura">
              {avisos.map((a) => (
                <li key={a} className="flex items-start gap-1.5 text-[11px] font-bold text-amber-900">
                  <AlertTriangle aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />{a}
                </li>
              ))}
            </ul>
          )}
        </fieldset>
      )}

      <section aria-labelledby={`${ids}-bandeja`} className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h4 id={`${ids}-bandeja`} className="text-[10px] font-black uppercase text-slate-800">
            Verificación ({filas.length} {filas.length === 1 ? 'valor' : 'valores'})
          </h4>
          <button type="button" onClick={agregarFila} disabled={bloqueoEspecie}
            className="flex h-9 items-center gap-1 rounded-xl border border-slate-300 px-3 text-[11px] font-extrabold text-slate-800 hover:bg-slate-50 disabled:opacity-50">
            <Plus aria-hidden className="h-4 w-4" /> Agregar fila
          </button>
        </div>

        {filas.length > 0 && (
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Tabla de verificación; se desplaza en horizontal">
            <table className="w-full min-w-[44rem] border-separate border-spacing-y-1 text-left text-xs">
              <caption className="sr-only">Valores leídos del informe. Corrige lo que no coincida con el papel.</caption>
              <thead>
                <tr className="text-[10px] font-extrabold uppercase text-slate-700">
                  <th scope="col" className="w-[30%] px-1">Analito</th>
                  <th scope="col" className="px-1">Valor</th>
                  <th scope="col" className="px-1">Unidad</th>
                  <th scope="col" className="px-1">Mín. / texto ref.</th>
                  <th scope="col" className="px-1">Máx.</th>
                  <th scope="col" className="px-1">Estado</th>
                  <th scope="col" className="px-1"><span className="sr-only">Quitar</span></th>
                </tr>
              </thead>
              <tbody>
                {filas.map((f, i) => {
                  const v = validaciones[i];
                  const n = i + 1;
                  const idError = `${ids}-err-${f.clave}`;
                  const conError = v.errores.length > 0;
                  const desc = conError ? idError : undefined;
                  const enTramos = f.modoRango === 'tramos';
                  const pistaCorrupta = pistaFechaCorrupta(f.valorCorruptoOriginal);
                  return (
                    <React.Fragment key={f.clave}>
                      <tr data-fila-verificacion={n} className="align-top">
                        <td className="px-1">
                          <input aria-label={`Analito, fila ${n}`} value={f.analito} aria-invalid={!f.analito.trim() || undefined} aria-describedby={desc}
                            onChange={(e) => cambiarFila(f.clave, 'analito', e.target.value)} className={CELDA} />
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <span className="text-[10px] font-semibold text-slate-600">
                              {ETIQUETA_CONFIANZA[f.editada && f.origen !== 'MANUAL' ? 'CORREGIDO' : f.origen]}
                            </span>
                            <div role="group" aria-label={`Tipo de referencia, fila ${n}`} className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5">
                              <button
                                type="button"
                                aria-pressed={!enTramos}
                                onClick={() => cambiarModoRango(f.clave, 'clasico')}
                                className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold transition-colors ${
                                  !enTramos ? 'bg-slate-800 text-white' : 'text-slate-700 hover:bg-slate-100'
                                }`}
                              >
                                Rango clásico
                              </button>
                              <button
                                type="button"
                                aria-pressed={enTramos}
                                onClick={() => cambiarModoRango(f.clave, 'tramos')}
                                className={`inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10px] font-bold transition-colors ${
                                  enTramos ? 'bg-teal-700 text-white' : 'text-slate-700 hover:bg-slate-100'
                                }`}
                              >
                                <Layers aria-hidden className="h-3 w-3" />
                                Varios tramos
                              </button>
                            </div>
                          </div>
                        </td>
                        <td className="px-1">
                          <input aria-label={`Valor, fila ${n}`} value={f.valor} inputMode="decimal" aria-invalid={!f.valor.trim() || undefined} aria-describedby={desc}
                            onChange={(e) => cambiarFila(f.clave, 'valor', e.target.value)} className={CELDA} />
                        </td>
                        <td className="px-1">
                          <input aria-label={`Unidad, fila ${n}`} value={f.unidad} aria-describedby={desc}
                            onChange={(e) => cambiarFila(f.clave, 'unidad', e.target.value)} className={CELDA} />
                        </td>
                        {enTramos ? (
                          <td colSpan={2} className="px-1 pt-2">
                            <span className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1 text-[11px] font-bold text-teal-900">
                              <Layers aria-hidden className="h-3.5 w-3.5" />
                              {(f.tramos ?? []).length} tramos configurados abajo
                            </span>
                          </td>
                        ) : (
                          <>
                            <td className="px-1">
                              <input aria-label={`Mínimo de referencia, fila ${n}`} value={f.min} aria-describedby={desc}
                                onChange={(e) => cambiarFila(f.clave, 'min', e.target.value)} className={CELDA} />
                            </td>
                            <td className="px-1">
                              <input aria-label={`Máximo de referencia, fila ${n}`} value={f.max} inputMode="decimal" aria-describedby={desc}
                                onChange={(e) => cambiarFila(f.clave, 'max', e.target.value)} className={CELDA} />
                            </td>
                          </>
                        )}
                        <td className="px-1 pt-1">
                          <ChipEstado estado={v.estado} etiqueta={v.etiquetaEstado} />
                        </td>
                        <td className="px-1">
                          <button type="button" onClick={() => quitarFila(f.clave)} aria-label={`Quitar fila ${n}`}
                            className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-700 hover:bg-rose-50 hover:text-rose-800">
                            <Trash2 aria-hidden className="h-4 w-4" />
                          </button>
                        </td>
                      </tr>
                      {pistaCorrupta && (
                        <tr>
                          <td colSpan={7} className="px-1">
                            <p role="note" className="flex items-start gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] font-bold text-amber-900">
                              <AlertTriangle aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              <span>{pistaCorrupta}</span>
                            </p>
                          </td>
                        </tr>
                      )}
                      {enTramos && (
                        <tr>
                          <td colSpan={7} className="px-1 pb-2">
                            <EditorTramos
                              indiceFila={n}
                              tramos={f.tramos ?? []}
                              especie={especie}
                              alertas={v.alertasTramos}
                              onCambiarTramos={(nuevos) => cambiarTramosFila(f.clave, nuevos)}
                              onAplicarPlantilla={(plantilla) => aplicarPlantillaAFila(f.clave, plantilla)}
                            />
                          </td>
                        </tr>
                      )}
                      {conError && (
                        <tr>
                          <td colSpan={7} id={idError} className="px-1 text-[11px] font-bold text-rose-800">
                            Fila {n}: {v.errores.join(' ')}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {filas.length > 0 && (
          <label className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs font-bold text-slate-800">
            <input type="checkbox" checked={revisado} onChange={(e) => setRevisado(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-teal-700" />
            Revisé cada valor contra el informe original y coinciden.
          </label>
        )}
      </section>

      {bloqueoEspecie && (
        <p role="alert" className="text-xs font-bold text-rose-800">
          Este informe no se puede guardar en esta ficha. Si es de otra persona o de una mascota, regístralo en su ficha.
        </p>
      )}

      <div className="flex gap-2">
        <button type="button" onClick={onCancelar}
          className="h-11 flex-1 rounded-xl border border-slate-300 text-xs font-extrabold text-slate-800 hover:bg-slate-50">
          Cancelar
        </button>
        <button type="submit" disabled={!puedeGuardar}
          className="flex h-11 flex-[2] items-center justify-center gap-1.5 rounded-xl bg-teal-700 text-xs font-extrabold text-white hover:bg-teal-800 disabled:opacity-50">
          <Save aria-hidden className="h-4 w-4" />
          {modoEdicion
            ? 'Guardar cambios'
            : `Guardar examen${filas.length ? ` y ${filas.length} ${filas.length === 1 ? 'valor' : 'valores'}` : ''}`}
        </button>
      </div>
    </form>
  );
}
