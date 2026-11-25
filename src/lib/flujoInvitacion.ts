/**
 * Flujo unificado de `/invitacion` (Fase 4)
 * ════════════════════════════════════════════════════════════════════════════
 *
 * Centraliza la lógica pura y comprobable de entrada por enlace compartido:
 *   1. Invitación nueva (`/invitacion?t=…&backend=…`): canjea el token con
 *      traza de consentimiento Ley 1581, registra el grupo en `pate:grupos:v2`,
 *      obtiene y persiste el ticket de 30 días en `pate:sesion:v2` bajo
 *      `(huellaCuenta, huellaBackend)` y devuelve los metadatos para entrar
 *      directo al `/dashboard` en un solo clic sin doble login.
 *   2. Recuperación multidispositivo automática: si el enlace de invitación ya
 *      fue consumido (`INVITACION_YA_USADA` o `INVITACION_DESCONOCIDA`) o si se
 *      abre el enlace permanente `?hoja=…`, verifica contra ese backend mediante
 *      `abrirSesion` (con respaldo `leerExpediente` en hojas sin tickets) si la
 *      cuenta ya figura como `ACTIVO` en `ACCESO`. Si es así, vincula el grupo,
 *      guarda el ticket y entra directo al expediente.
 *   3. Cuenta equivocada (`INVITACION_DESTINATARIO_INVALIDO` o `ACCESO_DENEGADO`):
 *      informa claramente con qué correo intentó entrar (sin filtrar jamás a
 *      quién iba dirigida la invitación) para ofrecer el botón «Cambiar de
 *      cuenta de Google».
 */

import { cargaDeTicket, esTicketSesion } from './autenticacion';
import {
  cuerpoAceptacion,
  esUrlBackendValida,
  leerParametros,
  mensajeDe,
  type AlmacenSimple,
  type FuenteParametros,
  type Mensaje,
  type MotivoParametro,
} from './invitacionEntrante';
import { agregarOActivarGrupo, type RolGrupoRegistrado } from './registroGrupos';
import { VERSION_AVISO_DATOS } from './router';
import { puertoTicket, type AlmacenTicketLike } from './ticketSesion';

export type EntradaInvitacion =
  | { ok: true; modo: 'INVITACION'; token: string; backend: string }
  | { ok: true; modo: 'RECONEXION'; backend: string }
  | { ok: false; motivo: MotivoParametro };

/**
 * Interpreta los parámetros de `/invitacion`:
 *   · `?t=<token>&backend=<url /exec>` → alta de invitación (con recuperación si ya se usó)
 *   · `?hoja=<url /exec>` (o `?backend=<url /exec>` sin `t`) → reconexión multidispositivo
 */
export function leerEntradaInvitacion(
  fuente: FuenteParametros | null | undefined,
): EntradaInvitacion {
  const hoja = fuente?.get('hoja')?.trim() ?? '';
  if (hoja.length > 0) {
    if (!esUrlBackendValida(hoja)) return { ok: false, motivo: 'BACKEND_NO_PERMITIDO' };
    return { ok: true, modo: 'RECONEXION', backend: hoja };
  }

  const token = fuente?.get('t')?.trim() ?? '';
  const backend = fuente?.get('backend')?.trim() ?? '';
  if (token.length === 0 && backend.length > 0) {
    if (!esUrlBackendValida(backend)) return { ok: false, motivo: 'BACKEND_NO_PERMITIDO' };
    return { ok: true, modo: 'RECONEXION', backend };
  }

  const lectura = leerParametros(fuente);
  if (!lectura.ok) return lectura;
  return { ok: true, modo: 'INVITACION', token: lectura.token, backend: lectura.backend };
}

export interface PerfilOidcMinimo {
  sub: string;
  email: string;
  name: string;
  picture?: string | null;
}

export interface DependenciasFlujoInvitacion {
  almacen: (AlmacenSimple & AlmacenTicketLike) | null;
  fetch?: typeof globalThis.fetch;
  onTicketPersistido?: (ticket: string | null) => void;
}

