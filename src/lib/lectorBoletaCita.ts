/**
 * Lector determinista de «Boleta de cita» en PDF (100 % navegador)
 * ═════════════════════════════════════════════════════════════════
 *
 * Interpreta el texto extraído por `extraerTextoPdf(..., { conLineas: true })`
 * sin red ni APIs externas: busca etiquetas habituales de IPS/EPS colombianas
 * (fecha, hora, especialidad, médico, institución, dirección, consultorio, CUPS,
 * clase de cita e indicaciones de anticipación/cancelación 24 h) y cae al
 * analizador genérico (`analizadorCitaTexto.ts`) cuando el hospital usa texto
 * corrido sin etiquetas.
 */

import { parseAppointmentEmail } from './analizadorCitaTexto';
import { detectarEspecie, type Especie } from './resultadosLaboratorio';

export interface BoletaCitaExtraida {
  fecha: string | null;
  hora: string | null;
  especialidad: string | null;
  profesional: string | null;
  institucion: string | null;
  direccion: string | null;
  consultorio: string | null;
  cups: string | null;
  claseCita: string | null;
  motivo: string | null;
  minutosAnticipacion: number | null;
  politicaCancelacion: string | null;
  indicaciones: string;
  especieDetectada: Especie | null;
  confianza: 'ALTA' | 'MEDIA' | 'BAJA';
  avisos: string[];
}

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

function limpiar(texto: string): string {
  return texto.replace(/\s+/g, ' ').trim();
}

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
    const m = MESES[mes.toLowerCase()];
    const anio = a || String(new Date().getFullYear());
    return `${anio}-${m}-${d.padStart(2, '0')}`;
  }
  return null;
}

