/**
 * Lector determinista de «Última atención» en PDF (100 % navegador)
 * ═════════════════════════════════════════════════════════════════
 *
 * Interpreta resúmenes de historia clínica o consulta externa (en formato
 * institucional colombiano con secciones tituladas o variaciones genéricas de
 * clínicas/EPS) usando únicamente el texto extraído por `extraerTextoPdf`.
 *
 * Nunca envía datos a la red ni escribe sin pasar antes por la bandeja de
 * verificación humana.
 */

import type { MedicationPrescription } from '../domain/models';
import { calcularFechaObjetivoControl, type UnidadPlazoControl } from './citasUnificadas';
import { detectarEspecie, type Especie } from './resultadosLaboratorio';

export interface MedicamentoFormuladoExtraido {
  nombre: string;
  dosis: string;
  frecuenciaTexto: string;
  frecuenciaTipo: MedicationPrescription['frequencyType'];
  intervaloHoras: number | null;
  duracionDias: number | null;
  cantidad: number | null;
  cantidadUnidad: MedicationPrescription['quantityUnit'];
  indicaciones: string;
}

export interface ControlSugeridoExtraido {
  titulo: string;
  plazoTexto: string;
  fechaObjetivo: string | null;
  notas: string;
}

export interface ResumenAtencionExtraido {
  fecha: string | null;
  tipoAtencion: string | null;
  cups: string | null;
  especialidad: string | null;
  profesional: string | null;
  institucion: string | null;
  diagnosticoPrincipal: string | null;
  analisis: string | null;
  tratamiento: string | null;
  medicamentos: MedicamentoFormuladoExtraido[];
  controles: ControlSugeridoExtraido[];
  especieDetectada: Especie | null;
  confianza: 'ALTA' | 'MEDIA' | 'BAJA';
  avisos: string[];
}

type SeccionCanon =
  | 'ENCABEZADO'
  | 'DIAGNOSTICO'
  | 'ANALISIS'
  | 'TRATAMIENTO'
  | 'MEDICAMENTOS'
  | 'ORDENES'
  | 'OTRA';

const ENCABEZADOS_SECCION: ReadonlyArray<{ tipo: SeccionCanon; patron: RegExp }> = [
  {
    tipo: 'DIAGNOSTICO',
    patron: /^(?:diagn[oó]stico(?:\s+principal|\s+definitivo|\s+confirmado)?|impresi[oó]n\s+diagn[oó]stica)\s*[:\-]?\s*(.*)$/i,
  },
  {
    tipo: 'ANALISIS',
    patron: /^(?:an[aá]lisis(?:\s+cl[ií]nico|\s+y\s+evoluci[oó]n)?|evoluci[oó]n|resumen\s+(?:de\s+)?atenci[oó]n|motivo\s+y\s+enfermedad)\s*[:\-]?\s*(.*)$/i,
  },
  {
    tipo: 'TRATAMIENTO',
    patron: /^(?:tratamiento|plan\s+de\s+manejo|plan\s+terap[eé]utico|plan(?:\s+y\s+recomendaciones)?|conducta)\s*[:\-]?\s*(.*)$/i,
  },
  {
    tipo: 'MEDICAMENTOS',
    patron: /^(?:formulaci[oó]n\s+de\s+medicamentos|f[oó]rmula\s+m[eé]dica|medicamentos\s+formulados|medicamentos|prescripci[oó]n)\s*[:\-]?\s*(.*)$/i,
  },
  {
    tipo: 'ORDENES',
    patron: /^(?:[oó]rdenes\s*(?:y\s*)?procedimientos?|[oó]rdenes\s+m[eé]dicas|procedimientos?\s+y\s+controles|controles\s+y\s+seguimiento|interconsultas)\s*[:\-]?\s*(.*)$/i,
  },
  {
    tipo: 'OTRA',
    patron: /^(?:antecedentes|examen\s+f[ií]sico|signos\s+vitales|revisi[oó]n\s+por\s+sistemas|observaciones\s+generales|firma\s+del\s+profesional)\s*[:\-]?\s*(.*)$/i,
  },
];

