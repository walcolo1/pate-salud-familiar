import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  COLUMNAS_SINCRONIZACION,
  NOMBRES_PESTANAS,
  PESTANAS,
  VERSION_ESQUEMA,
  pestanaPorNombre,
} from './esquemaHoja';
import { encabezadosDe, repararEncabezados } from './planInstalacion';

/**
 * El esquema es un contrato entre dos programas que no se ven: el instalador
 * de Apps Script y la PWA. Nadie lo ejecuta al escribirlo, así que estas
 * pruebas son lo único que impide que una errata de una columna se descubra
 * cuando ya hay datos encima.
 */

describe('la lista de pestañas', () => {
  it('tiene 22 pestañas, no las 18 que decía el plan', () => {
    // La especificación decía «18» en su §7 y enumeraba 19 en su §2.1. Faltaban
    // además PESOS e HISTORIAL, que la aplicación ya guarda hoy y no tenían
    // dónde aterrizar en la migración. La 22.ª, TAREAS, llegó con v5 (Bloque J).
    expect(PESTANAS).toHaveLength(22);
  });

  it('no repite ningún nombre', () => {
    expect(new Set(NOMBRES_PESTANAS).size).toBe(NOMBRES_PESTANAS.length);
  });

  it('los nombres son mayúsculas, dígitos y guion bajo: nada de tildes ni espacios', () => {
    // Un nombre con tilde o espacio se puede escribir de dos maneras que se ven
    // igual, y `getSheetByName` distingue.
    for (const nombre of NOMBRES_PESTANAS) {
      expect(nombre, nombre).toMatch(/^[A-Z][A-Z0-9_]*$/);
    }
  });

  it('están las que el modelo necesita, incluidas las dos que faltaban', () => {
    for (const obligatoria of [
      'CONFIG',
      'ACCESO',
      'PACIENTES',
      'PERFIL_HUMANO',
      'PERFIL_MASCOTA',
      'PESOS',
      'HISTORIAL',
      'AUDITORIA',
    ]) {
      expect(NOMBRES_PESTANAS, obligatoria).toContain(obligatoria);
    }
  });

  it('CONFIG va primero: es la portada del expediente', () => {
    expect(NOMBRES_PESTANAS[0]).toBe('CONFIG');
  });
});

