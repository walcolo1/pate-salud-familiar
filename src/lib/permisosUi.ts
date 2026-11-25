/**
 * Mapeo de `miAcceso` → capacidades reales de la interfaz (Fase 4)
 * ════════════════════════════════════════════════════════════════════════════
 *
 * Reemplaza el `'FAMILY_ADMIN'` fijo por el rol y alcance reales devueltos por
 * `leerExpediente` (`TITULAR`, `CUIDADOR`, `MIEMBRO`, `LECTOR`), además de
 * centralizar:
 *   · Cruce normalizado de correos (`normalizarEmail`, regla de puntos y `+` de Gmail).
 *   · Mensajes de compartición por WhatsApp / compartir nativo sin ningún dato clínico (cero PHI).
 *   · Descripción legible del alcance multi-paciente (personas y mascotas).
 */

import { normalizarEmail } from './autenticacion';
import { sanitizarNombreFamiliaCorreo } from './invitaciones';
import type { MiAccesoExpediente } from './router';
import type { FamilyInvitation, FamilyRole } from './tiposAcceso';

export type RolExpediente = 'TITULAR' | 'CUIDADOR' | 'MIEMBRO' | 'LECTOR';

export interface CapacidadesUi {
  rolReal: RolExpediente;
  etiquetaRol: string;
  esSoloLectura: boolean;
  /** Solo el `TITULAR` administra accesos, invitaciones y hoja familiar. */
  puedeAdministrarAccesos: boolean;
  /** `TITULAR`, `CUIDADOR` y `MIEMBRO` pueden crear/editar registros clínicos dentro de su alcance; `LECTOR` nunca. */
  puedeCrearOEditarRegistros: boolean;
  /** Alias semántico de `puedeCrearOEditarRegistros` para vistas clínicas de detalle. */
  puedeEscribirClinico: boolean;
  /** Solo el `TITULAR` da de alta, inactiva o elimina fichas de integrantes. */
  puedeGestionarMiembros: boolean;
  alcanceTotal: boolean;
  pacientesPermitidos: string[];
  pacientePropio: string | null;
  /** Compatibilidad con componentes que leen `currentUserRole`. */
  rolLegadoUi: 'FAMILY_ADMIN' | 'MEMBER_SELF' | 'VIEWER';
}

export const ETIQUETA_ROL_EXPEDIENTE: Record<RolExpediente, string> = {
  TITULAR: 'Titular',
  CUIDADOR: 'Cuidador',
  MIEMBRO: 'Miembro',
  LECTOR: 'Solo lectura',
};

export const ETIQUETA_ROL_CONTRATO: Record<FamilyRole, string> = {
  OWNER: 'Titular',
  CAREGIVER: 'Cuidador',
  MEMBER: 'Miembro',
  VIEWER: 'Solo lectura',
};

export function rolLegadoDesdeReal(rol: RolExpediente): 'FAMILY_ADMIN' | 'MEMBER_SELF' | 'VIEWER' {
  if (rol === 'TITULAR' || rol === 'CUIDADOR') return 'FAMILY_ADMIN';
  if (rol === 'MIEMBRO') return 'MEMBER_SELF';
  return 'VIEWER';
}

function rolRealDesdeSimulado(
  simulatedRole: 'FAMILY_ADMIN' | 'MEMBER_SELF' | 'VIEWER' | null | undefined,
): RolExpediente {
  if (simulatedRole === 'VIEWER') return 'LECTOR';
  if (simulatedRole === 'MEMBER_SELF') return 'MIEMBRO';
  return 'TITULAR';
}

export interface EntradaCapacidadesUi {
  origenDatos: 'REAL' | 'DEMO';
  miAcceso: MiAccesoExpediente | null;
  rolUltimoGrupo?: RolExpediente | null;
  simulatedRole?: 'FAMILY_ADMIN' | 'MEMBER_SELF' | 'VIEWER' | null;
  pacientePropioDemo?: string | null;
}

/**
 * Resuelve las capacidades reales de la UI.
 * En modo `REAL` manda siempre `miAcceso` (devuelto por `leerExpediente`), con
 * respaldo conservador en `rolUltimoGrupo` mientras termina la carga inicial.
 */