const MESES: Record<string, string> = {
  enero: '01',
  febrero: '02',
  marzo: '03',
  abril: '04',
  mayo: '05',
  junio: '06',
  julio: '07',
  agosto: '08',
  septiembre: '09',
  setiembre: '09',
  octubre: '10',
  noviembre: '11',
  diciembre: '12',
};

function convertirFecha(texto: string): string | null {
  const iso = texto.match(/\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (iso) {
    const [, a, m, d] = iso;
    const mi = Number(m);
    const di = Number(d);
    if (mi >= 1 && mi <= 12 && di >= 1 && di <= 31) {
      return `${a}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    }
  }
  const dmy = texto.match(/\b(\d{1,2})[-/](\d{1,2})[-/](\d{4})\b/);
  if (dmy) {
    const [, d, m, a] = dmy;
    const mi = Number(m);
    const di = Number(d);
    if (mi >= 1 && mi <= 12 && di >= 1 && di <= 31) {
      return `${a}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    }
  }
  const letras = texto.match(
    /\b(\d{1,2})\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)(?:\s+(?:de|del)\s+(\d{4}))?/i,
  );
  if (letras) {
    const [, d, mes, a] = letras;
    const anio = a || String(new Date().getFullYear());
    return `${anio}-${MESES[mes.toLowerCase()]}-${d.padStart(2, '0')}`;
  }
  return null;
}

function etiquetaDeLinea(lineas: readonly string[], re: RegExp): string | null {
  for (const l of lineas) {
    const m = l.match(re);
    if (m && m[1]) {
      const val = m[1].replace(/\s+/g, ' ').trim();
      if (val.length >= 2) return val;
    }
  }
  return null;
}

function inferirFrecuencia(texto: string): {
  frecuenciaTipo: MedicationPrescription['frequencyType'];
  intervaloHoras: number | null;
} {
  const mHoras = texto.match(/cada\s+(\d{1,2})\s*(?:h|horas?)/i);
  if (mHoras) {
    const hrs = Number(mHoras[1]);
    if (hrs === 24) return { frecuenciaTipo: 'ONCE_DAILY', intervaloHoras: 24 };
    if (hrs === 12) return { frecuenciaTipo: 'TWICE_DAILY', intervaloHoras: 12 };
    if (hrs === 8) return { frecuenciaTipo: 'THREE_TIMES_DAILY', intervaloHoras: 8 };
    if (hrs > 0 && hrs <= 24) return { frecuenciaTipo: 'EVERY_X_HOURS', intervaloHoras: hrs };
  }
  if (/\b(?:una\s+vez\s+al\s+d[ií]a|1\s+al\s+d[ií]a|cada\s+d[ií]a|diaria)\b/i.test(texto)) {
    return { frecuenciaTipo: 'ONCE_DAILY', intervaloHoras: 24 };
  }
  if (/\b(?:dos\s+veces\s+al\s+d[ií]a|2\s+veces\s+al\s+d[ií]a)\b/i.test(texto)) {
    return { frecuenciaTipo: 'TWICE_DAILY', intervaloHoras: 12 };
  }
  if (/\b(?:tres\s+veces\s+al\s+d[ií]a|3\s+veces\s+al\s+d[ií]a)\b/i.test(texto)) {
    return { frecuenciaTipo: 'THREE_TIMES_DAILY', intervaloHoras: 8 };
  }
  return { frecuenciaTipo: 'ONCE_DAILY', intervaloHoras: null };
}

function inferirUnidadCantidad(texto: string): MedicationPrescription['quantityUnit'] {
  const l = texto.toLowerCase();
  if (/tableta|comprimido|pastilla/.test(l)) return 'tablets';
  if (/c[aá]psula/.test(l)) return 'capsules';
  if (/\bml\b|frasco|jarabe|suspensi[oó]n|soluci[oó]n/.test(l)) return 'ml';
  if (/unidad|sobre|ampolla|inhalador|aplicaci/.test(l)) return 'units';
  return 'tablets';
}

