import { describe, expect, it } from 'vitest';
import {
  buscarAnalito,
  calcularTendencia,
  codigoCanonico,
  construirComparativo,
  describirDelta,
  detectarEspecie,
  especieIncompatible,
  estadoFrenteARango,
  evaluarValorContraReferencia,
  extraerFechaInforme,
  extraerLaboratorio,
  filaAResultado,
  filaDesdeExtraida,
  filaDesdeResultado,
  filaVacia,
  formatearRango,
  formatearRangoLegible,
  normalizarUnidad,
  obtenerPlantillasTramos,
  parsearInforme,
  parsearLinea,
  parsearNumero,
  parsearRango,
  parsearRangoReferencia,
  pistaFechaCorrupta,
  resumirHallazgosAlterados,
  serializarRangoTramos,
  validarFila,
  validarFilaDetallada,
  validarTramos,
  ETIQUETA_HUECO_TRAMOS,
  ETIQUETA_VALOR_CORRUPTO,
  MARCA_VERIFICACION,
  CATALOGO_ANALITOS,
  type TramoReferencia,
} from './resultadosLaboratorio';

const INFORME_COLOMBIANO = `
LABORATORIO CLÍNICO COLCAN
NIT 800.123.456-7   Tel 601 555 1234
Paciente: JUAN PÉREZ        Cédula: 79.123.456
Sexo: M   Edad: 52 años     EPS: SANITAS
Fecha de ingreso: 10/03/2025
Fecha toma de muestra: 11/03/2025 07:15
QUÍMICA SANGUÍNEA
EXAMEN                      RESULTADO   UNIDADES   VALORES DE REFERENCIA
GLICEMIA BASAL               104.0      mg/dL      70 - 100
COLESTEROL TOTAL             193.0      mg/dL      80 - 200
HDL COLESTEROL               48.0       mg/dL  *   55 - 85
COLESTEROL LDL (Calculado)   118,6      mg/dL      Menor de 130
TRIGLICERIDOS                132        mg/dL      < 150
CREATININA EN SUERO          0.98       mg/dL      0.7 - 1.3
ÁCIDO ÚRICO                  6.1        mg/dL      3.5 - 7.2
TSH                          2.35       mUI/L      0.27 - 4.2
HEMOGLOBINA GLICOSILADA      5.9        %          4.0 - 5.6
PSA TOTAL                    1.10       ng/mL      0 - 4
HEMOGRAMA
HEMOGLOBINA                  15.2       g/dL       13.5 - 17.5
LEUCOCITOS                   6.8        x10^3/µL   4.5 - 11.0
PLAQUETAS                    250.000    /mm3       150.000 - 450.000
VIH 1-2                      NO REACTIVO           No reactivo
Página 1 de 2
Validado por: Bacterióloga Ana Gómez
`;

describe('catálogo y normalización', () => {
  it('lleva los sinónimos al mismo código canónico', () => {
    expect(codigoCanonico('Glicemia basal')).toBe('GLUCOSA');
    expect(codigoCanonico('Glucosa en suero')).toBe('GLUCOSA');
    expect(codigoCanonico('GLUCOSA (Enzimático)')).toBe('GLUCOSA');
    expect(codigoCanonico('Colesterol LDL')).toBe('COLESTEROL_LDL');
    expect(codigoCanonico('LDL-C')).toBe('COLESTEROL_LDL');
    expect(codigoCanonico('HDL COLESTEROL')).toBe('COLESTEROL_HDL');
    expect(codigoCanonico('TGP')).toBe('ALT');
    expect(codigoCanonico('Antígeno prostático específico')).toBe('PSA_TOTAL');
  });

  it('el sinónimo más largo gana: la HbA1c no es hemoglobina', () => {
    expect(codigoCanonico('Hemoglobina glicosilada')).toBe('HBA1C');
    expect(codigoCanonico('Hemoglobina')).toBe('HEMOGLOBINA');
    expect(codigoCanonico('Relación colesterol total / HDL')).toBe('INDICE_CT_HDL');
  });

  it('un nombre desconocido se agrupa por sí mismo y nunca con otro', () => {
    expect(codigoCanonico('Homocisteína')).toBe('OTRO:homocisteina');
    expect(codigoCanonico('homocisteina ')).toBe('OTRO:homocisteina');
  });

  it('los sinónimos cortos no se cuelan dentro de una frase', () => {
    // «k» de potasio o «na» de sodio sueltos dentro de otra cosa.
    expect(buscarAnalito('vitamina k dependiente')).toBeNull();
  });

  it('respeta la especie: el PSA no existe para una mascota ni el SDMA para una persona', () => {
    expect(codigoCanonico('PSA', 'MASCOTA')).toBe('OTRO:psa');
    expect(codigoCanonico('SDMA', 'HUMANO')).toBe('OTRO:sdma');
    expect(codigoCanonico('SDMA', 'MASCOTA')).toBe('SDMA');
  });

  it('no hay sinónimos repetidos entre analitos distintos', () => {
    const dueno = new Map<string, string>();
    for (const a of CATALOGO_ANALITOS) {
      for (const s of a.sinonimos) {
        const previo = dueno.get(s);
        expect(previo === undefined || previo === a.codigo, `${s}: ${previo} y ${a.codigo}`).toBe(true);
        dueno.set(s, a.codigo);
      }
    }
  });

  it('normaliza unidades solo para comparar', () => {
    expect(normalizarUnidad('mg/dL')).toBe(normalizarUnidad('MG/DL'));
    expect(normalizarUnidad('µUI/mL')).toBe(normalizarUnidad('uUI/ml'));
    expect(normalizarUnidad('x10^3/µL')).toBe(normalizarUnidad('10³/mm³'));
    expect(normalizarUnidad('mg/dL')).not.toBe(normalizarUnidad('mmol/L'));
  });
});

