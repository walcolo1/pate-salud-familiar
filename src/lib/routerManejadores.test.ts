import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ACCIONES } from './router';
import { MATRIZ_PERMISOS, puede } from './permisos';
import type { Acceso } from './acceso';

/**
 * El catálogo de acciones y sus manejadores viven en dos ficheros.
 *
 * `ACCIONES` sale de `router.ts` y se genera; `MANEJADORES` está escrito a mano
 * en `Router.gs`. Nada comprobaba que dijeran lo mismo: una acción declarada
 * sin manejador contesta ACCION_DESCONOCIDA en producción y en ninguna prueba.
 */

const ROUTER_GS = readFileSync(join(process.cwd(), 'apps-script', 'plantilla', 'Router.gs'), 'utf8');

function manejadoresDeRouterGs(): string[] {
  const inicio = ROUTER_GS.indexOf('var MANEJADORES = {');
  expect(inicio, 'Router.gs ya no declara MANEJADORES').toBeGreaterThan(-1);
  const cuerpo = ROUTER_GS.slice(inicio, ROUTER_GS.indexOf('\n};', inicio));
  return [...cuerpo.matchAll(/^ {2}(\w+): function/gm)].map((m) => m[1]).sort();
}

describe('Router.gs tiene un manejador por acción, ni uno más', () => {
  it('los dos catálogos coinciden', () => {
    expect(manejadoresDeRouterGs()).toEqual(Object.keys(ACCIONES).sort());
  });
});

describe('verHoja · la dirección de la hoja, solo para el titular', () => {
  it('existe y exige identidad y acceso', () => {
    const d = ACCIONES.verHoja;
    expect(d, 'falta verHoja en ACCIONES').toBeDefined();
    expect(d.exigeToken).not.toBe(false);
    expect(d.exigeAcceso).not.toBe(false);
    expect(d.muta).toBeFalsy();
  });

  it('su verbo lo tiene el titular y nadie más', () => {
    // No es un secreto que abra nada —Drive sigue exigiendo que la hoja esté
    // compartida con quien la abre—, pero ningún otro rol la necesita: los
    // familiares ven el expediente por la aplicación, no por la hoja.
    const verbo = ACCIONES.verHoja.verbo!;
    const titular = { email: 't@ejemplo.test', rol: 'TITULAR', estado: 'ACTIVO', alcanceTotal: true, pacientesPermitidos: [], pacientePropio: null, version: 1 } as Acceso;
    expect(puede(titular, verbo)).toBe(true);
    for (const rol of ['CUIDADOR', 'MIEMBRO', 'LECTOR'] as const) {
      expect(MATRIZ_PERMISOS[rol], rol).not.toContain(verbo);
    }
  });

  it('el manejador no abre la hoja: arma la dirección con el ID de las propiedades', () => {
    // `openById` cuesta una apertura de la hoja entera para devolver una
    // cadena que ya se tiene. Y lo que devuelve nunca es otra cosa que una
    // dirección de docs.google.com.
    const inicio = ROUTER_GS.indexOf('  verHoja: function');
    const cuerpo = ROUTER_GS.slice(inicio, ROUTER_GS.indexOf('\n  },', inicio));
    expect(cuerpo).toContain('CLAVE_ID_HOJA');
    expect(cuerpo).toContain("'https://docs.google.com/spreadsheets/d/'");
    expect(cuerpo).not.toContain('openById');
  });
});