function parsearBloqueMedicamentos(lineas: readonly string[]): MedicamentoFormuladoExtraido[] {
  const salida: MedicamentoFormuladoExtraido[] = [];
  if (lineas.length === 0) return salida;

  // Agrupa líneas secundarias (Dosis / Duración / Cantidad / Indicaciones) con su fármaco padre
  const entradas: string[] = [];
  for (const raw of lineas) {
    const l = raw.replace(/^[-•*]\s*/, '').trim();
    if (!l) continue;
    if (/^(?:nombre|medicamento|principio\s+activo)\s+(?:dosis|presentaci[oó]n)/i.test(l)) continue;
    if (/^(?:no\s+se\s+formulan|ninguno|sin\s+formulaci[oó]n)/i.test(l)) continue;

    const esSublinea =
      /^(?:dosis|frecuencia|posolog[ií]a|duraci[oó]n|cantidad|v[ií]a|indicaciones)\s*[:\-]/i.test(l) &&
      entradas.length > 0;
    if (esSublinea) {
      entradas[entradas.length - 1] = `${entradas[entradas.length - 1]} · ${l}`;
    } else {
      entradas.push(l.replace(/^\d+[.)]\s*/, ''));
    }
  }

  for (const item of entradas) {
    const cantMatch =
      item.match(/cantidad\s*[:\-]?\s*(\d{1,4})/i) ||
      item.match(/\(\s*(\d{1,4})\s*(?:tabletas?|c[aá]psulas?|unidades?|frascos?|ml)\s*\)/i);
    const durMatch = item.match(/(?:por|duraci[oó]n\s*[:\-]?)\s*(\d{1,3})\s*(d[ií]as?|mes(?:es)?|semanas?)/i);

    let duracionDias: number | null = null;
    if (durMatch) {
      const n = Number(durMatch[1]);
      const u = durMatch[2].toLowerCase();
      if (u.startsWith('mes')) duracionDias = n * 30;
      else if (u.startsWith('semana')) duracionDias = n * 7;
      else duracionDias = n;
    }

    const dosisMatch = item.match(/(\d+(?:[.,]\d+)?\s*(?:mg|mcg|ug|g|ml|ui|%)(?:\s*\/\s*\d*\s*(?:ml|mg))?)/i);
    const freqMatch = item.match(/(?:tomar|aplicar|inhalar)?\s*(?:cada\s+\d+\s*(?:h|horas?)|(?:una|dos|tres)\s+veces\s+al\s+d[ií]a)/i);

    // El nombre suele ser la primera parte antes de · / | / dosis / Dosis:
    const antesSeparador = item.split(/\s*[|·]\s*|\s+(?:Dosis|Frecuencia|Duraci[oó]n|Cantidad)\s*[:\-]/i)[0].trim();
    const nombreLimpio = dosisMatch && antesSeparador.indexOf(dosisMatch[1]) > 2
      ? antesSeparador.slice(0, antesSeparador.indexOf(dosisMatch[1])).trim()
      : antesSeparador.replace(/\s+\d+\s*(?:mg|ml|mcg|g)\b.*$/i, '').trim() || antesSeparador;

    if (nombreLimpio.length < 2) continue;

    const { frecuenciaTipo, intervaloHoras } = inferirFrecuencia(item);
    salida.push({
      nombre: nombreLimpio.slice(0, 120),
      dosis: dosisMatch ? dosisMatch[1].replace(/\s+/g, ' ').trim() : 'Según fórmula',
      frecuenciaTexto: freqMatch ? freqMatch[0].trim() : 'Según indicación médica',
      frecuenciaTipo,
      intervaloHoras,
      duracionDias,
      cantidad: cantMatch ? Number(cantMatch[1]) : null,
      cantidadUnidad: inferirUnidadCantidad(item),
      indicaciones: item,
    });
  }

  return salida;
}