describe('números y rangos', () => {
  it('coma o punto decimal', () => {
    expect(parsearNumero('5,6')).toBe(5.6);
    expect(parsearNumero('5.6')).toBe(5.6);
    expect(parsearNumero('1.234,5')).toBe(1234.5);
    expect(parsearNumero('1,234.5')).toBe(1234.5);
    expect(parsearNumero('abc')).toBeNull();
  });

  it('separador de miles solo en recuentos', () => {
    expect(parsearNumero('250.000', true)).toBe(250000);
    expect(parsearNumero('1.200', false)).toBe(1.2);
    expect(parsearNumero('1.234.567')).toBe(1234567);
  });

  it('formas de rango de los informes', () => {
    expect(parsearRango('70 - 100')).toEqual({ min: 70, max: 100 });
    expect(parsearRango('(0.7-1.3)')).toEqual({ min: 0.7, max: 1.3 });
    expect(parsearRango('3,5 a 7,2')).toEqual({ min: 3.5, max: 7.2 });
    expect(parsearRango('< 150')).toEqual({ min: null, max: 150 });
    expect(parsearRango('Menor de 130')).toEqual({ min: null, max: 130 });
    expect(parsearRango('Hasta 5')).toEqual({ min: null, max: 5 });
    expect(parsearRango('> 40')).toEqual({ min: 40, max: null });
    expect(parsearRango('Mayor a 40')).toEqual({ min: 40, max: null });
    expect(parsearRango('Negativo')).toEqual({ min: null, max: null });
    expect(parsearRango('100 - 70')).toEqual({ min: null, max: null });
  });

  it('formatea el rango canónico y vuelve a leerlo igual', () => {
    for (const [min, max] of [[70, 100], [null, 200], [40, null]] as const) {
      expect(parsearRango(formatearRango(min, max))).toEqual({ min, max });
    }
    expect(formatearRango(null, null)).toBe('');
  });

  it('estado frente al rango, extremos incluidos', () => {
    expect(estadoFrenteARango(69.9, 70, 100)).toBe('BAJO');
    expect(estadoFrenteARango(70, 70, 100)).toBe('NORMAL');
    expect(estadoFrenteARango(100, 70, 100)).toBe('NORMAL');
    expect(estadoFrenteARango(100.1, 70, 100)).toBe('ALTO');
    expect(estadoFrenteARango(210, null, 200)).toBe('ALTO');
    expect(estadoFrenteARango(30, 40, null)).toBe('BAJO');
    expect(estadoFrenteARango(5, null, null)).toBe('SIN_RANGO');
    expect(estadoFrenteARango(null, null, null, 'No reactivo', 'No reactivo')).toBe('NORMAL');
    expect(estadoFrenteARango(null, null, null, 'Positivo', 'Negativo')).toBe('FUERA');
  });
});