describe('los encabezados', () => {
  it('ninguna pestaña se queda sin columnas', () => {
    for (const p of PESTANAS) {
      expect(p.encabezados.length, p.nombre).toBeGreaterThan(0);
    }
  });

  it('ninguna pestaña repite una columna', () => {
    for (const p of PESTANAS) {
      const unicos = new Set(p.encabezados);
      expect(unicos.size, `${p.nombre}: ${p.encabezados.join(', ')}`).toBe(p.encabezados.length);
    }
  });

  it('las columnas son minúsculas con guion bajo, sin tildes', () => {
    for (const p of PESTANAS) {
      for (const h of p.encabezados) {
        expect(h, `${p.nombre}.${h}`).toMatch(/^[a-z][a-z0-9_]*$/);
      }
    }
  });

  it('toda tabla de datos empieza por `id`', () => {
    // Las dos excepciones son deliberadas: CONFIG es una fila única y ACCESO se
    // indexa por correo, que es su clave natural.
    const sinId = ['CONFIG', 'ACCESO'];
    for (const p of PESTANAS) {
      if (sinId.includes(p.nombre)) continue;
      expect(p.encabezados[0], p.nombre).toBe('id');
    }
  });

  it('toda tabla de datos lleva las tres columnas de cierre, juntas y en orden', () => {
    // Sin `borrado_en` no hay baja lógica, y sin baja lógica alguien acabará
    // borrando una fila de verdad.
    //
    // Hasta E10 esta prueba exigía además que fueran las ÚLTIMAS, y era una
    // buena convención. Dejó de poder serlo: en una hoja ya instalada, los
    // datos ocupan la posición que tenían el día que se escribieron, así que
    // una columna nueva solo puede ir **por el final**, detrás incluso de
    // estas tres. Entre una convención de lectura y no desplazar los datos de
    // nadie, gana lo segundo.
    const sinCierre = ['CONFIG', 'ACCESO', 'CATALOGO_VACUNAS', 'AUDITORIA'];
    for (const p of PESTANAS) {
      if (sinCierre.includes(p.nombre)) continue;

      const desde = p.encabezados.indexOf(COLUMNAS_SINCRONIZACION[0]);
      expect(desde, `${p.nombre} no tiene creado_en`).toBeGreaterThanOrEqual(0);
      expect(
        p.encabezados.slice(desde, desde + COLUMNAS_SINCRONIZACION.length),
        `${p.nombre}: las tres de cierre tienen que ir juntas y en orden`,
      ).toEqual([...COLUMNAS_SINCRONIZACION]);
    }
  });

  it('lo que cuelga de un paciente lo dice con `paciente_id`', () => {
    for (const nombre of [
      'CITAS',
      'VACUNAS',
      'EXAMENES',
      'DOCUMENTOS',
      'MEDICAMENTOS',
      'DOSIS',
      'CONTROLES',
      'PESOS',
      'ORDENES',
      'RECORDATORIOS',
      'HISTORIAL',
    ]) {
      expect(pestanaPorNombre(nombre)?.encabezados, nombre).toContain('paciente_id');
    }
  });

  it('los perfiles son 1:1 con el paciente, no tablas sueltas', () => {
    for (const nombre of ['PERFIL_HUMANO', 'PERFIL_MASCOTA']) {
      expect(pestanaPorNombre(nombre)?.encabezados, nombre).toContain('paciente_id');
    }
  });

  it('ACCESO trae lo que la autorización necesita, y el token solo como hash', () => {
    const acceso = pestanaPorNombre('ACCESO')!.encabezados;
    for (const c of ['email', 'rol', 'pacientes_asignados', 'estado', 'token_hash']) {
      expect(acceso, c).toContain(c);
    }
    // El token en claro no se guarda en ninguna parte: si la hoja se filtra,
    // un hash no deja entrar a nadie.
    expect(acceso).not.toContain('token');
  });

  it('DOCUMENTOS guarda la referencia al archivo, nunca el archivo', () => {
    const doc = pestanaPorNombre('DOCUMENTOS')!.encabezados;
    expect(doc).toContain('archivo_drive_id');
    for (const prohibido of ['contenido', 'base64', 'archivo', 'datos']) {
      expect(doc, prohibido).not.toContain(prohibido);
    }
  });

  it('un resultado de examen no se puede leer sin saber quién lo verificó', () => {
    // Regla heredada del análisis clínico: ningún valor de OCR se presenta como
    // dato confirmado sin validación humana.
    const r = pestanaPorNombre('EXAMENES_RESULTADOS')!.encabezados;
    expect(r).toContain('confianza_extraccion');
    expect(r).toContain('verificado_por');
  });

  it('AUDITORIA e HISTORIAL no son la misma tabla', () => {
    // Una registra quién hizo qué en el sistema; la otra, qué le pasó a un
    // paciente. Fundirlas hace imposible responder a cualquiera de las dos.
    const auditoria = pestanaPorNombre('AUDITORIA')!.encabezados;
    const historial = pestanaPorNombre('HISTORIAL')!.encabezados;
    expect(auditoria).toContain('email');
    expect(auditoria).not.toContain('paciente_id');
    expect(historial).toContain('paciente_id');
    expect(historial).not.toContain('email');
  });
});

describe('la versión del esquema', () => {
  it('es un entero positivo y CONFIG la guarda', () => {
    expect(Number.isInteger(VERSION_ESQUEMA)).toBe(true);
    expect(VERSION_ESQUEMA).toBeGreaterThan(0);
    expect(pestanaPorNombre('CONFIG')?.encabezados).toContain('version_esquema');
  });
});

describe('los ficheros .gs generados', () => {
  it('no se han quedado atrás respecto a sus fuentes', () => {
    // Es la prueba que sostiene la decisión de generar en vez de duplicar: si
    // alguien edita un `.ts` y no regenera, o edita un `.gs` a mano, aquí se
    // ve. Cubre `Esquema.gs` y `Instalacion.gs`, y falla con el comando exacto
    // que hay que ejecutar.
    expect(() =>
      execFileSync(process.execPath, ['scripts/generar-gs.mjs', '--revisar'], {
        cwd: process.cwd(),
        stdio: 'pipe',
      }),
    ).not.toThrow();
  }, 20_000);
});

// ─────────────────────────────────────────────────────────────────────────────
// E10 · el esquema crece, y solo por el final
// ─────────────────────────────────────────────────────────────────────────────