describe('Fase 1 · cableado real en ficheros .gs escritos a mano', () => {
  const ACCESO_GS = readFileSync(join(process.cwd(), 'apps-script', 'plantilla', 'Acceso.gs'), 'utf8');
  const INVITACIONES_GS = readFileSync(
    join(process.cwd(), 'apps-script', 'plantilla', 'Invitaciones.gs'),
    'utf8',
  );
  const INSTALADOR_GS = readFileSync(
    join(process.cwd(), 'apps-script', 'plantilla', 'Instalador.gs'),
    'utf8',
  );

  it('Router.gs conecta `leerExpediente`, `registrarConsentimiento`, `sanitizarFilaHoja` y `registrarAcceso`', () => {
    expect(ROUTER_GS).toContain('armarExpedienteLeido(acceso, revisionActual_(), leerPestana_)');
    expect(ROUTER_GS).toContain("auditar_('CONSENTIMIENTO_LEY_1581'");
    expect(ROUTER_GS).toContain('sanitizarFilaHoja(fila, tabla, encabezados)');
    expect(ROUTER_GS).toContain('registrarAcceso(acceso.email)');
    expect(ROUTER_GS).toContain("auditar_('APLICAR', 'OK', trazaDeLote(mutaciones), acceso.email");
  });

  it('Acceso.gs reutiliza hoja abierta por petición, valida alcance y audita el actor real', () => {
    expect(ACCESO_GS).toContain('HOJA_ABIERTA_EN_CURSO_');
    expect(ACCESO_GS).toContain('validarAlcance(');
    expect(ACCESO_GS).toContain('accesoSolicitante.email');
    expect(ACCESO_GS).toContain('claveUltimoAcceso(');
  });

  it('Invitaciones.gs e Instalador.gs registran actor real y consentimiento Ley 1581', () => {
    expect(INVITACIONES_GS).toContain(
      "auditar_('ACCESO_ACEPTAR', 'OK', veredicto.email, veredicto.email",
    );
    expect(INVITACIONES_GS).toContain("'CONSENTIMIENTO_LEY_1581'");
    expect(INSTALADOR_GS).toContain('construirFilaAuditoria(');
    expect(INSTALADOR_GS).toContain("'CONSENTIMIENTO_LEY_1581'");
  });

  it('Fase 4 · Invitaciones.gs devuelve enlace único al titular, retira noReply: true e incluye nombre de familia', () => {
    const ejecutable = INVITACIONES_GS.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(
      /(^|[^:])\/\/[^\n]*/g,
      '$1 ',
    );
    expect(ejecutable).not.toContain('noReply: true');
    expect(ejecutable).toContain("extraerResumenFamilia(leerPestana_('CONFIG')).nombre");
    expect(ejecutable).toContain('cuerpoInvitacion(enlace, nombreFamilia)');
    expect(ejecutable).toContain('enlace: enlace');
    expect(ejecutable).toContain('correoEnviado: correoEnviado');
  });
});

describe('Fase 2 · proxy soberano de documentos y calendario en Router.gs', () => {
  it('valida base64 antes de decodificar, verifica magic bytes, impide IDOR y audita el actor real', () => {
    const posLimpiar = ROUTER_GS.indexOf('limpiarBase64Documento(datos.contenidoBase64)');
    const posDecodificar = ROUTER_GS.indexOf('Utilities.base64Decode(pre.base64)');
    expect(posLimpiar).toBeGreaterThan(-1);
    expect(posDecodificar).toBeGreaterThan(posLimpiar);

    expect(ROUTER_GS).toContain('validarBinarioDocumento(bytes, datos.mime)');
    expect(ROUTER_GS).toContain('resolverDocumentoAutorizado(');
    expect(ROUTER_GS).toContain("auditar_(\n      'SUBIR_DOCUMENTO'");
    expect(ROUTER_GS).toContain("auditar_(\n    'LEER_DOCUMENTO'");
    expect(ROUTER_GS).toContain('ejecutarSincronizacionCalendario_');
  });

  it('mantiene los archivos privados en Drive y usa solo los servicios avanzados de mínimo privilegio', () => {
    // Se inspecciona el código ejecutable sin comentarios: jamás se crean
    // permisos públicos ni compartidos por archivo en Drive.
    const codigoEjecutable = ROUTER_GS.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(
      /(^|[^:])\/\/[^\n]*/g,
      '$1 ',
    );
    expect(codigoEjecutable).not.toContain('Permissions.create');
    expect(codigoEjecutable).not.toContain('Permissions.insert');
    expect(codigoEjecutable).not.toContain('setSharing');
    expect(codigoEjecutable).not.toContain('ANYONE_WITH_LINK');
    // No usa DriveApp ni CalendarApp (que exigirían scopes amplios `drive` / `calendar`)
    expect(codigoEjecutable).not.toContain('DriveApp');
    expect(codigoEjecutable).not.toContain('CalendarApp');
  });
});