export type ResultadoFlujoInvitacion =
  | {
      estado: 'CONECTADO';
      recuperado: boolean;
      backend: string;
      ticket: string | null;
      aliasFamilia?: string;
      rol?: RolGrupoRegistrado | null;
    }
  | {
      estado: 'RECHAZADA';
      codigo: string;
      mensaje: Mensaje;
      emailIntentado: string;
      requiereCambiarCuenta: boolean;
    };

type RespuestaJson = {
  ok?: unknown;
  error?: unknown;
  data?: Record<string, unknown>;
} | null;

async function postBackend(
  backend: string,
  cuerpo: string,
  fetchFn: typeof globalThis.fetch,
): Promise<RespuestaJson> {
  const res = await fetchFn(backend, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: cuerpo,
  });
  return (await res.json().catch(() => null)) as RespuestaJson;
}

function ticketSiEsValido(candidato: unknown): string | null {
  if (typeof candidato !== 'string' || !esTicketSesion(candidato)) return null;
  return cargaDeTicket(candidato) ? candidato : null;
}

const ROLES_VALIDOS: readonly RolGrupoRegistrado[] = ['TITULAR', 'CUIDADOR', 'MIEMBRO', 'LECTOR'];

function rolValido(v: unknown): RolGrupoRegistrado | null {
  const s = String(v ?? '').trim().toUpperCase();
  return (ROLES_VALIDOS as readonly string[]).includes(s) ? (s as RolGrupoRegistrado) : null;
}

/**
 * Comprueba contra `backend` si la cuenta del `idToken` ya figura como `ACTIVO`
 * en `ACCESO`, solicitando de una vez el ticket de 30 días (`abrirSesion`).
 * Si el despliegue fuera anterior a los tickets (`ACCION_DESCONOCIDA`),
 * comprueba mediante `leerExpediente` o `listarPacientes`.
 */
async function verificarAccesoYCanjearTicket(
  backend: string,
  idToken: string,
  fetchFn: typeof globalThis.fetch,
): Promise<
  | { activo: true; ticket: string | null; aliasFamilia?: string; rol?: RolGrupoRegistrado | null }
  | { activo: false; codigo: string }
> {
  const resSesion = await postBackend(
    backend,
    JSON.stringify({ idToken, accion: 'abrirSesion' }),
    fetchFn,
  );

  if (resSesion && resSesion.ok === true) {
    const ticket = ticketSiEsValido(resSesion.data?.ticket);
    return { activo: true, ticket };
  }

  const errorSesion = typeof resSesion?.error === 'string' ? resSesion.error : 'ERROR_DESCONOCIDO';
  if (errorSesion !== 'ACCION_DESCONOCIDA') {
    return { activo: false, codigo: errorSesion };
  }

  // Compatibilidad con hojas previas a `abrirSesion`: probar `leerExpediente` y luego `listarPacientes`.
  const resExp = await postBackend(
    backend,
    JSON.stringify({ idToken, accion: 'leerExpediente' }),
    fetchFn,
  );
  if (resExp && resExp.ok === true) {
    const familia = (resExp.data?.familia ?? null) as { nombre?: unknown } | null;
    const miAcceso = (resExp.data?.miAcceso ?? null) as { rol?: unknown } | null;
    return {
      activo: true,
      ticket: null,
      aliasFamilia: typeof familia?.nombre === 'string' ? familia.nombre : undefined,
      rol: rolValido(miAcceso?.rol),
    };
  }

  const errorExp = typeof resExp?.error === 'string' ? resExp.error : 'ERROR_DESCONOCIDO';
  if (errorExp === 'ACCION_DESCONOCIDA') {
    const resLista = await postBackend(
      backend,
      JSON.stringify({ idToken, accion: 'listarPacientes' }),
      fetchFn,
    );
    if (resLista && resLista.ok === true) return { activo: true, ticket: null };
    return {
      activo: false,
      codigo: typeof resLista?.error === 'string' ? resLista.error : 'ACCESO_DENEGADO',
    };
  }

  return { activo: false, codigo: errorExp };
}

