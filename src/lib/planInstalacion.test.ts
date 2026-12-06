import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CARPETA_RAIZ,
  CLAVE_ID_HOJA,
  CLAVE_RECORDATORIOS_D1,
  CLAVE_ULTIMO_RESPALDO,
  DISPARADORES,
  DIAS_RETENCION_TEMPORAL,
  FUNCION_MENU_SIMPLE,
  LIMITE_EJECUCION_MS,
  MARGEN_CUOTA_CORREO_DIARIO,
  MAX_RESPALDOS_AUTOMATICOS,
  SEMILLA_CATALOGO_VACUNAS,
  SEMILLA_DOMINIOS,
  SUBCARPETAS,
  UMBRAL_ALERTA_MS,
  URL_APP_PATE,
  actualizarRegistroEnviadosD1,
  archivosTemporalesVencidos,
  carpetasQueFaltan,
  construirRespaldoRestaurable,
  debeCrearRespaldoSemanal,
  encabezadosDe,
  esNombreRespaldoAutomatico,
  esOrigenPwaValido,
  fechaIsoDia,
  fechaMananaBogota,
  filasCatalogoVacunas,
  filasDominios,
  htmlConexion,
  nombreArchivoRespaldo,
  parsearRegistroEnviadosD1,
  pestanasQueFaltan,
  planDeDisparadores,
  planificarRecordatoriosDiaAntes,
  puedeEnviarCorreoRutinario,
  respaldosExcedentesABorrar,
  urlPwaEfectiva,
  veredictoDuracion,
} from './planInstalacion';
import { NOMBRES_PESTANAS, pestanaPorNombre } from './esquemaHoja';

/**
 * Las decisiones del instalador, probadas sin abrir un navegador.
 *
 * Lo que estas pruebas NO pueden decir es si las llamadas a Google funcionan.
 * Eso lo dice una ejecución real, y por eso E2 tiene además una validación
 * manual con su guion. Aquí se fija lo que se puede fijar: que el plan sea
 * correcto antes de que alguien lo ejecute sobre su Drive.
 */

describe('pestañas que faltan', () => {
  it('en una hoja recién copiada, faltan las 22', () => {
    // Una hoja nueva trae «Hoja 1» y nada más.
    expect(pestanasQueFaltan(['Hoja 1'])).toHaveLength(22);
  });

  it('en una hoja ya instalada, no falta ninguna', () => {
    expect(pestanasQueFaltan(NOMBRES_PESTANAS)).toEqual([]);
  });

  it('una instalación a medias se completa con lo que falte', () => {
    const aMedias = NOMBRES_PESTANAS.slice(0, 5);
    const faltan = pestanasQueFaltan(aMedias);
    expect(faltan).toHaveLength(NOMBRES_PESTANAS.length - 5);
    expect(faltan).not.toContain(NOMBRES_PESTANAS[0]);
    expect(faltan[0]).toBe(NOMBRES_PESTANAS[5]);
  });

  it('Bloque J · a una hoja en v4 —como la oficial— solo le falta TAREAS', () => {
    const v4 = JSON.parse(readFileSync(join(process.cwd(), 'scripts', 'esquema-v4.json'), 'utf8'));
    expect(pestanasQueFaltan(Object.keys(v4.pestanas))).toEqual(['TAREAS']);
  });

  it('respeta el orden del esquema, no el de la hoja', () => {
    // Si alguien reordenó las pestañas a mano, las que falten se crean donde
    // les toca por esquema, no al final de lo que hubiera.
    const desordenada = [...NOMBRES_PESTANAS].reverse().slice(0, 3);
    const faltan = pestanasQueFaltan(desordenada);
    const esperado = NOMBRES_PESTANAS.filter((n) => !desordenada.includes(n));
    expect(faltan).toEqual(esperado);
  });

  it('con una lista ausente no se rompe', () => {
    expect(pestanasQueFaltan(undefined as never)).toHaveLength(22);
  });
});