describe('lector de informes', () => {
  it('lee el formato tabular habitual con marca de alerta', () => {
    const f = parsearLinea('HDL COLESTEROL 48.0 mg/dL * 55 - 85');
    expect(f).toMatchObject({
      codigo: 'COLESTEROL_HDL', valorNum: 48, unidad: 'mg/dL', rangoMin: 55, rangoMax: 85, confianza: 'ALTA',
    });
    expect(parsearLinea('COLESTEROL TOTAL 193.0 mg/dL 80 - 200')).toMatchObject({
      codigo: 'COLESTEROL_TOTAL', valorNum: 193, rangoMin: 80, rangoMax: 200,
    });
  });

  it('nombres con dígitos y con dos puntos', () => {
    expect(parsearLinea('T4 LIBRE 1.2 ng/dL 0.8 - 1.8')).toMatchObject({ codigo: 'T4_LIBRE', valorNum: 1.2 });
    expect(parsearLinea('Glucosa: 95 mg/dL (70-100)')).toMatchObject({ codigo: 'GLUCOSA', valorNum: 95, rangoMax: 100 });
    expect(parsearLinea('Vitamina B12 350 pg/mL 200 - 900')).toMatchObject({ codigo: 'VITAMINA_B12', valorNum: 350 });
  });

  it('descarta líneas que no son resultados', () => {
    expect(parsearLinea('Edad: 52 años')).toBeNull();
    expect(parsearLinea('Tel 601 555 1234')).toBeNull();
    expect(parsearLinea('Página 1 de 2')).toBeNull();
    expect(parsearLinea('Fecha toma de muestra: 11/03/2025')).toBeNull();
  });

  it('un nombre desconocido solo entra con unidad Y rango, y con confianza baja', () => {
    expect(parsearLinea('HOMOCISTEINA 9.1 umol/L 5 - 15')).toMatchObject({ codigo: null, confianza: 'BAJA' });
    expect(parsearLinea('Consultorio 302 piso 4')).toBeNull();
  });

  it('valores cualitativos', () => {
    // «VIH» no está en el catálogo: no se inventa.
    expect(parsearLinea('VIH 1-2 NO REACTIVO No reactivo')).toBeNull();
  });

  it('lee un informe colombiano completo', () => {
    const inf = parsearInforme(INFORME_COLOMBIANO, 'HUMANO');
    const por = Object.fromEntries(inf.filas.map((f) => [f.codigo, f]));
    expect(Object.keys(por)).toEqual(expect.arrayContaining([
      'GLUCOSA', 'COLESTEROL_TOTAL', 'COLESTEROL_HDL', 'COLESTEROL_LDL', 'TRIGLICERIDOS',
      'CREATININA', 'ACIDO_URICO', 'TSH', 'HBA1C', 'PSA_TOTAL', 'HEMOGLOBINA', 'LEUCOCITOS', 'PLAQUETAS',
    ]));
    expect(por.GLUCOSA).toMatchObject({ valorNum: 104, rangoMin: 70, rangoMax: 100 });
    expect(por.COLESTEROL_LDL).toMatchObject({ valorNum: 118.6, rangoMin: null, rangoMax: 130 });
    expect(por.HBA1C).toMatchObject({ valorNum: 5.9, unidad: '%' });
    expect(por.LEUCOCITOS).toMatchObject({ valorNum: 6.8, rangoMin: 4.5, rangoMax: 11 });
    expect(por.PLAQUETAS).toMatchObject({ valorNum: 250000, rangoMin: 150000, rangoMax: 450000 });
    expect(por.TSH).toMatchObject({ unidad: 'mUI/L' });
    expect(inf.fecha).toBe('2025-03-11');
    expect(inf.laboratorio).toBe('LABORATORIO CLÍNICO COLCAN');
    expect(inf.especieDetectada).toBe('HUMANO');
    expect(inf.avisos).toEqual([]);
  });

  it('el mismo texto da siempre las mismas filas', () => {
    expect(parsearInforme(INFORME_COLOMBIANO)).toEqual(parsearInforme(INFORME_COLOMBIANO));
  });

  it('formato de Sanidad Militar con fecha en letras', () => {
    const texto = [
      'DIRECCIÓN DE SANIDAD EJÉRCITO',
      'Establecimiento de Sanidad Militar 5001',
      'Fecha de toma: 3 de febrero de 2026',
      'GLUCOSA EN SUERO        88        mg/dl     74 - 106',
      'CREATININA              1,05      mg/dl     0,67 - 1,17',
    ].join('\n');
    const inf = parsearInforme(texto);
    expect(inf.fecha).toBe('2026-02-03');
    expect(inf.laboratorio).toMatch(/SANIDAD/);
    expect(inf.filas.map((f) => [f.codigo, f.valorNum])).toEqual([['GLUCOSA', 88], ['CREATININA', 1.05]]);
  });

  it('prefiere la fecha de toma de muestra a la de impresión', () => {
    expect(extraerFechaInforme('Fecha de impresión: 2025-04-01\nFecha de toma: 28/03/2025')).toBe('2025-03-28');
    expect(extraerFechaInforme('Fecha: 12-MAR-2025')).toBe('2025-03-12');
    expect(extraerFechaInforme('Fecha: 31/02/2025')).toBeNull();
  });

  it('laboratorio por etiqueta', () => {
    expect(extraerLaboratorio('Laboratorio: Synlab Colombia\nGLUCOSA 90 mg/dL')).toBe('Synlab Colombia');
  });

  it('sin resultados lo dice en vez de devolver una lista vacía muda', () => {
    const inf = parsearInforme('Gracias por su visita');
    expect(inf.filas).toEqual([]);
    expect(inf.avisos.join(' ')).toMatch(/No se reconoció/);
  });
});