export function resolverCapacidadesUi(entrada: EntradaCapacidadesUi): CapacidadesUi {
  if (entrada.origenDatos === 'DEMO') {
    const rolReal = rolRealDesdeSimulado(entrada.simulatedRole);
    return {
      rolReal,
      etiquetaRol: ETIQUETA_ROL_EXPEDIENTE[rolReal],
      esSoloLectura: rolReal === 'LECTOR',
      puedeAdministrarAccesos: rolReal === 'TITULAR',
      puedeCrearOEditarRegistros: rolReal !== 'LECTOR',
      puedeEscribirClinico: rolReal !== 'LECTOR',
      puedeGestionarMiembros: rolReal === 'TITULAR',
      alcanceTotal: rolReal !== 'MIEMBRO',
      pacientesPermitidos: [],
      pacientePropio: rolReal === 'MIEMBRO' ? (entrada.pacientePropioDemo ?? null) : null,
      rolLegadoUi: rolLegadoDesdeReal(rolReal),
    };
  }

  if (entrada.miAcceso) {
    const rolReal = entrada.miAcceso.rol;
    return {
      rolReal,
      etiquetaRol: ETIQUETA_ROL_EXPEDIENTE[rolReal],
      esSoloLectura: rolReal === 'LECTOR',
      puedeAdministrarAccesos: rolReal === 'TITULAR',
      puedeCrearOEditarRegistros: rolReal !== 'LECTOR',
      puedeEscribirClinico: rolReal !== 'LECTOR',
      puedeGestionarMiembros: rolReal === 'TITULAR',
      alcanceTotal: entrada.miAcceso.alcanceTotal,
      pacientesPermitidos: entrada.miAcceso.pacientesPermitidos,
      pacientePropio: entrada.miAcceso.pacientePropio,
      rolLegadoUi: rolLegadoDesdeReal(rolReal),
    };
  }

  // Mientras llega la primera respuesta de `leerExpediente`, si el grupo
  // recuerda el último rol conocido lo respeta; de lo contrario adopta postura
  // conservadora (`LECTOR`) para no mostrar botones administrativos antes de tiempo.
  const rolRespaldo: RolExpediente = entrada.rolUltimoGrupo ?? 'LECTOR';
  return {
    rolReal: rolRespaldo,
    etiquetaRol: ETIQUETA_ROL_EXPEDIENTE[rolRespaldo],
    esSoloLectura: rolRespaldo === 'LECTOR',
    puedeAdministrarAccesos: rolRespaldo === 'TITULAR',
    puedeCrearOEditarRegistros: rolRespaldo !== 'LECTOR',
    puedeEscribirClinico: rolRespaldo !== 'LECTOR',
    puedeGestionarMiembros: rolRespaldo === 'TITULAR',
    alcanceTotal: rolRespaldo === 'TITULAR',
    pacientesPermitidos: [],
    pacientePropio: null,
    rolLegadoUi: rolLegadoDesdeReal(rolRespaldo),
  };
}

/**
 * Cruza un correo de miembro contra la lista de accesos usando `normalizarEmail`
 * (puntos y alias `+` en Gmail), nunca `.trim().toLowerCase()`.
 */
export function buscarAccesoPorCorreo(
  invitaciones: readonly FamilyInvitation[],
  correo: string | null | undefined,
): FamilyInvitation | undefined {
  const objetivo = normalizarEmail(correo);
  if (!objetivo) return undefined;
  return invitaciones.find((inv) => normalizarEmail(inv.invitedEmail) === objetivo);
}

/**
 * Mensaje humano pre-redactado para compartir el enlace único por WhatsApp o
 * compartir nativo. Garantiza CERO datos clínicos (cero PHI, cero correos y
 * cero nombres de pacientes).
 */
export function construirMensajeInvitacionSinPhi(
  enlaceInvitacion: string,
  nombreFamilia?: string | null,
): string {
  const limpio = enlaceInvitacion.trim();
  const fam = sanitizarNombreFamiliaCorreo(nombreFamilia);
  const apertura = fam
    ? `Hola, te compartí acceso al expediente familiar «${fam}» en Paté · Salud Familiar.`
    : 'Hola, te compartí acceso a nuestro expediente familiar en Paté · Salud Familiar.';
  return [
    apertura,
    'Abre este enlace e inicia sesión con tu cuenta de Google (Gmail) invitada (caduca en 7 días y sirve una sola vez):',
    limpio,
  ].join('\n\n');
}

export function construirEnlaceWhatsAppInvitacion(
  enlaceInvitacion: string,
  nombreFamilia?: string | null,
): string {
  const mensaje = construirMensajeInvitacionSinPhi(enlaceInvitacion, nombreFamilia);
  return `https://wa.me/?text=${encodeURIComponent(mensaje)}`;
}

/**
 * Describe el alcance completo de una fila de `ACCESO` en español cotidiano,
 * mostrando todas las personas y mascotas asignadas sin truncar.
 */
export function describirAlcanceAcceso(
  inv: Pick<
    FamilyInvitation,
    'alcanceTotal' | 'assignedPatientIds' | 'pacientePropio' | 'invitedMemberId' | 'role'
  >,
  nombresPorId: ReadonlyMap<string, string>,
): string {
  if (inv.alcanceTotal || inv.invitedMemberId === '*') {
    return 'Toda la familia (personas y mascotas)';
  }

  const ids = new Set<string>();
  for (const id of inv.assignedPatientIds ?? []) {
    if (id.trim()) ids.add(id.trim());
  }
  if (inv.pacientePropio && inv.pacientePropio.trim()) {
    ids.add(inv.pacientePropio.trim());
  }
  if (ids.size === 0 && inv.invitedMemberId && inv.invitedMemberId.trim()) {
    ids.add(inv.invitedMemberId.trim());
  }
  if (ids.size === 0) return 'Sin alcance definido';

  const etiquetas = Array.from(ids).map((id) => {
    const nombre = nombresPorId.get(id) ?? id;
    return inv.pacientePropio === id && inv.role === 'MEMBER'
      ? `${nombre} (su propia ficha)`
      : nombre;
  });
  return etiquetas.join(', ');
}