describe('encabezados de una pestaña', () => {
  it('devuelve los del esquema', () => {
    expect(encabezadosDe('ACCESO')).toEqual([...pestanaPorNombre('ACCESO')!.encabezados]);
  });

  it('devuelve una copia, no la lista viva', () => {
    // Un instalador que ordenara o recortara la lista devuelta corrompería el
    // esquema para todo lo que viniera después en la misma ejecución.
    const copia = encabezadosDe('ACCESO')!;
    copia.push('columna_intrusa');
    expect(encabezadosDe('ACCESO')).not.toContain('columna_intrusa');
  });

  it('con un nombre que no existe devuelve null, no una lista vacía', () => {
    // Vacío y «no existe» son cosas distintas: crear una pestaña sin
    // encabezados por una errata en el nombre es peor que fallar.
    expect(encabezadosDe('PESTAÑA_INVENTADA')).toBeNull();
  });
});

describe('árbol de Drive', () => {
  it('son tres carpetas, con nombres estables', () => {
    expect([...SUBCARPETAS]).toEqual(['Documentos', 'Respaldos', 'Temporal']);
    expect(CARPETA_RAIZ).toBe('Paté · Salud Familiar');
  });

  it('en un Drive limpio hay que crear las tres', () => {
    expect(carpetasQueFaltan([])).toHaveLength(3);
  });

  it('no recrea las que ya están', () => {
    expect(carpetasQueFaltan(['Documentos', 'Temporal'])).toEqual(['Respaldos']);
  });

  it('la carpeta Temporal tiene una política de vaciado, no solo un nombre', () => {
    // Una carpeta «temporal» sin retención escrita es donde se quedan
    // documentos de pacientes para siempre.
    expect(SUBCARPETAS).toContain('Temporal');
    expect(DIAS_RETENCION_TEMPORAL).toBeGreaterThan(0);
    expect(DIAS_RETENCION_TEMPORAL).toBeLessThanOrEqual(30);
  });
});

describe('plan de disparadores', () => {
  it('son tres, y ninguno repite función', () => {
    // La cuota es de 20 por script. Tres fijos dejan sitio de sobra; un
    // disparador por orden médica no cabría.
    expect(DISPARADORES).toHaveLength(3);
    const funciones = DISPARADORES.map((d) => d.funcion);
    expect(new Set(funciones).size).toBe(3);
  });

  it('en un proyecto limpio no borra nada y crea los tres', () => {
    const plan = planDeDisparadores([]);
    expect(plan.aBorrar).toEqual([]);
    expect(plan.aCrear).toHaveLength(3);
  });

  it('reejecutar NO duplica: borra los suyos antes de crearlos', () => {
    // Es el criterio 4 que E0-bis traspasó a E2. Con tres disparadores ya
    // puestos, una segunda pasada los borra y vuelve a dejar tres.
    const yaPuestos = DISPARADORES.map((d) => d.funcion);
    const plan = planDeDisparadores(yaPuestos);
    expect(plan.aBorrar).toEqual(yaPuestos);
    expect(plan.aCrear).toHaveLength(3);
    const despues = yaPuestos.length - plan.aBorrar.length + plan.aCrear.length;
    expect(despues).toBe(3);
  });

  it('si una instalación anterior duplicó uno, esta pasada lo deja en uno', () => {
    const duplicado = ['tareaDiaria', 'tareaDiaria', 'tareaDiaria'];
    const plan = planDeDisparadores(duplicado);
    expect(plan.aBorrar).toHaveLength(3);
    expect(plan.aCrear.filter((d) => d.funcion === 'tareaDiaria')).toHaveLength(1);
  });

  it('no toca los disparadores que puso otra persona', () => {
    // Borrar un disparador ajeno es tomar una decisión sobre el proyecto de
    // alguien más. Se dejan, y se informa de ellos.
    const plan = planDeDisparadores(['tareaDiaria', 'miMacroPersonal']);
    expect(plan.aBorrar).toEqual(['tareaDiaria']);
    expect(plan.ajenos).toEqual(['miMacroPersonal']);
  });

  it('NO instala un disparador sobre `onOpen`', () => {
    // `Instalador.gs` ya define un `onOpen` simple que Apps Script ejecuta
    // solo. Un disparador instalable encima construiría el menú dos veces en
    // cada apertura.
    expect(DISPARADORES.map((d) => d.funcion)).not.toContain(FUNCION_MENU_SIMPLE);
  });

  it('el diario corre de madrugada, antes de que nadie abra la aplicación', () => {
    const diario = DISPARADORES.find((d) => d.tipo === 'DIARIO')!;
    expect(diario.hora).toBeGreaterThanOrEqual(0);
    expect(diario.hora).toBeLessThan(12);
  });

  it('cada disparador dice para qué está', () => {
    // Un disparador sin motivo escrito es un disparador que nadie se atreve a
    // borrar dentro de un año.
    for (const d of DISPARADORES) {
      expect(d.motivo.length, d.funcion).toBeGreaterThan(20);
    }
  });
});