function convertirHora(texto: string): string | null {
  const m = texto.match(/\b(\d{1,2}):(\d{2})(?::\d{2})?\s*(a\.?\s*m\.?|p\.?\s*m\.?|am|pm)?\b/i);
  if (!m) return null;
  let hh = Number(m[1]);
  const mm = Number(m[2]);
  if (mm < 0 || mm > 59) return null;
  const suf = (m[3] ?? '').toLowerCase().replace(/[\s.]/g, '');
  if (suf === 'pm' && hh < 12) hh += 12;
  else if (suf === 'am' && hh === 12) hh = 0;
  if (hh < 0 || hh > 23) return null;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function buscarPorEtiqueta(lineas: readonly string[], etiquetaRe: RegExp): string | null {
  for (const linea of lineas) {
    const m = linea.match(etiquetaRe);
    if (m && m[1]) {
      const val = limpiar(m[1]);
      if (val.length >= 2) return val;
    }
  }
  return null;
}

/**
 * Interpreta una boleta o confirmación de cita médica a partir del texto del PDF.
 */
export function parsearBoletaCita(textoCrudo: string): BoletaCitaExtraida {
  const texto = String(textoCrudo ?? '').replace(/\r\n?/g, '\n');
  const lineas = texto
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const especieDetectada = detectarEspecie(texto).especie;
  const avisos: string[] = [];

  if (especieDetectada === 'MASCOTA') {
    avisos.push('La boleta contiene marcas veterinarias: no debe mezclarse con el expediente humano.');
  }

  // 1. Fecha (evitando fechas de impresión/emisión cuando hay etiqueta explícita de cita)
  let fecha: string | null = null;
  for (const l of lineas) {
    if (/\b(?:impresi[oó]n|expedici[oó]n|generaci[oó]n|solicitud)\b/i.test(l)) continue;
    if (/^(?:fecha(?:\s+(?:de\s+(?:la\s+)?)?cita|\s+programada|\s+asignada)?)\s*[:\-]/i.test(l)) {
      fecha = convertirFecha(l);
      if (fecha) break;
    }
  }

  // 2. Hora
  let hora: string | null = null;
  const lineaHora = buscarPorEtiqueta(
    lineas,
    /^(?:hora(?:\s+(?:de\s+(?:la\s+)?)?cita|\s+programada)?)\s*[:\-]\s*(.+)$/i,
  );
  if (lineaHora) hora = convertirHora(lineaHora);
  if (!hora) {
    for (const l of lineas) {
      if (/\b(?:impresi[oó]n|cancelaci[oó]n|anticipaci[oó]n)\b/i.test(l)) continue;
      const h = convertirHora(l);
      if (h) {
        hora = h;
        break;
      }
    }
  }

  // 3. Especialidad, Profesional, Institución, Dirección, Consultorio, CUPS, Clase
  const especialidadEtq = buscarPorEtiqueta(
    lineas,
    /^(?:especialidad(?:\s+m[eé]dica)?|servicio|programa)\s*[:\-]\s*(.+)$/i,
  );
  const profesionalEtq = buscarPorEtiqueta(
    lineas,
    /^(?:profesional|m[eé]dic[oa](?:\s+asignad[oa])?|especialista|atendid[oa]\s+por)\s*[:\-]\s*(.+)$/i,
  );
  const institucionEtq = buscarPorEtiqueta(
    lineas,
    /^(?:sede(?:\s+de\s+atenci[oó]n)?|centro(?:\s+de\s+atenci[oó]n|\s+m[eé]dico)?|instituci[oó]n|ips|cl[ií]nica|hospital|prestador)\s*[:\-]\s*(.+)$/i,
  );
  let direccion = buscarPorEtiqueta(
    lineas,
    /^(?:direcci[oó]n(?:\s+sede)?|ubicaci[oó]n)\s*[:\-]\s*(.+)$/i,
  );
  if (!direccion) {
    const dirLine = lineas.find((l) =>
      /\b(?:calle|cl\.?|carrera|cra\.?|cr\.?|avenida|av\.?|transversal|diagonal)\s+\d+/i.test(l),
    );
    if (dirLine) direccion = dirLine;
  }

  let consultorio = buscarPorEtiqueta(
    lineas,
    /^(?:consultorio|sala|m[oó]dulo|oficina|torre)\s*[:\-]\s*(.+)$/i,
  );
  if (!consultorio) {
    const consM = texto.match(/\b(consultorio|sala|m[oó]dulo)\s*(?:no\.?|n[°ºo]?\.?|#)?\s*([a-z0-9\-]+)\b/i);
    if (consM) consultorio = `${consM[1]} ${consM[2]}`.trim();
  }

  let cups = buscarPorEtiqueta(
    lineas,
    /^(?:c[oó]digo\s+cups|cups|c[oó]digo\s+(?:de\s+)?(?:consulta|servicio|procedimiento))\s*[:\-]\s*(.+)$/i,
  );
  if (cups) {
    const cod = cups.match(/\b([0-9A-Za-z]{4,10})\b/);
    cups = cod ? cod[1] : cups.slice(0, 24);
  } else {
    const mCups = texto.match(/\bCUPS\s*[:#\-]?\s*([0-9A-Za-z]{4,10})\b/i);
    if (mCups) cups = mCups[1];
  }

  const claseCita = buscarPorEtiqueta(
    lineas,
    /^(?:clase\s+de\s+cita|tipo\s+de\s+cita|modalidad(?:\s+de\s+atenci[oó]n)?)\s*[:\-]\s*(.+)$/i,
  );

  // Fallback tolerante con parser genérico si faltan campos (sin contar defaults ficticios)
  const lower = texto.toLowerCase();
  const generico = parseAppointmentEmail('', texto, []);
  if (!fecha) fecha = generico.detectedDate;
  if (!hora) hora = generico.detectedTime;
  const especialidadGenerica =
    generico.detectedSpecialty && lower.includes(generico.detectedSpecialty.toLowerCase())
      ? generico.detectedSpecialty
      : null;
  const especialidad = especialidadEtq || especialidadGenerica;
  const profesional = profesionalEtq || generico.detectedDoctor;
  const institucionGenerica =
    generico.detectedLocation && generico.detectedLocation !== 'Consultorio'
      ? generico.detectedLocation
      : null;
  let institucion = institucionEtq || institucionGenerica;
  if (!institucion) {
    const lineaCentro = lineas.find((l) =>
      /\b(?:hospital|cl[ií]nica|ips|centro\s+m[eé]dico|fundaci[oó]n|dispensario)\b/i.test(l),
    );
    if (lineaCentro) institucion = lineaCentro.slice(0, 100);
  }

  // 4. Indicaciones: anticipación y política de cancelación 24 h
  let minutosAnticipacion: number | null = null;
  const antMatch = texto.match(/(\d{1,3})\s*(?:minutos|min\.?)\s+(?:antes|de\s+anticipaci[oó]n|de\s+anterioridad)/i);
  if (antMatch) {
    const val = Number(antMatch[1]);
    if (Number.isFinite(val) && val > 0 && val <= 180) minutosAnticipacion = val;
  }

  let politicaCancelacion: string | null = null;
  const lineaCancel = lineas.find(
    (l) => /\b(?:cancelar|cancelaci[oó]n|reprogramar|inasistencia)\b/i.test(l) && /\b\d+\s*(?:h|horas?|d[ií]as?)\b/i.test(l),
  );
  if (lineaCancel) politicaCancelacion = lineaCancel;

  const indicacionesEtq = buscarPorEtiqueta(
    lineas,
    /^(?:indicaciones|recomendaciones|preparaci[oó]n|observaciones|requisitos)\s*[:\-]\s*(.+)$/i,
  );

  const motivoEtq = buscarPorEtiqueta(lineas, /^(?:motivo|concepto|descripci[oó]n)\s*[:\-]\s*(.+)$/i);
  const motivo =
    motivoEtq ||
    [claseCita, especialidad].filter(Boolean).join(' · ') ||
    null;

  const partesInd: string[] = [];
  if (consultorio) partesInd.push(`Consultorio: ${consultorio}`);
  if (direccion) partesInd.push(`Dirección: ${direccion}`);
  if (cups) partesInd.push(`CUPS: ${cups}`);
  if (claseCita) partesInd.push(`Clase: ${claseCita}`);
  if (minutosAnticipacion !== null) partesInd.push(`Llegar ${minutosAnticipacion} min antes.`);
  if (indicacionesEtq) partesInd.push(indicacionesEtq);
  if (politicaCancelacion) partesInd.push(politicaCancelacion);

  const camposReconocidos = [fecha, hora, especialidad, profesional, institucion].filter(Boolean).length;
  const confianza: BoletaCitaExtraida['confianza'] =
    camposReconocidos >= 4 ? 'ALTA' : camposReconocidos >= 2 ? 'MEDIA' : 'BAJA';

  if (camposReconocidos === 0) {
    avisos.push('No se reconocieron datos claros de la cita en el texto. Completa los campos manualmente.');
  }

  return {
    fecha,
    hora,
    especialidad,
    profesional,
    institucion,
    direccion,
    consultorio,
    cups,
    claseCita,
    motivo,
    minutosAnticipacion,
    politicaCancelacion,
    indicaciones: partesInd.join(' · '),
    especieDetectada,
    confianza,
    avisos,
  };
}