describe('especie', () => {
  const VETERINARIO = [
    'CLÍNICA VETERINARIA HUELLITAS',
    'Paciente: Toby   Especie: Canino   Raza: Beagle',
    'Propietario: Laura',
    'GLUCOSA 98 mg/dL 74 - 143',
    'SDMA 12 ug/dL 0 - 14',
  ].join('\n');

  it('detecta el informe veterinario', () => {
    expect(detectarEspecie(VETERINARIO).especie).toBe('MASCOTA');
    expect(detectarEspecie(INFORME_COLOMBIANO).especie).toBe('HUMANO');
  });

  it('un informe veterinario no puede ir a la ficha de una persona', () => {
    const inf = parsearInforme(VETERINARIO, 'HUMANO');
    expect(especieIncompatible(inf, 'HUMANO')).toBe(true);
    expect(inf.avisos.join(' ')).toMatch(/veterinario/);
    // El SDMA es solo de mascotas: no se propone para una persona.
    expect(inf.filas.some((f) => f.analito.toUpperCase() === 'SDMA')).toBe(false);
  });

  it('en la ficha de la mascota sí entra', () => {
    const inf = parsearInforme(VETERINARIO, 'MASCOTA');
    expect(especieIncompatible(inf, 'MASCOTA')).toBe(false);
    expect(inf.filas.map((f) => f.codigo)).toEqual(['GLUCOSA', 'SDMA']);
  });
});

describe('bandeja de verificación', () => {
  it('convierte una fila extraída y la guarda en el formato de la hoja', () => {
    const extraida = parsearLinea('HDL COLESTEROL 48.0 mg/dL * 55 - 85')!;
    const fila = filaDesdeExtraida(extraida, 'f1');
    expect(fila).toMatchObject({ analito: 'HDL COLESTEROL', valor: '48', unidad: 'mg/dL', min: '55', max: '85', origen: 'ALTA' });
    const r = filaAResultado(fila, '2026-10-18');
    expect(r).toEqual({
      parameterName: 'HDL COLESTEROL',
      value: '48',
      unit: 'mg/dL',
      referenceRange: '55 - 85',
      isAbnormal: true,
      extractionConfidence: 'ALTA',
      verifiedBy: `${MARCA_VERIFICACION}:2026-10-18`,
    });
  });

  it('una fila corregida a mano lo deja dicho', () => {
    const fila = { ...filaDesdeExtraida(parsearLinea('GLUCOSA 95 mg/dL 70 - 100')!, 'f'), valor: '59', editada: true };
    expect(filaAResultado(fila, 'x')).toMatchObject({ value: '59', isAbnormal: true, extractionConfidence: 'CORREGIDO' });
  });

  it('una fila manual con valor cualitativo', () => {
    const fila = { ...filaVacia('m'), analito: 'Antígeno de superficie', valor: 'Negativo', min: 'Negativo' };
    expect(validarFila(fila)).toEqual({ estado: 'NORMAL', errores: [] });
    expect(filaAResultado(fila, 'x')).toMatchObject({ referenceRange: 'Negativo', isAbnormal: false, extractionConfidence: 'MANUAL' });
  });

  it('señala lo que impide guardar', () => {
    expect(validarFila(filaVacia('v')).errores).toEqual(['Falta el analito.', 'Falta el valor.']);
    const sinUnidad = { ...filaVacia('u'), analito: 'Glucosa', valor: '90' };
    expect(validarFila(sinUnidad).errores.join(' ')).toMatch(/unidad/);
    const alReves = { ...filaVacia('r'), analito: 'Glucosa', valor: '90', unidad: 'mg/dL', min: '100', max: '70' };
    expect(validarFila(alReves).errores.join(' ')).toMatch(/mínimo es mayor/);
  });
});

