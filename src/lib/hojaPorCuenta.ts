/**
 * Compatibilidad y re-exportación hacia `registroGrupos.ts` (Fase 3 · `pate:grupos:v2`).
 */

export {
  CLAVE_GRUPOS_POR_CUENTA,
  CLAVE_HOJAS_POR_CUENTA,
  activarGrupoDeCuenta,
  actualizarMetadatosGrupo,
  agregarOActivarGrupo,
  claveParticionSincrona,
  esClaveParticionValida,
  esRegistroGruposSano,
  grupoActivoDeCuenta,
  guardarHojaVerificada,
  huellaDeBackendSincrona,
  huellaDeCuentaSincrona,
  leerRegistroGrupos,
  listarGruposDeCuenta,
  resolverHoja,
  retirarGrupoDeCuenta,
  salDeGrupos,
  sanitizarAliasFamilia,
  type EntradaNuevoGrupo,
  type EstadoGrupoRegistrado,
  type GrupoRegistrado,
  type HojaResuelta,
  type OrigenHoja,
  type RegistroGruposV2,
  type RolGrupoRegistrado,
} from './registroGrupos';