/**
 * Ejecuta el flujo completo de entrada en `/invitacion` (aceptación o
 * reconexión multidispositivo) sin envenenar el estado de tickets.
 */
export async function ejecutarEntradaInvitacion(
  entrada: Extract<EntradaInvitacion, { ok: true }>,
  idToken: string,
  perfil: PerfilOidcMinimo,
  deps: DependenciasFlujoInvitacion,
): Promise<ResultadoFlujoInvitacion> {
  const fetchFn = deps.fetch ?? globalThis.fetch;

  const finalizarConexion = (
    recuperado: boolean,
    ticket: string | null,
    aliasFamilia?: string,
    rol?: RolGrupoRegistrado | null,
  ): ResultadoFlujoInvitacion => {
    if (deps.almacen) {
      agregarOActivarGrupo(deps.almacen, perfil.sub, {
        urlBackend: entrada.backend,
        ...(aliasFamilia ? { aliasFamilia } : {}),
        ...(rol ? { rolUltimo: rol } : {}),
        estado: 'ACTIVO',
      });
      if (ticket) {
        puertoTicket({
          almacen: () => deps.almacen,
          sub: () => perfil.sub,
          url: () => entrada.backend,
        }).guardar(ticket);
      }
    }
    deps.onTicketPersistido?.(ticket);
    return {
      estado: 'CONECTADO',
      recuperado,
      backend: entrada.backend,
      ticket,
      aliasFamilia,
      rol: rol ?? null,
    };
  };

  try {
    if (entrada.modo === 'RECONEXION') {
      const check = await verificarAccesoYCanjearTicket(entrada.backend, idToken, fetchFn);
      if (check.activo) {
        return finalizarConexion(true, check.ticket, check.aliasFamilia, check.rol);
      }
      return {
        estado: 'RECHAZADA',
        codigo: check.codigo,
        mensaje: mensajeDe(check.codigo),
        emailIntentado: perfil.email,
        requiereCambiarCuenta: check.codigo === 'ACCESO_DENEGADO',
      };
    }

    // Modo INVITACION: primero se canjea el token con la versión del aviso Ley 1581.
    const resAceptar = await postBackend(
      entrada.backend,
      cuerpoAceptacion(idToken, entrada.token, VERSION_AVISO_DATOS),
      fetchFn,
    );

    if (resAceptar && resAceptar.ok === true) {
      // Ya es ACTIVO en ACCESO: ahora sí se pide el ticket de 30 días de forma limpia.
      const check = await verificarAccesoYCanjearTicket(entrada.backend, idToken, fetchFn);
      return finalizarConexion(
        false,
        check.activo ? check.ticket : null,
        check.activo ? check.aliasFamilia : undefined,
        check.activo ? check.rol : null,
      );
    }

    const codigo = typeof resAceptar?.error === 'string' ? resAceptar.error : 'ERROR_DESCONOCIDO';

    // Recuperación multidispositivo: si el enlace ya fue consumido antes por esta
    // misma cuenta, comprobar si ya figura ACTIVO en ACCESO y entrar directo.
    if (codigo === 'INVITACION_YA_USADA' || codigo === 'INVITACION_DESCONOCIDA') {
      const check = await verificarAccesoYCanjearTicket(entrada.backend, idToken, fetchFn);
      if (check.activo) {
        return finalizarConexion(true, check.ticket, check.aliasFamilia, check.rol);
      }
    }

    return {
      estado: 'RECHAZADA',
      codigo,
      mensaje: mensajeDe(codigo),
      emailIntentado: perfil.email,
      requiereCambiarCuenta: codigo === 'INVITACION_DESTINATARIO_INVALIDO',
    };
  } catch {
    return {
      estado: 'RECHAZADA',
      codigo: 'SIN_RED',
      mensaje: mensajeDe('SIN_RED'),
      emailIntentado: perfil.email,
      requiereCambiarCuenta: false,
    };
  }
}