describe('E10 · una hoja ya instalada tiene que sobrevivir al cambio', () => {
  /**
   * Todas las versiones congeladas, no solo la primera.
   *
   * Una hoja instalada puede estar en cualquiera de ellas: la de pruebas está
   * en v2 y la próxima copia nacerá en v3. Comprobar solo contra v1 dejaría
   * fuera justo a las hojas que existen.
   */
  const VERSIONES = readdirSync(join(process.cwd(), 'scripts'))
    .filter((n) => /^esquema-v\d+\.json$/.test(n))
    .map((n) => JSON.parse(readFileSync(join(process.cwd(), 'scripts', n), 'utf8')))
    .sort((a, b) => a.version - b.version) as Array<{
    version: number;
    pestanas: Record<string, string[]>;
  }>;

  it('hay al menos una versión congelada', () => {
    expect(VERSIONES.length).toBeGreaterThan(0);
  });

  it('toda pestaña de cualquier versión anterior sigue existiendo', () => {
    // Quitar una pestaña dejaría sus datos sin sitio donde leerse.
    const ahora = new Set(PESTANAS.map((p) => p.nombre));
    for (const v of VERSIONES) {
      for (const nombre of Object.keys(v.pestanas)) {
        expect(ahora.has(nombre), `${nombre} existía en v${v.version}`).toBe(true);
      }
    }
  });

  it('los encabezados de cada versión son PREFIJO de los de ahora', () => {
    // El trinquete que importa. En una hoja instalada los datos ocupan la
    // posición que tenían el día que se escribieron: meter una columna en medio
    // desplazaría todas las de su derecha, y la fecha de nacimiento de alguien
    // pasaría a leerse como su tipo de sangre. Sin error y en todas las filas.
    for (const v of VERSIONES) {
      for (const [nombre, viejos] of Object.entries(v.pestanas)) {
        const ahora = encabezadosDe(nombre) ?? [];
        expect(
          ahora.slice(0, viejos.length),
          `${nombre} ya no extiende por el final lo que había en v${v.version}`,
        ).toEqual(viejos);
      }
    }
  });

  it('la versión sube cuando el esquema cambia', () => {
    // Sin esto, una hoja vieja y una nueva son indistinguibles desde dentro.
    const ultima = VERSIONES[VERSIONES.length - 1];
    const columnasAntes = Object.values(ultima.pestanas).reduce((n, c) => n + c.length, 0);
    const columnasAhora = PESTANAS.reduce((n, p) => n + p.encabezados.length, 0);
    if (columnasAhora !== columnasAntes) expect(VERSION_ESQUEMA).toBeGreaterThan(ultima.version);
  });

  it('cada versión anterior está congelada una sola vez', () => {
    const numeros = VERSIONES.map((v) => v.version);
    expect(new Set(numeros).size, 'hay dos ficheros para la misma versión').toBe(numeros.length);
  });

  it('ninguna columna se repite dentro de una pestaña', () => {
    // Dos columnas con el mismo nombre hacen que `columnasDe_` resuelva una
    // sola y la otra se escriba en el vacío.
    for (const p of PESTANAS) {
      expect(new Set(p.encabezados).size, `${p.nombre} tiene columnas repetidas`).toBe(
        p.encabezados.length,
      );
    }
  });
});

describe('repararEncabezados', () => {
  it('una pestaña al día no se toca', () => {
    expect(repararEncabezados('PACIENTES', encabezadosDe('PACIENTES')!)).toEqual({
      accion: 'NADA',
    });
  });

  it('una pestaña de v1 se reescribe, y dice qué columnas son nuevas', () => {
    const viejos = JSON.parse(
      readFileSync(join(process.cwd(), 'scripts', 'esquema-v1.json'), 'utf8'),
    ).pestanas.ORDENES as string[];


    const r = repararEncabezados('ORDENES', viejos);
    expect(r.accion).toBe('REESCRIBIR');
    if (r.accion !== 'REESCRIBIR') return;
    expect(r.encabezados).toEqual(encabezadosDe('ORDENES'));
    expect(r.columnasNuevas).toContain('autorizacion_numero');
  });

  it('unos encabezados que DIVERGEN no se tocan: eso no es una hoja vieja', () => {
    // Es una hoja que alguien editó a mano. Reescribir su fila 1 renombraría
    // columnas con datos dentro sin mover los datos.
    const r = repararEncabezados('PACIENTES', ['id', 'MI_COLUMNA', 'nombre']);
    expect(r.accion).toBe('DIVERGEN');
    if (r.accion !== 'DIVERGEN') return;
    expect(r.posicion).toBe(2);
    expect(r.encontrado).toBe('MI_COLUMNA');
  });

  it('las celdas vacías del final no cuentan como encabezados', () => {
    const conVacias = [...encabezadosDe('PACIENTES')!, '', '  '];
    expect(repararEncabezados('PACIENTES', conVacias)).toEqual({ accion: 'NADA' });
  });

  it('una pestaña que no es del esquema se deja en paz', () => {
    expect(repararEncabezados('MIS_NOTAS', ['a', 'b'])).toEqual({ accion: 'NADA' });
  });
});