function parsearPlazoControl(texto: string): {
  cantidad: number;
  unidad: UnidadPlazoControl;
  plazoTexto: string;
} | null {
  const mNum = texto.match(
    /\ben\s+(\d{1,2})\s+(d[ií]as?|semanas?|mes(?:es)?|a[nñ]os?)\b/i,
  );
  if (mNum) {
    const cantidad = Number(mNum[1]);
    const u = mNum[2].toLowerCase();
    const unidad: UnidadPlazoControl = u.startsWith('d')
      ? 'dias'
      : u.startsWith('s')
        ? 'semanas'
        : u.startsWith('m')
          ? 'meses'
          : 'anios';
    return { cantidad, unidad, plazoTexto: mNum[0].trim() };
  }
  if (/\ben\s+un\s+a[nñ]o\b|\banual\b/i.test(texto)) {
    return { cantidad: 1, unidad: 'anios', plazoTexto: 'en 1 año' };
  }
  if (/\ben\s+un\s+mes\b|\bmensual\b/i.test(texto)) {
    return { cantidad: 1, unidad: 'meses', plazoTexto: 'en 1 mes' };
  }
  return null;
}

function parsearControles(
  lineasOrdenes: readonly string[],
  textoPlan: string,
  fechaBase: string | null,
  especialidad: string | null,
): ControlSugeridoExtraido[] {
  const candidatas = [
    ...lineasOrdenes,
    ...textoPlan.split(/(?<=[.!?])\s+|\n+/),
  ]
    .map((l) => l.replace(/^[-•*\d.)]+\s*/, '').trim())
    .filter((l) => l.length >= 6);

  const controles: ControlSugeridoExtraido[] = [];
  const vistos = new Set<string>();

  for (const linea of candidatas) {
    const mencionaControl = /\b(?:control|revaloraci[oó]n|seguimiento|valoraci[oó]n|cita\s+de\s+control|interconsulta)\b/i.test(linea);
    const plazo = parsearPlazoControl(linea);

    // De `ÓRDENES PROCEDIMIENTOS` recogemos controles o citas pendientes; del plan/tratamiento solo si traen control + plazo
    if (!mencionaControl && !plazo) continue;
    if (!plazo && !lineasOrdenes.includes(linea)) continue;

    const fechaObjetivo =
      plazo && fechaBase
        ? calcularFechaObjetivoControl(fechaBase, plazo.cantidad, plazo.unidad)
        : null;

    const titulo = linea.length > 100 ? `${linea.slice(0, 97)}…` : linea;
    const clave = `${titulo.toLowerCase()}|${fechaObjetivo ?? ''}`;
    if (vistos.has(clave)) continue;
    vistos.add(clave);

    controles.push({
      titulo:
        especialidad && !titulo.toLowerCase().includes(especialidad.toLowerCase()) && !/por\s+\w+|con\s+\w+/i.test(titulo)
          ? `${titulo} (${especialidad})`
          : titulo,
      plazoTexto: plazo ? plazo.plazoTexto : 'Sin plazo especificado',
      fechaObjetivo,
      notas: linea,
    });
  }

  return controles;
}

/**
 * Interpreta un PDF de resumen de atención clínica / historia de consulta.
 */