describe('semillas', () => {
  it('los dominios se siembran activos y con etiqueta legible', () => {
    const filas = filasDominios('2026-09-11T00:00:00.000Z');
    expect(filas).toHaveLength(SEMILLA_DOMINIOS.length);
    expect(filas[0][3]).toBe('SI');
    expect(filas[0][2].length).toBeGreaterThan(0);
  });

  it('cada fila de semilla encaja con los encabezados de su pestaña', () => {
    // Sembrar una fila más corta o más larga que la cabecera desplaza columnas
    // en silencio, y el error aparece cuando alguien lee un dato en el sitio
    // de otro.
    expect(filasDominios('x')[0]).toHaveLength(encabezadosDe('DOMINIOS_AUTORIZADOS')!.length);
    expect(filasCatalogoVacunas()[0]).toHaveLength(encabezadosDe('CATALOGO_VACUNAS')!.length);
  });

  it('los identificadores de semilla son únicos y se reconocen como tales', () => {
    const ids = [...filasDominios('x'), ...filasCatalogoVacunas()].map((f) => f[0]);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id, id).toContain('semilla');
  });

  it('el catálogo cubre perro y gato, y no declara nada obligatorio por su cuenta', () => {
    const especies = new Set(SEMILLA_CATALOGO_VACUNAS.map((v) => v[0]));
    expect(especies).toContain('PERRO');
    expect(especies).toContain('GATO');

    // El catálogo es una referencia para no escribir el nombre a mano, no una
    // pauta clínica. Quien decide es el veterinario.
    for (const fila of filasCatalogoVacunas()) {
      expect(fila[5]).toBe('NO');
    }
  });

  it('ninguna semilla trae datos de una familia real', () => {
    const texto = JSON.stringify([...SEMILLA_DOMINIOS, ...SEMILLA_CATALOGO_VACUNAS]);
    expect(texto).not.toContain('@gmail.com');
    expect(texto).not.toMatch(/\d{6,}/);
  });
});

describe('duración de la instalación', () => {
  it('el límite y el umbral están donde dice la cuota de Google', () => {
    expect(LIMITE_EJECUCION_MS).toBe(360_000);
    expect(UMBRAL_ALERTA_MS).toBeLessThan(LIMITE_EJECUCION_MS);
  });

  it('clasifica lo medido en tres tramos', () => {
    expect(veredictoDuracion(12_000)).toBe('HOLGADO');
    expect(veredictoDuracion(90_000)).toBe('ACEPTABLE');
    expect(veredictoDuracion(200_000)).toBe('PARTIR');
  });

  it('avisa mucho antes del límite, no cuando ya se pasó', () => {
    // Si el veredicto llegara a los 6 minutos, lo daría la familia que se
    // quedó a medias, no nosotros.
    expect(veredictoDuracion(LIMITE_EJECUCION_MS - 1)).toBe('PARTIR');
    expect(UMBRAL_ALERTA_MS).toBeLessThanOrEqual(LIMITE_EJECUCION_MS / 2);
  });
});