describe('comparativo histórico', () => {
  const examenes = [
    { id: 'e1', memberId: 'm1', examName: 'Perfil lipídico', orderedDate: '2024-03-01' },
    { id: 'e2', memberId: 'm1', examName: 'Perfil lipídico', orderedDate: '2025-03-01', performedDate: '2025-03-11' },
    { id: 'e3', memberId: 'm1', examName: 'Control', orderedDate: '2026-02-03' },
    { id: 'eX', memberId: 'otro', examName: 'Ajeno', orderedDate: '2026-01-01' },
    { id: 'e0', memberId: 'm1', examName: 'Sin valores', orderedDate: '2026-05-01' },
  ];
  const r = (id: string, examId: string, parameterName: string, value: string, unit: string, referenceRange: string) =>
    ({ id, examId, parameterName, value, unit, referenceRange, verifiedBy: 'REVISION_HUMANA:2026-01-01' });
  const resultados = {
    e1: [r('1', 'e1', 'Colesterol total', '210', 'mg/dL', '< 200'), r('2', 'e1', 'Glicemia basal', '5.2', 'mmol/L', '3.9 - 5.6')],
    e2: [r('3', 'e2', 'COLESTEROL TOTAL', '193', 'mg/dl', '80 - 200'), r('4', 'e2', 'Glucosa en suero', '104', 'mg/dL', '70 - 100')],
    e3: [r('5', 'e3', 'Colesterol', '180', 'mg/dL', '< 200'), r('6', 'e3', 'Glucosa', '92', 'mg/dL', '70 - 100')],
    eX: [r('7', 'eX', 'Glucosa', '300', 'mg/dL', '70 - 100')],
    e0: [],
  };

  const comp = construirComparativo(examenes, resultados, 'm1');
  const serie = (clave: string) => comp.series.find((s) => s.clave === clave)!;

  it('columnas: solo exámenes del paciente con valores, del más antiguo al más reciente', () => {
    expect(comp.columnas.map((c) => [c.examId, c.fecha])).toEqual([
      ['e1', '2024-03-01'], ['e2', '2025-03-11'], ['e3', '2026-02-03'],
    ]);
  });

  it('agrupa por analito canónico y unidad; nunca cruza unidades', () => {
    expect(comp.series.map((s) => s.clave)).toEqual([
      'GLUCOSA|mg/dl', 'GLUCOSA|mmol/l', 'COLESTEROL_TOTAL|mg/dl',
    ]);
    const glucosaMg = serie('GLUCOSA|mg/dl');
    expect(glucosaMg.puntos.map((p) => p.valorNum)).toEqual([104, 92]);
    expect(glucosaMg.otrasUnidades).toEqual(['mmol/L']);
    // La serie en mmol/L tiene un único dato: sin Δ.
    expect(serie('GLUCOSA|mmol/l').delta).toBeNull();
    expect(serie('GLUCOSA|mmol/l').tendencia).toBe('INSUFICIENTE');
  });

  it('Δ, Δ %, cruce de rango y tendencia', () => {
    const glucosa = serie('GLUCOSA|mg/dl');
    expect(glucosa.delta).toBe(-12);
    expect(glucosa.deltaPct).toBeCloseTo(-11.5385, 3);
    expect(glucosa.cruce).toEqual({ de: 'ALTO', a: 'NORMAL' });
    expect(glucosa.tendencia).toBe('BAJANDO');

    const colesterol = serie('COLESTEROL_TOTAL|mg/dl');
    expect(colesterol.puntos.map((p) => p.estado)).toEqual(['ALTO', 'NORMAL', 'NORMAL']);
    expect(colesterol.delta).toBe(-13);
    expect(colesterol.cruce).toBeNull();
    expect(colesterol.tendencia).toBe('BAJANDO');
  });

  it('limita el número de exámenes al más reciente', () => {
    expect(construirComparativo(examenes, resultados, 'm1', { maxExamenes: 2 }).columnas.map((c) => c.examId))
      .toEqual(['e2', 'e3']);
  });

  it('tendencia determinista con umbral de estabilidad', () => {
    expect(calcularTendencia([100])).toBe('INSUFICIENTE');
    expect(calcularTendencia([100, 103])).toBe('ESTABLE');
    expect(calcularTendencia([100, 110])).toBe('SUBIENDO');
    expect(calcularTendencia([100, 104, 98, 101])).toBe('ESTABLE');
    expect(calcularTendencia([100, 120, 90, 101])).toBe('BAJANDO');
    expect(calcularTendencia([0, 0])).toBe('ESTABLE');
    expect(calcularTendencia([0, 1])).toBe('SUBIENDO');
  });

  it('describe el Δ con signo', () => {
    expect(describirDelta(-12, -11.5385)).toBe('−12 (−11,5 %)');
    expect(describirDelta(5, null)).toBe('+5');
    expect(describirDelta(null, null)).toBe('—');
  });
});

