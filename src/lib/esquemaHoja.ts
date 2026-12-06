/**
 * Esquema de la hoja del titular — Paté · Salud Familiar (Bloque E, E1)
 * ════════════════════════════════════════════════════════════════════════════
 *
 * UNA SOLA DEFINICIÓN, DOS CONSUMIDORES
 * ─────────────────────────────────────
 * El grupo familiar **es** la hoja de cálculo del titular. Su estructura la
 * necesitan dos programas que no comparten ejecución: el instalador de Apps
 * Script, que crea las pestañas, y la PWA, que las lee y las escribe.
 *
 * Definirla dos veces garantiza que diverjan. Aquí está la única definición;
 * `apps-script/plantilla/Esquema.gs` se **genera** desde este fichero con
 * `scripts/generar-esquema-gs.mjs`, y una prueba falla si el generado se
 * queda atrás. Nadie edita el `.gs` a mano.
 *
 * POR QUÉ 21 PESTAÑAS Y NO 18
 * ───────────────────────────
 * La especificación dice «18 pestañas» en su §7 y enumera **19** en su §2.1.
 * Además, dos cosas que la aplicación ya guarda hoy no tenían dónde aterrizar:
 *
 *   · **PESOS** — la serie de pesajes de una mascota (D2). No es un control de
 *     salud periódico: es una serie temporal con su propia cadencia.
 *   · **HISTORIAL** — los eventos clínicos (`MedicalHistoryEvent` en humanos,
 *     el historial veterinario en mascotas). `AUDITORIA` no sirve: esa registra
 *     quién hizo qué en el sistema, no qué le pasó a un paciente.
 *
 * Sin estas dos, la migración del E10 tendría datos sin destino, que es la
 * forma más silenciosa de perderlos.
 *
 * UNA MASCOTA ES UNA FILA MÁS
 * ───────────────────────────
 * `PACIENTES` es el núcleo común y `tipo` distingue `HUMANO` de `MASCOTA`. Las
 * vacunas, los documentos, el historial y los recordatorios **no** se duplican
 * por especie: llevan `paciente_id` y ya está. Lo único propio de cada especie
 * vive en `PERFIL_HUMANO` y `PERFIL_MASCOTA`, 1:1 con el paciente.
 */

/**
 * Columnas de cierre, iguales en toda tabla de datos.
 *
 * `borrado_en` es lo que hace posible que **nada se borre**: una fila con
 * fecha aquí está de baja, pero sigue ahí. Es la misma decisión que tomó el
 * Bloque D con las mascotas y C2 con un expediente ilegible.
 */
export const COLUMNAS_SINCRONIZACION = [
  'creado_en',
  'actualizado_en',
  'borrado_en',
] as const;

export interface DefinicionPestana {
  /** Nombre exacto de la pestaña. En mayúsculas, sin espacios ni tildes. */
  nombre: string;
  /** Qué guarda, en una línea. Va al `.gs` generado como comentario. */
  descripcion: string;
  /** Encabezados de la fila 1, en orden. */
  encabezados: readonly string[];
}

/** Añade las columnas de cierre a una lista de campos propios. */
const conSincronizacion = (...campos: string[]): readonly string[] => [
  ...campos,
  ...COLUMNAS_SINCRONIZACION,
];

/**
 * Columnas añadidas después de la versión 1 (E10).
 *
 * VAN SIEMPRE AL FINAL, detrás incluso de las de sincronización.
 *
 * No es estética. En una hoja ya instalada los datos ocupan las posiciones que
 * tenían el día que se escribieron: meter una columna en medio desplazaría
 * todas las de su derecha, y la fecha de nacimiento de alguien pasaría a leerse
 * como su tipo de sangre. Sin error, sin aviso y en todas las filas a la vez.
 *
 * Añadir por el final es la única operación que una hoja vieja sobrevive, y hay
 * una prueba que lo exige contra `scripts/esquema-v1.json`.
 */
const ampliado = (base: readonly string[], ...nuevas: string[]): readonly string[] => [
  ...base,
  ...nuevas,
];