describe('el Instalacion.gs generado', () => {
  it('lleva las funciones que el instalador va a llamar', () => {
    const gs = readFileSync(
      join(__dirname, '..', '..', 'apps-script', 'plantilla', 'Instalacion.gs'),
      'utf8',
    );
    for (const fn of [
      'function pestanasQueFaltan',
      'function encabezadosDe',
      'function carpetasQueFaltan',
      'function planDeDisparadores',
      'function filasDominios',
      'function filasCatalogoVacunas',
      'function veredictoDuracion',
      'function urlPwaEfectiva',
      'function archivosTemporalesVencidos',
      'function debeCrearRespaldoSemanal',
      'function construirRespaldoRestaurable',
      'function respaldosExcedentesABorrar',
      'function puedeEnviarCorreoRutinario',
      'function fechaMananaBogota',
      'function planificarRecordatoriosDiaAntes',
      'function parsearRegistroEnviadosD1',
      'function actualizarRegistroEnviadosD1',
    ]) {
      expect(gs, fn).toContain(fn);
    }
    expect(gs).toContain(`var CLAVE_ID_HOJA = '${CLAVE_ID_HOJA}'`);
    expect(gs).toContain(`var CLAVE_ULTIMO_RESPALDO = '${CLAVE_ULTIMO_RESPALDO}'`);
    expect(gs).toContain(`var CLAVE_RECORDATORIOS_D1 = '${CLAVE_RECORDATORIOS_D1}'`);
  });
});

