import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Fase 5 · Trinquetes de accesibilidad WCAG 2.1 AA, onboarding sin fricción
 * y ocultamiento visual de acciones de edición para rol `LECTOR`.
 */

const RAIZ = join(__dirname, '..', '..');
const leer = (...segmentos: string[]) => readFileSync(join(RAIZ, ...segmentos), 'utf8');

describe('Fase 5 · WCAG 2.1 AA (zoom, selección de texto y tipografía legible)', () => {
  it('layout.tsx no bloquea la selección de texto (sin select-none) y permite zoom libre (>= 5x)', () => {
    const layout = leer('src', 'app', 'layout.tsx');
    expect(layout).not.toContain('select-none');
    expect(layout).toContain('userScalable: true');
    const escala = /^\s*maximumScale:\s*(\d+)/m.exec(layout);
    expect(escala).not.toBeNull();
    expect(Number(escala![1])).toBeGreaterThanOrEqual(5);
  });

  it('las vistas clave de Ajustes, Invitaciones, Onboarding y Fichas no contienen textos diminutos (8px/9px) ni select-none', () => {
    const archivos = [
      ['src', 'app', 'settings', 'page.tsx'],
      ['src', 'components', 'ajustes', 'TarjetaHojaFamiliar.tsx'],
      ['src', 'components', 'ajustes', 'PanelAccesosFamiliares.tsx'],
      ['src', 'app', 'crear-expediente', 'page.tsx'],
      ['src', 'app', 'invitacion', 'PantallaInvitacion.tsx'],
      ['src', 'app', 'onboarding', 'page.tsx'],
      ['src', 'app', 'members', 'page.tsx'],
      ['src', 'components', 'miembros', 'ListaMascotas.tsx'],
    ];

    for (const partes of archivos) {
      const codigo = leer(...partes);
      const ruta = partes.join('/');
      expect(codigo, `${ruta} no debe tener select-none`).not.toContain('select-none');
      expect(codigo, `${ruta} no debe tener text-[8px] o text-[9px]`).not.toMatch(/text-\[[89](?:\.\d+)?px\]/);
    }
  });
});

describe('Fase 5 · Cierre visual de modo LECTOR en vistas secundarias', () => {
  it('todas las páginas clínicas de detalle condicionan sus botones de alta/edición/borrado por capacidades', () => {
    const paginasSecundarias = [
      ['src', 'app', 'members', '[id]', 'appts', 'page.tsx'],
      ['src', 'app', 'members', '[id]', 'orders', 'page.tsx'],
      ['src', 'app', 'members', '[id]', 'medications', 'page.tsx'],
      ['src', 'app', 'members', '[id]', 'checkups', 'page.tsx'],
      ['src', 'app', 'members', '[id]', 'exams', 'page.tsx'],
      ['src', 'app', 'members', '[id]', 'vaccines', 'page.tsx'],
      ['src', 'app', 'members', '[id]', 'edit', 'page.tsx'],
      ['src', 'app', 'members', '[id]', 'pets', 'page.tsx'],
      ['src', 'app', 'members', '[id]', 'pets', '[petId]', 'historial', 'page.tsx'],
      ['src', 'app', 'members', '[id]', 'pets', '[petId]', 'peso', 'page.tsx'],
      ['src', 'app', 'members', '[id]', 'pets', '[petId]', 'vacunas', 'page.tsx'],
      ['src', 'app', 'mascotas', '[petId]', 'page.tsx'],
      ['src', 'app', 'mascotas', 'page.tsx'],
    ];

    for (const partes of paginasSecundarias) {
      const codigo = leer(...partes);
      const ruta = partes.join('/');
      expect(codigo, `${ruta} debe consultar capacidades.puedeEscribirClinico`).toContain(
        'capacidades.puedeEscribirClinico',
      );
      expect(codigo, `${ruta} no debe bloquear la selección de texto`).not.toContain('select-none');
    }

    const listaMascotas = leer('src', 'components', 'miembros', 'ListaMascotas.tsx');
    expect(listaMascotas).toContain('puedeEditar?: boolean');
    expect(listaMascotas).toContain('{puedeEditar && (');
  });
});

describe('Fase 5 · Onboarding asistido y red de continuidad en /crear-expediente', () => {
  it('incluye guía Errata E-1, advertencia ANYONE vs ANYONE_ANONYMOUS, URL_PWA dinámica y continuidad', () => {
    const pagina = leer('src', 'app', 'crear-expediente', 'page.tsx');
    expect(pagina).toContain('Google no ha verificado esta aplicación');
    expect(pagina).toContain('Configuración avanzada');
    expect(pagina).toContain('Cualquier usuario con una cuenta de Google');
    expect(pagina).toContain('urlPwaEfectiva');
    expect(pagina).toContain('Administrador de cuentas inactivas de Google');
    expect(pagina).toContain('sucesor_email');
  });
});