describe('Fase B · rangos multi-tramo, parser PDF multilínea y defensa de fechas corruptas', () => {
  const TRAMOS_HBA1C: TramoReferencia[] = [
    { operador: '<', min: null, max: 5.7, etiqueta: 'Normal', nivel: 'NORMAL' },
    { operador: 'entre', min: 5.7, max: 6.4, etiqueta: 'Pre-diabetes', nivel: 'PRECAUCION' },
    { operador: '>=', min: 6.5, max: null, etiqueta: 'Alto (Diabetes)', nivel: 'ALTERADO' },
  ];

  const TRAMOS_VITAMINA_D: TramoReferencia[] = [
    { operador: '<=', min: null, max: 20, etiqueta: 'Deficiencia', nivel: 'ALTERADO' },
    { operador: 'entre', min: 21, max: 29, etiqueta: 'Insuficiencia', nivel: 'PRECAUCION' },
    { operador: '>=', min: 30, max: null, etiqueta: 'Nivel recomendado', nivel: 'NORMAL' },
  ];

  it('serializa y vuelve a parsear exactamente los tramos de HbA1c y Vitamina D con operadores <, <=, entre, >=, >', () => {
    const serHb = serializarRangoTramos(TRAMOS_HBA1C);
    expect(serHb).not.toMatch(/^[=+\-@|]/);
    expect(parsearRangoReferencia(serHb)).toEqual({ tipo: 'tramos', tramos: TRAMOS_HBA1C });

    const serVitD = serializarRangoTramos(TRAMOS_VITAMINA_D);
    expect(parsearRangoReferencia(serVitD)).toEqual({ tipo: 'tramos', tramos: TRAMOS_VITAMINA_D });
    expect(formatearRangoLegible(TRAMOS_VITAMINA_D)).toContain('<= 20: Deficiencia');
  });

  it('clasifica correctamente HbA1c (Normal, Pre-diabetes, Alto) y Vitamina D (Deficiencia, Insuficiencia, Recomendado) con coma decimal', () => {
    const serHb = serializarRangoTramos(TRAMOS_HBA1C);
    expect(evaluarValorContraReferencia('5,4', serHb, '%')).toMatchObject({
      estado: 'NORMAL',
      etiquetaEstado: 'Normal',
    });
    expect(evaluarValorContraReferencia('5,7', serHb, '%')).toMatchObject({
      estado: 'PRECAUCION',
      etiquetaEstado: 'Pre-diabetes',
    });
    expect(evaluarValorContraReferencia('6,8', serHb, '%')).toMatchObject({
      estado: 'ALTERADO',
      etiquetaEstado: 'Alto (Diabetes)',
    });

    const serVitD = serializarRangoTramos(TRAMOS_VITAMINA_D);
    expect(evaluarValorContraReferencia('18,5', serVitD, 'ng/mL')).toMatchObject({
      estado: 'ALTERADO',
      etiquetaEstado: 'Deficiencia',
    });
    expect(evaluarValorContraReferencia('25', serVitD, 'ng/mL')).toMatchObject({
      estado: 'PRECAUCION',
      etiquetaEstado: 'Insuficiencia',
    });
    expect(evaluarValorContraReferencia('35,2', serVitD, 'ng/mL')).toMatchObject({
      estado: 'NORMAL',
      etiquetaEstado: 'Nivel recomendado',
    });
  });

  it('maneja el hueco decimal 20,5 entre <= 20 y 21 - 29 como FUERA con etiqueta explícita y avisa en validarTramos', () => {
    const alertas = validarTramos(TRAMOS_VITAMINA_D);
    expect(alertas.some((a) => a.tipo === 'HUECO' && a.desde === 20 && a.hasta === 21)).toBe(true);

    const evalHueco = evaluarValorContraReferencia('20,5', serializarRangoTramos(TRAMOS_VITAMINA_D), 'ng/mL');
    expect(evalHueco).toMatchObject({
      estado: 'FUERA',
      etiquetaEstado: ETIQUETA_HUECO_TRAMOS,
      enHuecoEntreTramos: true,
    });
  });

  it('detecta solapamientos y tramos invertidos en validarTramos', () => {
    const solapados: TramoReferencia[] = [
      { operador: '<=', min: null, max: 20, etiqueta: 'Deficiencia', nivel: 'ALTERADO' },
      { operador: 'entre', min: 20, max: 29, etiqueta: 'Insuficiencia', nivel: 'PRECAUCION' },
      { operador: 'entre', min: 40, max: 30, etiqueta: 'Invertido', nivel: 'NORMAL' },
    ];
    const alertas = validarTramos(solapados);
    expect(alertas.some((a) => a.tipo === 'SOLAPAMIENTO')).toBe(true);
    expect(alertas.some((a) => a.tipo === 'TRAMO_INVALIDO')).toBe(true);
  });

  it('extrae desde texto PDF multilínea HbA1c y Vitamina D con coma decimal sin cruzar especies', () => {
    const informeFicticio = [
      'LABORATORIO CLÍNICO FICTICIO DEL NORTE',
      'Paciente: Carolina Ficticia    Cédula: 40.000.001',
      'Fecha toma de muestra: 14/04/2026',
      'HEMOGLOBINA GLICOSILADA 6,1 %',
      'Normal: < 5,7 %',
      'Pre-diabetes: 5,7 % a 6,4 %',
      'Diabetes: > 6,5 %',
      'VITAMINA D 25-OH 20,5 ng/mL',
      '<= 20 ng/mL Deficiencia',
      '21 a 29 ng/mL Insuficiencia',
      '>= 30 ng/mL Nivel recomendado',
      'HEMOGLOBINA 14,4 g/dL 12,0 - 16,0',
    ].join('\n');

    const extraido = parsearInforme(informeFicticio, 'HUMANO');
    const porCod = Object.fromEntries(extraido.filas.map((f) => [f.codigo, f]));

    expect(porCod.HBA1C).toMatchObject({
      valorNum: 6.1,
      unidad: '%',
      confianza: 'ALTA',
    });
    expect(porCod.HBA1C.tramos).toHaveLength(3);
    expect(porCod.VITAMINA_D).toMatchObject({
      valorNum: 20.5,
      unidad: 'ng/mL',
      confianza: 'ALTA',
    });
    expect(porCod.VITAMINA_D.tramos).toHaveLength(3);
    expect(porCod.HEMOGLOBINA).toMatchObject({
      valorNum: 14.4,
      unidad: 'g/dL',
      rangoMin: 12,
      rangoMax: 16,
    });

    // Aislamiento estricto por especie: plantillas humanas nunca salen para MASCOTA
    expect(obtenerPlantillasTramos('HUMANO').length).toBeGreaterThanOrEqual(2);
    expect(obtenerPlantillasTramos('MASCOTA')).toEqual([]);
    const enMascota = parsearInforme(informeFicticio, 'MASCOTA');
    expect(enMascota.filas.some((f) => f.codigo === 'HBA1C' || f.codigo === 'VITAMINA_D')).toBe(false);
  });

  it('marca fecha ISO accidental 2026-04-14T05:00:00.000Z como SIN_RANGO y Valor por corregir en evaluador y comparativo', () => {
    const evalCorrupto = evaluarValorContraReferencia('2026-04-14T05:00:00.000Z', '12.0 - 16.0', 'g/dL');
    expect(evalCorrupto).toMatchObject({
      estado: 'SIN_RANGO',
      etiquetaEstado: ETIQUETA_VALOR_CORRUPTO,
    });

    const comp = construirComparativo(
      [{ id: 'ex1', memberId: 'm-ficticio', examName: 'Hemograma Ficticio', orderedDate: '2026-04-14' }],
      {
        ex1: [
          {
            id: 'r1',
            examId: 'ex1',
            parameterName: 'Hemoglobina',
            value: '2026-04-14T05:00:00.000Z',
            unit: 'g/dL',
            referenceRange: '12.0 - 16.0',
            verifiedBy: 'REVISION_HUMANA:2026-04-14',
          },
        ],
      },
      'm-ficticio',
    );
    expect(comp.series[0].puntos[0]).toMatchObject({
      valorNum: null,
      estado: 'SIN_RANGO',
      etiquetaEstado: ETIQUETA_VALOR_CORRUPTO,
      valorCorrupto: true,
    });
  });

  it('precarga filas multi-tramo desde PDF/resultado, normaliza coma decimal y preserva id al corregir', () => {
    const informe = [
      'HEMOGLOBINA GLICOSILADA 6,1 %',
      'Normal: < 5,7 %',
      'Pre-diabetes: 5,7 % a 6,4 %',
      'Diabetes: >= 6,5 %',
    ].join('\n');
    const extraido = parsearInforme(informe, 'HUMANO');
    const fila = filaDesdeExtraida(extraido.filas[0], 'k-hba1c');
    expect(fila.modoRango).toBe('tramos');
    expect(fila.tramos).toHaveLength(3);

    const validacion = validarFilaDetallada(fila);
    expect(validacion).toMatchObject({
      estado: 'PRECAUCION',
      etiquetaEstado: 'Pre-diabetes',
      errores: [],
    });

    const guardado = filaAResultado(fila, '2026-09-01');
    expect(guardado.id).toBeUndefined();
    expect(guardado.isAbnormal).toBe(true);
    expect(guardado.referenceRange).toContain('< 5.7: Normal [NORMAL]');

    const corrupto = filaDesdeResultado(
      {
        id: 'res-corr-1',
        examId: 'ex-corr',
        parameterName: 'Hemoglobina',
        value: '2026-04-14T05:00:00.000Z',
        unit: 'g/dL',
        referenceRange: '12.0 - 16.0',
      },
      'k-corr',
    );
    expect(corrupto.valor).toBe('');
    expect(corrupto.valorCorruptoOriginal).toBe('2026-04-14T05:00:00.000Z');
    expect(pistaFechaCorrupta('2026-04-14T05:00:00.000Z')).toContain('14/04');

    const corregido = filaAResultado({ ...corrupto, valor: '14,4', editada: true }, '2026-09-02');
    expect(corregido).toEqual({
      id: 'res-corr-1',
      parameterName: 'Hemoglobina',
      value: '14.4',
      unit: 'g/dL',
      referenceRange: '12 - 16',
      isAbnormal: false,
      extractionConfidence: 'CORREGIDO',
      verifiedBy: `${MARCA_VERIFICACION}:2026-09-02`,
    });
  });
});