describe('Fase 5 · recordatorios consolidados D-1 cero spam', () => {
  const encPacientes = encabezadosDe('PACIENTES')!;
  const encAcceso = encabezadosDe('ACCESO')!;
  const encCitas = encabezadosDe('CITAS')!;
  const encControles = encabezadosDe('CONTROLES')!;

  function filaDesdeMapa(enc: readonly string[], valores: Record<string, unknown>): unknown[] {
    return enc.map((col) => (col in valores ? valores[col] : ''));
  }

  it('fechaMananaBogota calcula el día siguiente en UTC-5 aunque en UTC ya sea el otro día', () => {
    // 2026-11-18T02:00:00Z corresponde a 2026-11-17 21:00 en Bogotá -> mañana = 2026-11-18
    const ms = Date.parse('2026-11-18T02:00:00Z');
    expect(fechaMananaBogota(ms)).toBe('2026-11-18');
  });

  it('devuelve cero envíos en días sin citas programadas ni controles pendientes para mañana (cero spam)', () => {
    const plan = planificarRecordatoriosDiaAntes({
      fechaObjetivo: '2026-11-19',
      emailTitular: 'titular@example.invalid',
      filasAcceso: [encAcceso],
      filasPacientes: [
        encPacientes,
        filaDesdeMapa(encPacientes, { id: 'p1', tipo: 'HUMANO', nombre: 'Ana Ejemplo', activo: true }),
      ],
      filasCitas: [
        encCitas,
        // Fecha distinta
        filaDesdeMapa(encCitas, {
          id: 'c_otra',
          paciente_id: 'p1',
          fecha: '2026-11-25',
          hora: '09:00',
          estado: 'SCHEDULED',
          especialidad: 'Pediatría',
        }),
        // Completada para mañana
        filaDesdeMapa(encCitas, {
          id: 'c_comp',
          paciente_id: 'p1',
          fecha: '2026-11-19',
          hora: '10:00',
          estado: 'COMPLETED',
          especialidad: 'Cardiología',
        }),
      ],
      filasControles: [encControles],
    });

    expect(plan.envios).toEqual([]);
    expect(plan.omitidosPorDuplicado).toBe(0);
  });

  it('consolida en 1 correo por destinatario, autoriza responsable_email solo si está ACTIVO, protege privacidad y respeta idempotencia', () => {
    const filasAcceso = [
      encAcceso,
      filaDesdeMapa(encAcceso, { email: 'titular.principal@gmail.com', rol: 'TITULAR', estado: 'ACTIVO' }),
      filaDesdeMapa(encAcceso, { email: 'cuidador.activo@example.invalid', rol: 'CUIDADOR', estado: 'ACTIVO' }),
      filaDesdeMapa(encAcceso, { email: 'excuidador@example.invalid', rol: 'CUIDADOR', estado: 'REVOCADO' }),
      filaDesdeMapa(encAcceso, { email: 'invitado@example.invalid', rol: 'MIEMBRO', estado: 'PENDIENTE' }),
    ];

    const filasPacientes = [
      encPacientes,
      filaDesdeMapa(encPacientes, { id: 'p_ana', tipo: 'HUMANO', nombre: 'Ana Ejemplo', activo: true }),
      filaDesdeMapa(encPacientes, { id: 'p_pet', tipo: 'MASCOTA', nombre: 'Bimba Mascota', activo: true }),
      filaDesdeMapa(encPacientes, { id: 'p_baja', tipo: 'HUMANO', nombre: 'Borrado Ejemplo', activo: true, borrado_en: '2026-11-01T10:00:00Z' }),
    ];

    const filasCitas = [
      encCitas,
      // 1. Cita humana mañana con cuidador activo y alias Gmail del titular en responsable (no debe duplicar titular)
      filaDesdeMapa(encCitas, {
        id: 'cita_1',
        paciente_id: 'p_ana',
        titulo: 'DIAGNOSTICO CONFIDENCIAL RESERVADO',
        especialidad: 'Cardiología',
        institucion: 'Centro Médico Norte',
        fecha: new Date('2026-11-19T05:00:00.000Z'), // 2026-11-19 00:00 Bogotá
        hora: '08:30',
        estado: 'SCHEDULED',
        notas: 'Consultorio: 304 Torre B · Dirección: Calle 100 # 15-20 · Llegar 20 min antes · Nota clínica sensible privada',
        responsable_email: 'cuidador.activo@example.invalid',
      }),
      // 2. Cita humana mañana cuyo responsable tiene alias del titular + otro revocado ignorado
      filaDesdeMapa(encCitas, {
        id: 'cita_2',
        paciente_id: 'p_ana',
        titulo: 'MOTIVO PRIVADO OCULTO',
        especialidad: 'Oftalmología',
        institucion: 'Sede Sur',
        fecha: '2026-11-19',
        hora: '14:00',
        estado: 'SCHEDULED',
        responsable_email: 'titularprincipal+familia@gmail.com',
      }),
      // 3. Cita que luego fue cancelada (última fila gana -> se excluye)
      filaDesdeMapa(encCitas, {
        id: 'cita_cancel',
        paciente_id: 'p_ana',
        fecha: '2026-11-19',
        hora: '16:00',
        estado: 'SCHEDULED',
        especialidad: 'Dermatología',
      }),
      filaDesdeMapa(encCitas, {
        id: 'cita_cancel',
        paciente_id: 'p_ana',
        fecha: '2026-11-19',
        hora: '16:00',
        estado: 'CANCELLED',
        especialidad: 'Dermatología',
      }),
      // 4. Cita de mascota mañana (excluida)
      filaDesdeMapa(encCitas, {
        id: 'cita_vet',
        paciente_id: 'p_pet',
        fecha: '2026-11-19',
        hora: '11:00',
        estado: 'SCHEDULED',
        especialidad: 'Veterinaria',
      }),
      // 5. Paciente dado de baja (excluido)
      filaDesdeMapa(encCitas, {
        id: 'cita_baja',
        paciente_id: 'p_baja',
        fecha: '2026-11-19',
        hora: '12:00',
        estado: 'SCHEDULED',
        especialidad: 'Medicina General',
      }),
    ];

    const filasControles = [
      encControles,
      // Control humano pendiente para mañana con responsable revocado -> solo va al titular
      filaDesdeMapa(encControles, {
        id: 'ctrl_1',
        paciente_id: 'p_ana',
        tipo: 'Control Endocrinología',
        fecha_programada: '2026-11-19',
        estado: 'SCHEDULED',
        notas: 'Evaluar resultado clínico reservado [orden:ord-1]',
        responsable_email: 'excuidador@example.invalid',
      }),
      // Control veterinario VET_ mañana -> excluido
      filaDesdeMapa(encControles, {
        id: 'ctrl_vet',
        paciente_id: 'p_pet',
        tipo: 'VET_DESPARASITACION',
        fecha_programada: '2026-11-19',
        estado: 'SCHEDULED',
      }),
      // Control dado de baja -> excluido
      filaDesdeMapa(encControles, {
        id: 'ctrl_borrado',
        paciente_id: 'p_ana',
        tipo: 'Control borrado',
        fecha_programada: '2026-11-19',
        estado: 'SCHEDULED',
        borrado_en: '2026-11-10T10:00:00Z',
      }),
    ];

    const plan = planificarRecordatoriosDiaAntes({
      fechaObjetivo: '2026-11-19',
      emailTitular: 'titular.principal@gmail.com',
      filasAcceso,
      filasPacientes,
      filasCitas,
      filasControles,
      urlPwa: 'https://pate.example.invalid',
    });

    // Exactamente 2 correos: 1 consolidado para titular y 1 para el cuidador activo
    expect(plan.envios).toHaveLength(2);

    const envioCuidador = plan.envios.find((e) => e.destinatario === 'cuidador.activo@example.invalid');
    const envioTitular = plan.envios.find((e) => e.destinatario === 'titularprincipal@gmail.com');

    expect(envioCuidador).toBeDefined();
    expect(envioCuidador!.items).toHaveLength(1);
    expect(envioCuidador!.claves).toEqual(['CITA:cita_1|cuidador.activo@example.invalid']);

    expect(envioTitular).toBeDefined();
    // cita_1 + cita_2 + ctrl_1 consolidados en un único correo
    expect(envioTitular!.items).toHaveLength(3);
    expect(envioTitular!.cuerpo).toContain('Cardiología');
    expect(envioTitular!.cuerpo).toContain('Oftalmología');
    expect(envioTitular!.cuerpo).toContain('Control Endocrinología');
    expect(envioTitular!.cuerpo).toContain('Consultorio 304 Torre B');
    expect(envioTitular!.cuerpo).toContain('Llegar 20 min antes');
    expect(envioTitular!.cuerpo).toContain('Paciente: Ana');

    // Ley 1581: cero diagnósticos, apellidos, notas clínicas libres, medicamentos ni mascotas
    const todoElTexto = plan.envios.map((e) => `${e.asunto}\n${e.cuerpo}`).join('\n');
    expect(todoElTexto).not.toContain('DIAGNOSTICO CONFIDENCIAL RESERVADO');
    expect(todoElTexto).not.toContain('MOTIVO PRIVADO OCULTO');
    expect(todoElTexto).not.toContain('Nota clínica sensible privada');
    expect(todoElTexto).not.toContain('Evaluar resultado clínico reservado');
    expect(todoElTexto).not.toContain('Ejemplo');
    expect(todoElTexto).not.toContain('Bimba');
    expect(todoElTexto).not.toContain('Dermatología');
    expect(todoElTexto).not.toContain('VET_DESPARASITACION');

    // Idempotencia al re-ejecutar el mismo día + depuración de días pasados
    const todasLasClaves = plan.envios.flatMap((e) => e.claves);
    const jsonAyer = JSON.stringify({ '2026-11-18': ['CITA:ayer|x@example.invalid'] });
    const previosHoy = parsearRegistroEnviadosD1(jsonAyer, '2026-11-19');
    expect(previosHoy).toEqual([]);
    const jsonProp = actualizarRegistroEnviadosD1(previosHoy, '2026-11-19', todasLasClaves);
    // Solo conserva la fecha objetivo actual
    expect(parsearRegistroEnviadosD1(jsonProp, '2026-11-18')).toEqual([]);
    const leidas = parsearRegistroEnviadosD1(jsonProp, '2026-11-19');
    expect(leidas).toEqual(todasLasClaves);

    const reintento = planificarRecordatoriosDiaAntes({
      fechaObjetivo: '2026-11-19',
      emailTitular: 'titular.principal@gmail.com',
      filasAcceso,
      filasPacientes,
      filasCitas: [
        ...filasCitas,
        filaDesdeMapa(encCitas, {
          id: 'cita_nueva',
          paciente_id: 'p_ana',
          fecha: '2026-11-19',
          hora: '17:00',
          estado: 'SCHEDULED',
          especialidad: 'Nutrición',
        }),
      ],
      filasControles,
      yaEnviados: leidas,
    });

    // Solo notifica la cita nueva agregada después; omite las 4 claves previas
    expect(reintento.omitidosPorDuplicado).toBe(4);
    expect(reintento.envios).toHaveLength(1);
    expect(reintento.envios[0].claves).toEqual(['CITA:cita_nueva|titularprincipal@gmail.com']);
  });
});