export function parsearResumenAtencionPdf(
  textoCrudo: string,
  fechaRespaldo?: string,
): ResumenAtencionExtraido {
  const texto = String(textoCrudo ?? '').replace(/\r\n?/g, '\n');
  const lineas = texto
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const especieDetectada = detectarEspecie(texto).especie;
  const avisos: string[] = [];
  if (especieDetectada === 'MASCOTA') {
    avisos.push('El documento contiene marcas veterinarias: no debe guardarse en la ficha clínica humana.');
  }

  // Segmentación por bloques de encabezado
  const bloques: Record<SeccionCanon, string[]> = {
    ENCABEZADO: [],
    DIAGNOSTICO: [],
    ANALISIS: [],
    TRATAMIENTO: [],
    MEDICAMENTOS: [],
    ORDENES: [],
    OTRA: [],
  };

  let seccionActual: SeccionCanon = 'ENCABEZADO';
  for (const linea of lineas) {
    let cambio = false;
    for (const def of ENCABEZADOS_SECCION) {
      const m = linea.match(def.patron);
      if (m) {
        seccionActual = def.tipo;
        const resto = (m[1] ?? '').trim();
        if (resto) bloques[seccionActual].push(resto);
        cambio = true;
        break;
      }
    }
    if (!cambio) {
      bloques[seccionActual].push(linea);
    }
  }

  // Metadatos del encabezado
  let fecha = etiquetaDeLinea(
    lineas,
    /^(?:fecha(?:\s+(?:de\s+)?(?:consulta|atenci[oó]n|ingreso))?)\s*[:\-]\s*(.+)$/i,
  );
  fecha = fecha ? convertirFecha(fecha) : null;
  if (!fecha) {
    for (const l of bloques.ENCABEZADO) {
      const f = convertirFecha(l);
      if (f) {
        fecha = f;
        break;
      }
    }
  }

  let tipoAtencion: string | null = null;
  if (/\bCONSULTA EXTERNA\b/i.test(texto)) tipoAtencion = 'Consulta externa';
  else if (/\bURGENCIAS\b/i.test(texto)) tipoAtencion = 'Urgencias';
  else if (/\bTELECONSULTA\b/i.test(texto)) tipoAtencion = 'Teleconsulta';

  let cups = etiquetaDeLinea(
    lineas,
    /^(?:c[oó]digo\s+(?:de\s+)?consulta|c[oó]digo\s+cups|cups)\s*[:\-]\s*(.+)$/i,
  );
  if (cups) {
    const cod = cups.match(/\b([0-9A-Za-z]{4,10})\b/);
    cups = cod ? cod[1] : cups.slice(0, 24);
  }

  const especialidad = etiquetaDeLinea(
    lineas,
    /^(?:especialidad(?:\s+m[eé]dica)?|servicio)\s*[:\-]\s*(.+)$/i,
  );

  let profesional = etiquetaDeLinea(
    lineas,
    /^(?:profesional|m[eé]dic[oa](?:\s+tratante)?|especialista|atendid[oa]\s+por)\s*[:\-]\s*(.+)$/i,
  );
  if (profesional) {
    profesional = profesional.replace(/\s+(?:RM|R\.M\.|TP|Registro)\s*[:#\-]?.*$/i, '').trim();
  }

  let institucion = etiquetaDeLinea(
    lineas,
    /^(?:instituci[oó]n|ips|cl[ií]nica|hospital|prestador|sede)\s*[:\-]\s*(.+)$/i,
  );
  if (!institucion) {
    const linInst = bloques.ENCABEZADO.find((l) =>
      /\b(?:hospital|cl[ií]nica|ips|fundaci[oó]n|centro\s+m[eé]dico|eps)\b/i.test(l),
    );
    if (linInst) institucion = linInst.slice(0, 100);
  }

  // Fallback genérico para diagnóstico si no hubo sección explícita
  const diagnosticoPrincipal =
    bloques.DIAGNOSTICO.join(' ').trim() ||
    etiquetaDeLinea(lineas, /^(?:cie-?10|dx(?:\s+principal)?)\s*[:\-]\s*(.+)$/i) ||
    null;

  const analisis = bloques.ANALISIS.join('\n').trim() || null;
  const tratamiento = bloques.TRATAMIENTO.join('\n').trim() || null;

  const medicamentos = parsearBloqueMedicamentos(bloques.MEDICAMENTOS);
  const controles = parsearControles(
    bloques.ORDENES,
    tratamiento || analisis || '',
    fecha || fechaRespaldo || null,
    especialidad,
  );

  const senales = [
    fecha,
    especialidad || tipoAtencion,
    profesional,
    diagnosticoPrincipal,
    analisis || tratamiento,
    medicamentos.length > 0 ? 'meds' : null,
  ].filter(Boolean).length;

  const confianza: ResumenAtencionExtraido['confianza'] =
    senales >= 4 ? 'ALTA' : senales >= 2 ? 'MEDIA' : 'BAJA';

  if (senales === 0) {
    avisos.push('No se reconocieron bloques de atención médica en el documento. Puedes completar los campos manualmente.');
  }

  return {
    fecha,
    tipoAtencion,
    cups,
    especialidad,
    profesional,
    institucion,
    diagnosticoPrincipal,
    analisis,
    tratamiento,
    medicamentos,
    controles,
    especieDetectada,
    confianza,
    avisos,
  };
}