describe('Bloque J · esquema v5: la pestaña TAREAS', () => {
  it('existe, con su paciente y las columnas de cierre', () => {
    const enc = encabezadosDe('TAREAS');
    expect(enc).not.toBeNull();
    for (const c of ['id', 'paciente_id', 'titulo', 'descripcion', 'fecha_limite', 'estado', 'prioridad', 'creado_en', 'actualizado_en', 'borrado_en']) {
      expect(enc, c).toContain(c);
    }
  });

  it('la 4 quedó congelada sin TAREAS', () => {
    const v4 = JSON.parse(readFileSync(join(process.cwd(), 'scripts', 'esquema-v4.json'), 'utf8'));
    expect(v4.version).toBe(4);
    expect(v4.pestanas.TAREAS).toBeUndefined();
  });
});

describe('esquema v6: las mascotas llegan a la hoja', () => {
  it('la versión 5 y la 6 quedaron congeladas', () => {
    expect(VERSION_ESQUEMA).toBe(7);
    const v5 = JSON.parse(readFileSync(join(process.cwd(), 'scripts', 'esquema-v5.json'), 'utf8'));
    expect(v5.version).toBe(5);
    expect(v5.pestanas.PERFIL_MASCOTA).not.toContain('responsable_id');
    expect(v5.pestanas.TAREAS).toBeDefined();
    const v6 = JSON.parse(readFileSync(join(process.cwd(), 'scripts', 'esquema-v6.json'), 'utf8'));
    expect(v6.version).toBe(6);
    expect(v6.pestanas.CITAS).not.toContain('responsable_email');
  });

  it('PERFIL_MASCOTA guarda el familiar a cargo, al final', () => {
    const enc = encabezadosDe('PERFIL_MASCOTA') ?? [];
    expect(enc[enc.length - 1]).toBe('responsable_id');
  });

  it('HISTORIAL guarda quién atendió, al final', () => {
    const enc = encabezadosDe('HISTORIAL') ?? [];
    expect(enc[enc.length - 1]).toBe('profesional');
  });

  it('a una hoja en v5, instalar() le añade las columnas nuevas sin tocar las anteriores', () => {
    const v5 = JSON.parse(readFileSync(join(process.cwd(), 'scripts', 'esquema-v5.json'), 'utf8'));
    expect(repararEncabezados('PERFIL_MASCOTA', v5.pestanas.PERFIL_MASCOTA)).toMatchObject({
      accion: 'REESCRIBIR',
      columnasNuevas: ['responsable_id'],
    });
    expect(repararEncabezados('HISTORIAL', v5.pestanas.HISTORIAL)).toMatchObject({
      accion: 'REESCRIBIR',
      columnasNuevas: ['profesional'],
    });
    expect(repararEncabezados('CITAS', v5.pestanas.CITAS)).toMatchObject({
      accion: 'REESCRIBIR',
      columnasNuevas: ['responsable_email'],
    });
  });
});

describe('esquema v7: responsable_email en CITAS y CONTROLES', () => {
  it('agrega responsable_email al final de CITAS y CONTROLES sin romper v6', () => {
    const citasEnc = encabezadosDe('CITAS') ?? [];
    const controlesEnc = encabezadosDe('CONTROLES') ?? [];
    expect(citasEnc[citasEnc.length - 1]).toBe('responsable_email');
    expect(controlesEnc[controlesEnc.length - 1]).toBe('responsable_email');

    const v6 = JSON.parse(readFileSync(join(process.cwd(), 'scripts', 'esquema-v6.json'), 'utf8'));
    expect(repararEncabezados('CITAS', v6.pestanas.CITAS)).toMatchObject({
      accion: 'REESCRIBIR',
      columnasNuevas: ['responsable_email'],
    });
    expect(repararEncabezados('CONTROLES', v6.pestanas.CONTROLES)).toMatchObject({
      accion: 'REESCRIBIR',
      columnasNuevas: ['responsable_email'],
    });
    expect(repararEncabezados('PACIENTES', v6.pestanas.PACIENTES)).toEqual({ accion: 'NADA' });
  });
});