describe('Fase D · resumirHallazgosAlterados para Nota médica relevante', () => {
  const mkRes = (
    id: string,
    examId: string,
    parameterName: string,
    value: string,
    unit: string,
    referenceRange: string,
  ) => ({ id, examId, parameterName, value, unit, referenceRange });

  it('evalúa todos los exámenes activos (>6), usa solo el más reciente, ignora SIN_RANGO/corruptos, prioriza críticos y topa en 4', () => {
    const examenes = [
      // Examen antiguo (más allá de ventana de 6): Colesterol alto y Triglicéridos altos
      { id: 'ex1', memberId: 'm1', examName: 'Antiguo', orderedDate: '2025-01-10' },
      { id: 'ex2', memberId: 'm1', examName: 'Control 2', orderedDate: '2025-03-10' },
      { id: 'ex3', memberId: 'm1', examName: 'Control 3', orderedDate: '2025-05-10' },
      { id: 'ex4', memberId: 'm1', examName: 'Control 4', orderedDate: '2025-07-10' },
      { id: 'ex5', memberId: 'm1', examName: 'Control 5', orderedDate: '2025-09-10' },
      { id: 'ex6', memberId: 'm1', examName: 'Control 6', orderedDate: '2026-01-10' },
      { id: 'ex7', memberId: 'm1', examName: 'Control 7', orderedDate: '2026-04-10' },
      { id: 'exDel', memberId: 'm1', examName: 'Borrado', orderedDate: '2026-05-10', deletedAt: '2026-05-11T00:00:00Z' },
    ];
    const resultados = {
      // ex1 tenía Colesterol alto y Creatinina alta, pero Colesterol se normalizó en ex7 y Creatinina no se repitió (>6 exámenes atrás!)
      ex1: [
        mkRes('r1', 'ex1', 'Colesterol total', '250', 'mg/dL', '< 200'),
        mkRes('r2', 'ex1', 'Creatinina', '1.9', 'mg/dL', '0.6 - 1.2'),
      ],
      // ex2 trae Precaución (Vitamina D Insuficiencia)
      ex2: [
        mkRes('r3', 'ex2', 'Vitamina D', '24', 'ng/mL', '<= 20: Deficiencia [ALTERADO] | 21 - 29: Insuficiencia [PRECAUCION] | >= 30: Recomendado [NORMAL]'),
      ],
      // ex3 trae Precaución (HbA1c Pre-diabetes) + SIN_RANGO + fecha corrupta (excluidos!)
      ex3: [
        mkRes('r4', 'ex3', 'HbA1c', '6.0', '%', '< 5.7: Normal [NORMAL] | 5.7 - 6.4: Pre-diabetes [PRECAUCION] | >= 6.5: Alto [ALTERADO]'),
        mkRes('r5', 'ex3', 'Nota suelta', 'Positivo', '', ''),
        mkRes('r6', 'ex3', 'Hemoglobina', '2026-04-14T05:00:00.000Z', 'g/dL', '12 - 16'),
      ],
      ex4: [mkRes('r7', 'ex4', 'TSH', '6.8', 'mUI/L', '0.4 - 4.5')],
      ex5: [mkRes('r8', 'ex5', 'Triglicéridos', '240', 'mg/dL', '< 150')],
      ex6: [mkRes('r9', 'ex6', 'Glucosa', '132', 'mg/dL', '70 - 100')],
      // ex7 normaliza Colesterol total -> desaparece la alerta de ex1
      ex7: [mkRes('r10', 'ex7', 'Colesterol total', '175', 'mg/dL', '< 200')],
      // Examen dado de baja: nunca debe entrar
      exDel: [mkRes('r11', 'exDel', 'Sodio', '165', 'mEq/L', '135 - 145')],
    };

    const resumen = resumirHallazgosAlterados(examenes, resultados, 'm1');
    // Hallazgos vigentes esperados:
    // Prioridad 1 (críticos, por fecha desc): Glucosa (ex6), Triglicéridos (ex5), TSH (ex4), Creatinina (ex1) -> 4
    // Prioridad 2 (PRECAUCION, por fecha desc): HbA1c (ex3), Vitamina D (ex2) -> 2
    // Total = 6 (sin Colesterol normalizado, sin Nota SIN_RANGO, sin Hemoglobina corrupta, sin Sodio borrado)
    expect(resumen.totalAlterados).toBe(6);
    expect(resumen.restantes).toBe(2);
    expect(resumen.visibles).toHaveLength(4);
    expect(resumen.visibles.map((h) => [h.nombre, h.prioridad])).toEqual([
      ['Glucosa', 1],
      ['Triglicéridos', 1],
      ['TSH', 1],
      ['Creatinina', 1],
    ]);

    // Cuando todos los críticos se normalizan, suben los de PRECAUCION en orden descendente
    const sinCriticos = resumirHallazgosAlterados(
      [examenes[1], examenes[2]],
      { ex2: resultados.ex2, ex3: [resultados.ex3[0]] },
      'm1',
    );
    expect(sinCriticos.totalAlterados).toBe(2);
    expect(sinCriticos.visibles.map((h) => [h.etiquetaEstado, h.prioridad])).toEqual([
      ['Pre-diabetes', 2],
      ['Insuficiencia', 2],
    ]);
  });
});