describe('Fase 5 · URL_PWA dinámica, continuidad tareaDiaria y diálogo de conexión', () => {
  it('urlPwaEfectiva respeta PropertiesService, luego el origen del cliente y por último el respaldo oficial', () => {
    expect(esOrigenPwaValido('https://mi-pate.example.invalid/')).toBe(true);
    expect(esOrigenPwaValido('http://inseguro.example.invalid')).toBe(false);
    expect(esOrigenPwaValido('https://user@malo.example.invalid')).toBe(false);
    expect(esOrigenPwaValido('https://mi-pate.example.invalid/ruta')).toBe(false);

    expect(urlPwaEfectiva('https://propia.example.invalid/', 'https://cliente.example.invalid')).toBe(
      'https://propia.example.invalid',
    );
    expect(urlPwaEfectiva('', 'https://cliente.example.invalid/')).toBe('https://cliente.example.invalid');
    expect(urlPwaEfectiva(null, 'http://no-https.example.invalid')).toBe(URL_APP_PATE);
  });

  it('archivosTemporalesVencidos selecciona únicamente archivos con más de 7 días de antigüedad', () => {
    const ahoraMs = Date.parse('2026-11-29T11:00:00Z');
    const vencidos = archivosTemporalesVencidos(
      [
        { id: 'tmp-viejo-1', name: 'borrador-1.pdf', modifiedTime: '2026-11-20T10:00:00Z' },
        { id: 'tmp-exacto-7d', name: 'limite.pdf', modifiedTime: '2026-11-22T11:00:00Z' },
        { id: 'tmp-reciente', name: 'hoy.jpg', modifiedTime: '2026-11-28T15:00:00Z' },
        { id: 'tmp-sin-fecha', name: 'sin-fecha.pdf' },
        { id: 'tmp-invalido', name: 'roto.pdf', modifiedTime: 'no-es-fecha' },
      ],
      ahoraMs,
    );
    expect(vencidos).toEqual(['tmp-viejo-1']);
  });

  it('debeCrearRespaldoSemanal es idempotente el mismo día y dispara en domingo o tras >= 7 días', () => {
    // 2026-11-29 11:00 UTC = domingo 06:00 en America/Bogota (UTC-5)
    const domingoMs = Date.parse('2026-11-29T11:00:00Z');
    expect(fechaIsoDia(domingoMs)).toBe('2026-11-29');

    // Domingo con respaldo previo de hace 3 días -> toca respaldo por domingo
    expect(debeCrearRespaldoSemanal(domingoMs, '2026-11-26')).toEqual({
      ejecutar: true,
      fechaDia: '2026-11-29',
      motivo: 'DOMINGO',
    });

    // Reejecución el mismo domingo -> NO duplica (idempotente)
    expect(debeCrearRespaldoSemanal(domingoMs, '2026-11-29')).toEqual({
      ejecutar: false,
      fechaDia: '2026-11-29',
      motivo: 'YA_HECHO_HOY',
    });

    // Martes (2026-12-01) con respaldo hace 2 días -> NO toca
    const martesMs = Date.parse('2026-12-01T11:00:00Z');
    expect(debeCrearRespaldoSemanal(martesMs, '2026-11-29')).toEqual({
      ejecutar: false,
      fechaDia: '2026-12-01',
      motivo: 'NO_TOCA',
    });

    // Martes con respaldo hace 7 días -> toca por intervalo vencido
    expect(debeCrearRespaldoSemanal(martesMs, '2026-11-24')).toEqual({
      ejecutar: true,
      fechaDia: '2026-12-01',
      motivo: 'INTERVALO_VENCIDO',
    });

    // Primera ejecución (sin fecha previa) -> toca respaldo
    expect(debeCrearRespaldoSemanal(martesMs, null)).toEqual({
      ejecutar: true,
      fechaDia: '2026-12-01',
      motivo: 'INTERVALO_VENCIDO',
    });
  });

  it('construirRespaldoRestaurable incluye metadatos de esquema y excluye token_hash y token_expira de ACCESO', () => {
    const encAcceso = encabezadosDe('ACCESO')!;
    const filaTitular = encAcceso.map((col) => {
      if (col === 'email') return 'titular@example.invalid';
      if (col === 'rol') return 'TITULAR';
      if (col === 'token_hash') return 'HASH_SECRETO_QUE_NO_DEBE_SALIR';
      if (col === 'token_expira') return '2026-12-10T00:00:00Z';
      return '';
    });

    const respaldo = construirRespaldoRestaurable({
      fechaDia: '2026-11-29',
      creadoEnIso: '2026-11-29T11:00:00.000Z',
      versionEsquema: 6,
      versionContrato: 'e8',
      tablas: {
        CONFIG: [encabezadosDe('CONFIG')!, ['fam-01', 'Familia Prueba', 'titular@example.invalid', '2026-01-01', 6, 'sucesor@example.invalid']],
        ACCESO: [encAcceso, filaTitular],
      },
    });

    expect(respaldo.formato).toBe('pate-respaldo-v1');
    expect(respaldo.fecha).toBe('2026-11-29');
    expect(respaldo.versionEsquema).toBe(6);
    expect(respaldo.versionContrato).toBe('e8');
    expect(respaldo.tablas.ACCESO[0]).not.toContain('token_hash');
    expect(respaldo.tablas.ACCESO[0]).not.toContain('token_expira');
    expect(JSON.stringify(respaldo)).not.toContain('HASH_SECRETO_QUE_NO_DEBE_SALIR');
    expect(JSON.stringify(respaldo)).toContain('Familia Prueba');
  });

  it('respaldosExcedentesABorrar conserva exactamente las últimas 8 copias automáticas e ignora archivos manuales', () => {
    expect(MAX_RESPALDOS_AUTOMATICOS).toBe(8);
    expect(esNombreRespaldoAutomatico(nombreArchivoRespaldo('2026-11-29'))).toBe(true);
    expect(esNombreRespaldoAutomatico('copia-manual-titular.json')).toBe(false);

    const archivos = [
      { id: 'manual-1', name: 'mi-respaldo-personal.json', modifiedTime: '2025-01-01T00:00:00Z' },
      ...Array.from({ length: 11 }, (_, idx) => {
        const dia = String(idx + 1).padStart(2, '0');
        return {
          id: `auto-${dia}`,
          name: `respaldo-2026-11-${dia}.json`,
          modifiedTime: `2026-11-${dia}T11:00:00Z`,
        };
      }),
    ];

    const aBorrar = respaldosExcedentesABorrar(archivos);
    expect(aBorrar).toHaveLength(3);
    expect(aBorrar).toEqual(['auto-03', 'auto-02', 'auto-01']);
    expect(aBorrar).not.toContain('manual-1');
  });

  it('puedeEnviarCorreoRutinario conserva siempre un margen mínimo de 10 correos diarios', () => {
    expect(MARGEN_CUOTA_CORREO_DIARIO).toBe(10);
    expect(puedeEnviarCorreoRutinario(0)).toBe(false);
    expect(puedeEnviarCorreoRutinario(9)).toBe(false);
    expect(puedeEnviarCorreoRutinario(10)).toBe(false);
    expect(puedeEnviarCorreoRutinario(11)).toBe(true);
    expect(puedeEnviarCorreoRutinario(85)).toBe(true);
  });

  it('htmlConexion incluye la guía de Errata E-1 y la advertencia contra «Cualquier usuario con una cuenta de Google»', () => {
    const html = htmlConexion('https://pate.example.invalid', null);
    expect(html).toContain('Google no ha verificado esta aplicación');
    expect(html).toContain('Configuración avanzada');
    expect(html).toContain('Cualquier usuario');
    expect(html).toContain('NO elijas «Cualquier usuario con una cuenta de Google»');
  });
});