export const PESTANAS: readonly DefinicionPestana[] = [
  {
    nombre: 'CONFIG',
    descripcion: 'Una sola fila: identidad de la familia y versión del esquema.',
    // Sin columnas de sincronización: no es una tabla de datos, es la portada.
    encabezados: [
      'familia_id',
      'nombre_familia',
      'email_titular',
      'creada_en',
      'version_esquema',
      'sucesor_email',
    ],
  },
  {
    nombre: 'ACCESO',
    descripcion: 'Única fuente de verdad de autorización. Se relee en cada petición.',
    encabezados: [
      'email',
      'rol',
      'pacientes_asignados',
      'paciente_propio',
      'estado',
      'token_hash',
      'token_expira',
      'invitado_por',
      'fecha_alta',
      'ultimo_acceso',
    ],
  },
  {
    nombre: 'PACIENTES',
    descripcion: 'Núcleo común de humanos y mascotas. `tipo` los distingue.',
    encabezados: ampliado(
      conSincronizacion('id', 'tipo', 'nombre', 'relacion', 'activo', 'notas'),
      'foto_url',
    ),
  },
  {
    nombre: 'PERFIL_HUMANO',
    descripcion: 'Lo propio de una persona. 1:1 con PACIENTES.',
    encabezados: ampliado(
      conSincronizacion(
        'id',
        'paciente_id',
        'documento_tipo',
        'documento_numero',
        'fecha_nacimiento',
        'sexo',
        'tipo_sangre',
        'eps',
        'alergias',
        'condiciones',
        'telefono_emergencia',
      ),
      'medicamentos_actuales',
      'medico_cabecera',
      'seguro',
      'email',
    ),
  },
  {
    nombre: 'PERFIL_MASCOTA',
    descripcion: 'Lo propio de un animal. 1:1 con PACIENTES.',
    encabezados: ampliado(
      conSincronizacion(
        'id',
        'paciente_id',
        'especie',
        'raza',
        'fecha_nacimiento',
        'sexo',
        'peso_actual_kg',
        'peso_ideal_kg',
      ),
      // v6 · el familiar a cargo. Sin él, una mascota leída de la hoja no
      // tendría ficha a la que colgar.
      'responsable_id',
    ),
  },
  {
    nombre: 'CITAS',
    descripcion: 'Citas médicas y veterinarias, con su enlace al evento de Calendar.',
    encabezados: ampliado(
      conSincronizacion(
        'id',
        'paciente_id',
        'titulo',
        'especialidad',
        'profesional',
        'institucion',
        'fecha',
        'hora',
        'estado',
        'orden_id',
        'evento_calendario_id',
        'notas',
      ),
      'documentos_ids',
      'completada_en',
      'politica_recordatorio',
      'responsable_email',
    ),
  },
  {
    nombre: 'VACUNAS',
    descripcion: 'Dosis aplicadas, de persona o de animal. El estado NO se guarda: se calcula.',
    encabezados: conSincronizacion(
      'id',
      'paciente_id',
      'vacuna',
      'dosis_numero',
      'fecha',
      'proxima_dosis',
      'institucion',
      'laboratorio',
      'lote',
      'profesional',
      'notas',
    ),
  },
  {
    nombre: 'EXAMENES',
    descripcion: 'Exámenes clínicos solicitados o realizados.',
    encabezados: ampliado(
      conSincronizacion(
        'id',
        'paciente_id',
        'nombre',
        'tipo',
        'fecha',
        'institucion',
        'estado',
        'orden_id',
        'notas',
      ),
      'solicitado_por',
      'solicitada_en',
      'documentos_ids',
    ),
  },
  {
    nombre: 'EXAMENES_RESULTADOS',
    descripcion: 'Valores de un examen. `verificado_por` es obligatorio antes de leerlos como dato.',
    encabezados: ampliado(
      conSincronizacion(
        'id',
        'examen_id',
        'parametro',
        'valor',
        'unidad',
        'rango_referencia',
        'fuera_de_rango',
        'confianza_extraccion',
        'verificado_por',
      ),
      // v4 · La unica pestana de datos que colgaba de otra fila y no de un
      // paciente. Sin esta columna no se podia escribir —el router deniega
      // toda mutacion que no diga sobre quien actua, tambien al titular— ni
      // leer, porque `consultar` filtra justamente por aqui.
      'paciente_id',
    ),
  },
  {
    nombre: 'DOCUMENTOS',
    descripcion: 'Referencias a archivos en Drive. Nunca el archivo, siempre su identificador.',
    encabezados: ampliado(
      conSincronizacion(
        'id',
        'paciente_id',
        'titulo',
        'tipo',
        'archivo_drive_id',
        'mime',
        'fecha',
        'origen',
        'entidad_relacionada',
        'notas',
      ),
      'tamano_bytes',
      'archivo_drive_url',
      'categoria_clinica',
    ),
  },
  {
    nombre: 'MEDICAMENTOS',
    descripcion: 'Pautas de medicación. Las tomas concretas viven en DOSIS.',
    encabezados: ampliado(
      conSincronizacion(
        'id',
        'paciente_id',
        'nombre',
        'dosis_valor',
        'dosis_unidad',
        'frecuencia_tipo',
        'frecuencia_valor',
        'momentos',
        'fecha_inicio',
        'fecha_fin',
        'estado',
        'prescrito_por',
        'notas',
      ),
      'cantidad',
      'cantidad_unidad',
      'duracion_dias',
      'indicaciones',
      'documento_id',
      'evento_calendario_id',
    ),
  },
  {
    nombre: 'DOSIS',
    descripcion: 'Una fila por toma programada. El identificador es determinista.',
    encabezados: ampliado(
      conSincronizacion(
        'id',
        'medicamento_id',
        'paciente_id',
        'programada_en',
        'estado',
        'tomada_en',
        'notas',
      ),
      'evento_calendario_id',
    ),
  },
  {
    nombre: 'CONTROLES',
    descripcion: 'Controles de salud periódicos, con su cadencia en meses.',
    encabezados: ampliado(
      conSincronizacion(
        'id',
        'paciente_id',
        'tipo',
        'fecha_programada',
        'fecha_realizada',
        'estado',
        'periodicidad_meses',
        'notas',
      ),
      'proxima_fecha',
      'profesional',
      'responsable_email',
    ),
  },
  {
    nombre: 'PESOS',
    descripcion: 'Serie de pesajes. Hoy solo de mascotas (D2), pero la tabla no lo impone.',
    encabezados: conSincronizacion('id', 'paciente_id', 'fecha', 'peso_kg', 'nota'),
  },
  {
    nombre: 'ORDENES',
    descripcion: 'Órdenes médicas y su máquina de estados de autorización.',
    encabezados: ampliado(
      conSincronizacion(
        'id',
        'paciente_id',
        'titulo',
        'tipo',
        'profesional',
        'especialidad',
        'emitida_en',
        'vence_en',
        'requiere_autorizacion',
        'estado',
        'resuelta_en',
        'motivo',
        'notas',
      ),
      'descripcion',
      'autorizacion_numero',
      'autorizacion_fecha',
      'autorizacion_vence_en',
      'eps_o_proveedor',
      'ips_o_clinica',
      'documento_id',
      'cita_relacionada_id',
      'autorizacion_estado',
    ),
  },
  {
    nombre: 'RECORDATORIOS',
    descripcion: 'Lo que la agenda tiene que recordar. Un solo catálogo de estados.',
    encabezados: ampliado(
      conSincronizacion(
        'id',
        'paciente_id',
        'tipo',
        'titulo',
        'fecha',
        'hora',
        'estado',
        'prioridad',
        'entidad_relacionada',
      ),
      'descripcion',
    ),
  },
  {
    // Bloque J · v5. No es SEGUIMIENTOS: aquella habla de los envíos que
    // genera una orden —orden_id, plantilla, destinatario—; esta, de las
    // tareas que alguien apunta para no olvidar algo.
    nombre: 'TAREAS',
    descripcion: 'Tareas de seguimiento de un paciente: qué hay que hacer y para cuándo.',
    encabezados: conSincronizacion(
      'id',
      'paciente_id',
      'titulo',
      'descripcion',
      'fecha_limite',
      'estado',
      'prioridad',
    ),
  },
  {
    nombre: 'SEGUIMIENTOS',
    descripcion: 'Tareas programadas que consume un solo disparador diario, no uno por orden.',
    encabezados: conSincronizacion(
      'id',
      'orden_id',
      'paciente_id',
      'fecha_programada',
      'plantilla',
      'destinatario',
      'estado',
      'enviado_en',
      'respuesta_detectada_en',
    ),
  },
  {
    nombre: 'HISTORIAL',
    descripcion: 'Qué le pasó a un paciente. Distinto de AUDITORIA, que registra quién hizo qué.',
    encabezados: ampliado(
      conSincronizacion(
        'id',
        'paciente_id',
        'tipo_evento',
        'titulo',
        'descripcion',
        'fecha_evento',
        'entidad_relacionada',
      ),
      // v6 · quién atendió. Lo pide el historial veterinario (D4).
      'profesional',
    ),
  },
  {
    nombre: 'DOMINIOS_AUTORIZADOS',
    descripcion: 'Remitentes de confianza para la automatización de correo. Por familia.',
    encabezados: conSincronizacion('id', 'dominio', 'etiqueta', 'activo'),
  },
  {
    nombre: 'CATALOGO_VACUNAS',
    descripcion: 'Catálogo de referencia por especie. Se siembra en la instalación (E2).',
    encabezados: [
      'id',
      'especie',
      'vacuna',
      'edad_minima_meses',
      'refuerzo_meses',
      'obligatoria',
      'notas',
    ],
  },
  {
    nombre: 'AUDITORIA',
    descripcion: 'Quién hizo qué, cuándo y con qué resultado. Solo se añade; no se edita.',
    encabezados: [
      'id',
      'momento',
      'email',
      'accion',
      'entidad',
      'entidad_id',
      'resultado',
      'detalle',
    ],
  },
];

/** Los nombres, en el mismo orden en que se crean las pestañas. */
export const NOMBRES_PESTANAS: readonly string[] = PESTANAS.map((p) => p.nombre);

/** Versión del esquema. Cambiarla obliga a una migración en `instalar()`. */
export const VERSION_ESQUEMA = 7;

export function pestanaPorNombre(nombre: string): DefinicionPestana | null {
  return PESTANAS.find((p) => p.nombre === nombre) ?? null;
}
