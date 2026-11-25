import { describe, expect, it } from 'vitest';
import {
  buscarAccesoPorCorreo,
  construirEnlaceWhatsAppInvitacion,
  construirMensajeInvitacionSinPhi,
  describirAlcanceAcceso,
  resolverCapacidadesUi,
} from './permisosUi';
import type { FamilyInvitation } from './tiposAcceso';

describe('Fase 4 · resolverCapacidadesUi (mapeo real de TITULAR/CUIDADOR/MIEMBRO/LECTOR)', () => {
  it('mapea TITULAR con control total de accesos, miembros y registros', () => {
    const cap = resolverCapacidadesUi({
      origenDatos: 'REAL',
      miAcceso: {
        email: 'titular@example.invalid',
        rol: 'TITULAR',
        alcanceTotal: true,
        pacientesPermitidos: [],
        pacientePropio: 'p-titular',
      },
    });
    expect(cap).toMatchObject({
      rolReal: 'TITULAR',
      esSoloLectura: false,
      puedeAdministrarAccesos: true,
      puedeCrearOEditarRegistros: true,
      puedeGestionarMiembros: true,
      alcanceTotal: true,
      rolLegadoUi: 'FAMILY_ADMIN',
    });
  });

  it('mapea CUIDADOR ocultando gestión de accesos/miembros y preservando alcance parcial', () => {
    const cap = resolverCapacidadesUi({
      origenDatos: 'REAL',
      miAcceso: {
        email: 'cuidador@example.invalid',
        rol: 'CUIDADOR',
        alcanceTotal: false,
        pacientesPermitidos: ['p1', 'pet-1'],
        pacientePropio: null,
      },
    });
    expect(cap).toMatchObject({
      rolReal: 'CUIDADOR',
      esSoloLectura: false,
      puedeAdministrarAccesos: false,
      puedeCrearOEditarRegistros: true,
      puedeGestionarMiembros: false,
      alcanceTotal: false,
      pacientesPermitidos: ['p1', 'pet-1'],
      pacientePropio: null,
    });
  });

  it('mapea MIEMBRO con pacientePropio y sin acceso a administrar invitaciones', () => {
    const cap = resolverCapacidadesUi({
      origenDatos: 'REAL',
      miAcceso: {
        email: 'miembro@example.invalid',
        rol: 'MIEMBRO',
        alcanceTotal: false,
        pacientesPermitidos: ['p2', 'pet-propia'],
        pacientePropio: 'p2',
      },
    });
    expect(cap).toMatchObject({
      rolReal: 'MIEMBRO',
      esSoloLectura: false,
      puedeAdministrarAccesos: false,
      puedeCrearOEditarRegistros: true,
      puedeGestionarMiembros: false,
      pacientePropio: 'p2',
      rolLegadoUi: 'MEMBER_SELF',
    });
  });

  it('mapea LECTOR en modo consulta (solo lectura) bloqueando toda escritura y gestión', () => {
    const cap = resolverCapacidadesUi({
      origenDatos: 'REAL',
      miAcceso: {
        email: 'lector@example.invalid',
        rol: 'LECTOR',
        alcanceTotal: true,
        pacientesPermitidos: [],
        pacientePropio: null,
      },
    });
    expect(cap).toMatchObject({
      rolReal: 'LECTOR',
      etiquetaRol: 'Solo lectura',
      esSoloLectura: true,
      puedeAdministrarAccesos: false,
      puedeCrearOEditarRegistros: false,
      puedeGestionarMiembros: false,
      rolLegadoUi: 'VIEWER',
    });
  });

  it('antes de recibir leerExpediente usa postura conservadora (rolUltimoGrupo o LECTOR)', () => {
    const sinDato = resolverCapacidadesUi({ origenDatos: 'REAL', miAcceso: null });
    expect(sinDato.rolReal).toBe('LECTOR');
    expect(sinDato.puedeAdministrarAccesos).toBe(false);

    const recordado = resolverCapacidadesUi({
      origenDatos: 'REAL',
      miAcceso: null,
      rolUltimoGrupo: 'TITULAR',
    });
    expect(recordado.rolReal).toBe('TITULAR');
    expect(recordado.puedeAdministrarAccesos).toBe(true);
  });
});

describe('Fase 4 · cruce con normalizarEmail(), mensaje WhatsApp sin PHI y alcance múltiple', () => {
  const invitaciones: FamilyInvitation[] = [
    {
      id: 'anagomez@gmail.com',
      familyId: '',
      invitedEmail: 'anagomez@gmail.com',
      invitedMemberId: 'p1',
      pacientesAsignados: 'p1,p2,pet-1',
      assignedPatientIds: ['p1', 'p2', 'pet-1'],
      alcanceTotal: false,
      pacientePropio: null,
      role: 'CAREGIVER',
      status: 'ACCEPTED',
      token: '',
      createdAt: '',
      expiresAt: '',
      acceptedAt: null,
      acceptedByUid: null,
      createdBy: '',
    },
  ];

  it('buscarAccesoPorCorreo aplica la regla de puntos y + de Gmail', () => {
    expect(buscarAccesoPorCorreo(invitaciones, 'Ana.Gomez+salud@gmail.com')?.id).toBe(
      'anagomez@gmail.com',
    );
    expect(buscarAccesoPorCorreo(invitaciones, 'otro@gmail.com')).toBeUndefined();
  });

  it('construirMensajeInvitacionSinPhi y WhatsApp incluyen el enlace sin datos clínicos ni correos', () => {
    const enlace = 'https://pate.example/invitacion?t=abc&backend=https%3A%2F%2Fscript.google.com%2Fmacros%2Fs%2F12345678901234567890%2Fexec';
    const msg = construirMensajeInvitacionSinPhi(enlace, 'Familia Norte');
    expect(msg).toContain('Familia Norte');
    expect(msg).toContain(enlace);
    expect(msg).not.toMatch(/@|diagnóstico|medicamento/i);
    // Si alguien intenta meter un correo como nombre de familia, se descarta
    expect(construirMensajeInvitacionSinPhi(enlace, 'persona@example.invalid')).not.toContain(
      'persona@example.invalid',
    );
    expect(construirEnlaceWhatsAppInvitacion(enlace, 'Familia Norte')).toMatch(/^https:\/\/wa\.me\/\?text=/);
  });

  it('describirAlcanceAcceso muestra todos los pacientes y mascotas sin truncar', () => {
    const nombres = new Map<string, string>([
      ['p1', 'Ana'],
      ['p2', 'Luis'],
      ['pet-1', 'Luna (mascota)'],
    ]);
    expect(describirAlcanceAcceso(invitaciones[0], nombres)).toBe('Ana, Luis, Luna (mascota)');
    expect(
      describirAlcanceAcceso(
        { alcanceTotal: true, assignedPatientIds: [], pacientePropio: null, invitedMemberId: '*', role: 'VIEWER' },
        nombres,
      ),
    ).toBe('Toda la familia (personas y mascotas)');
  });
});
