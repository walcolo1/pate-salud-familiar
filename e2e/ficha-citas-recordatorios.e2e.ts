import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { bloquearGoogle, entrarEnModoDemo } from './apoyo';

async function primerFamiliarHumano(page: Page): Promise<{ id: string; nombre: string }> {
  const res = await page.evaluate(() => {
    const e = JSON.parse(localStorage.getItem('pate-salud-state:demo') ?? '{}');
    const vivos = (e.members ?? []).filter((m: { deletedAt?: unknown }) => !m.deletedAt);
    const self = vivos.find((m: { relationship?: string }) => m.relationship === 'SELF') ?? vivos[0];
    return self ? { id: self.id as string, nombre: self.fullName as string } : null;
  });
  expect(res, 'debe existir un familiar en modo demo').toBeTruthy();
  return res!;
}

async function exigirCeroViolacionesAxe(page: Page, contexto: string) {
  const resultado = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const resumen = resultado.violations.map(
    (v) =>
      `${v.id} (${v.impact ?? 'sin impacto'}): ${v.help} -> ${v.nodes.length} nodo(s) [${v.nodes
        .map((n) => `${n.target.join(' ')}: ${n.html}`)
        .join(' | ')}]`,
  );
  expect(resumen, `Violaciones WCAG 2.1 AA en ${contexto}`).toEqual([]);
}

test.describe('Rediseño Ficha médica, Citas unificadas, Puente Órdenes y Recordatorios', () => {
  test.beforeEach(async ({ page }) => {
    await bloquearGoogle(page);
    await entrarEnModoDemo(page);
  });

  test('T1 · Ficha médica viva (sin Invalid Date), edición en sitio y carga de «Última atención» + 0 axe-core', async ({
    page,
  }) => {
    const { id } = await primerFamiliarHumano(page);
    await page.goto(`/members/${id}/health`);
    await expect(page.locator('main').first()).toBeVisible();

    await expect(page.locator('body')).not.toContainText('Invalid Date');
    await expect(page.getByText(/Resumen clínico vivo/i)).toBeVisible();
    await exigirCeroViolacionesAxe(page, 'health inicial');

    // Edición en sitio de datos clínicos clave
    await page.getByRole('button', { name: 'Editar datos' }).click();
    const dialogoEdicion = page.locator('dialog[open]');
    await expect(dialogoEdicion).toBeVisible();
    await dialogoEdicion.getByLabel(/Entidad de salud/i).fill('EPS Salud Ficticia E2E');
    await dialogoEdicion.getByRole('textbox', { name: 'Alergias conocidas' }).fill('Alergia Ficticia E2E');
    await dialogoEdicion.getByRole('button', { name: 'Agregar' }).first().click();
    await dialogoEdicion.getByRole('button', { name: 'Guardar datos clínicos' }).click();
    await expect(dialogoEdicion).toBeHidden();

    await expect(page.getByText('EPS Salud Ficticia E2E')).toBeVisible();
    await expect(page.getByText('Alergia Ficticia E2E')).toBeVisible();

    // Cargar resumen de «Última atención» (modo Pegar texto)
    await page.getByRole('button', { name: 'Cargar resumen de atención' }).click();
    const dialogoAtencion = page.locator('dialog[open]');
    await expect(dialogoAtencion).toBeVisible();
    await dialogoAtencion.getByRole('button', { name: 'Pegar texto' }).click();
    await dialogoAtencion.getByLabel('Texto del resumen de atención').fill(
      [
        'CONSULTA EXTERNA',
        'FECHA: 15/10/2026',
        'ESPECIALIDAD: Endocrinología',
        'PROFESIONAL: Dra. Sofía Ficticia',
        'INSTITUCIÓN: Clínica Norte Demo',
        'CUPS: 890328',
        'DIAGNÓSTICO PRINCIPAL: Seguimiento metabólico preventivo',
        'ANÁLISIS: Evolución estable dentro de metas clínicas ficticias.',
        'TRATAMIENTO: Continuar hábitos saludables y control.',
        'MEDICAMENTOS:',
        '- Medicamento Ficticio X 50 mg - 1 tableta cada 24 horas por 30 días (Cantidad: 30)',
        'ÓRDENES PROCEDIMIENTOS:',
        '- Control por Endocrinología en 3 meses',
      ].join('\n'),
    );
    await dialogoAtencion.getByRole('button', { name: 'Leer resumen del texto' }).click();
    await expect(dialogoAtencion.getByLabel(/Especialidad/i)).toHaveValue('Endocrinología');
    await exigirCeroViolacionesAxe(page, 'dialogo resumen de atencion');

    await dialogoAtencion.getByLabel('Revisé estos datos contra el resumen original y coinciden.').check();
    await dialogoAtencion.getByRole('button', { name: 'Confirmar y guardar atención' }).click();
    await expect(dialogoAtencion).toBeHidden();

    // Se ve la atención en Ficha médica y el medicamento vigente
    await expect(page.getByText('Endocrinología').first()).toBeVisible();
    await expect(page.getByText('Medicamento Ficticio X', { exact: true })).toBeVisible();

    // El control sugerido pasó a Citas -> Por agendar
    await page.goto(`/members/${id}/appts?etapa=por-agendar`);
    await expect(page.getByText(/Control.*Endocrinolog/i).first()).toBeVisible();
  });

  test('T2 · Navegación sin Controles, redirección /checkups, controles históricos, foto Modo Rápido, agenda y 0 axe-core', async ({
    page,
  }) => {
    const { id } = await primerFamiliarHumano(page);

    // 1. Perfil del miembro no muestra tarjeta «Controles Periódicos»
    await page.goto(`/members/${id}`);
    await expect(page.getByText('Citas Médicas')).toBeVisible();
    await expect(page.getByText('Controles Periódicos')).toBeHidden();

    // 2. Sembrar 1 control pendiente humano, 1 control histórico COMPLETED humano y 1 VET_
    await page.evaluate((memberId) => {
      const clave = 'pate-salud-state:demo';
      const e = JSON.parse(localStorage.getItem(clave) ?? '{}');
      e.checkups = [
        ...(e.checkups ?? []),
        {
          id: 'chk-pend-e2e',
          memberId,
          checkupType: 'Control Odontología Preventiva E2E',
          scheduledDate: '2026-12-20',
          doctorName: 'Dr. Marcos Ficticio',
          results: 'Especialidad: Odontología · Llevar radiografía previa',
          status: 'SCHEDULED',
          completedDate: null,
        },
        {
          id: 'chk-hist-e2e',
          memberId,
          checkupType: 'Control Histórico Presión Arterial E2E',
          scheduledDate: '2026-04-10',
          doctorName: 'Dra. Nora Ficticia',
          results: 'Parámetros dentro de lo esperado en control previo.',
          status: 'COMPLETED',
          completedDate: '2026-04-10',
        },
        {
          id: 'chk-vet-e2e',
          memberId,
          checkupType: 'VET_VACUNA_SECRETA',
          scheduledDate: '2026-12-21',
          status: 'SCHEDULED',
        },
      ];
      localStorage.setItem(clave, JSON.stringify(e));
    }, id);

    // 3. Redirección no destructiva desde /checkups hacia /appts?etapa=por-agendar
    await page.goto(`/members/${id}/checkups`);
    await page.waitForURL(new RegExp(`/members/${id}/appts\\?etapa=por-agendar`), { timeout: 15_000 });
    await expect(page.locator('main').first()).toBeVisible();

    const nav = page.getByRole('navigation', { name: 'Secciones del expediente' });
    await expect(nav.getByRole('link', { name: 'Controles' })).toHaveCount(0);
    await expect(nav.getByRole('link', { name: 'Citas' })).toHaveAttribute('aria-current', 'page');

    // Por agendar muestra control pendiente humano y excluye VET_
    await expect(page.getByText('Control Odontología Preventiva E2E')).toBeVisible();
    await expect(page.getByText('VET_VACUNA_SECRETA')).toHaveCount(0);
    await exigirCeroViolacionesAxe(page, 'appts por-agendar');

    // Completadas conserva 100% de los controles históricos
    const etapas = page.locator('section[aria-label="Etapas de citas y controles"]');
    await etapas.getByRole('button', { name: /Completadas/i }).click();
    await expect(page.getByText('Control Histórico Presión Arterial E2E')).toBeVisible();
    await expect(page.getByText('Control histórico', { exact: true })).toBeVisible();

    // 4. Agendar el control pendiente desde «Por agendar» con «Ya tengo fecha → Agendar»
    await etapas.getByRole('button', { name: /Por agendar/i }).click();
    await page.getByRole('button', { name: /Ya tengo fecha/i }).first().click();
    const dlg = page.locator('dialog[open]');
    await expect(dlg).toBeVisible();
    await dlg.getByLabel(/Especialidad/i).fill('Odontología');
    await dlg.getByLabel(/Fecha de la cita/i).fill('2026-12-22');
    await dlg.getByLabel(/Hora de la cita/i).fill('10:30');
    await dlg.getByLabel(/Médico \/ Profesional/i).fill('Dr. Marcos Ficticio');
    await dlg.getByRole('button', { name: 'Confirmar y agendar cita' }).click();
    await expect(dlg).toBeHidden();

    // Pasa a Programadas y sale de Por agendar
    await expect(page.getByText('Dr. Marcos Ficticio')).toBeVisible();
    await exigirCeroViolacionesAxe(page, 'appts programadas');

    // 5. Probar Foto rápida y bloqueo veterinario en Boleta
    await page.getByRole('button', { name: 'Cargar boleta (PDF/foto)' }).click();
    const dlgBoleta = page.locator('dialog[open]');
    await dlgBoleta.getByRole('button', { name: 'Pegar texto' }).click();
    await dlgBoleta
      .getByLabel('Texto de la boleta o confirmación')
      .fill('Clínica Veterinaria · Mascota canino raza Labrador · Consulta veterinaria');
    await dlgBoleta.getByRole('button', { name: 'Leer datos de la boleta' }).click();
    await expect(dlgBoleta.getByRole('alert')).toContainText(/veterinari/i);

    await dlgBoleta.getByRole('button', { name: 'Foto rápida' }).click();
    const pngTiny = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    );
    await dlgBoleta.getByLabel(/Foto de la boleta/i).setInputFiles({
      name: 'boleta-demo.png',
      mimeType: 'image/png',
      buffer: pngTiny,
    });
    await expect(dlgBoleta.getByText(/Modo demostración no se suben archivos/i)).toBeVisible();
    await exigirCeroViolacionesAxe(page, 'dialogo foto rapida boleta');

    await dlgBoleta.getByLabel(/Fecha de la cita/i).fill('2026-12-28');
    await dlgBoleta.getByLabel(/Hora de la cita/i).fill('15:00');
    await dlgBoleta.getByLabel(/Especialidad/i).fill('Optometría');
    await dlgBoleta.getByLabel(/Médico \/ Profesional/i).fill('Dra. Clara Ficticia');
    await dlgBoleta.getByLabel(/Lugar \/ Consultorio/i).fill('Sede Centro · Cons. 204');
    await dlgBoleta.getByLabel('Confirmé fecha, hora, lugar y profesional antes de guardar.').check();
    await dlgBoleta.getByRole('button', { name: 'Guardar cita' }).click();
    await expect(dlgBoleta).toBeHidden();

    // Marcar cita completada y verificar flujo inmediato «Adjuntar resumen de atención»
    await page.getByRole('button', { name: 'Marcar Completada' }).first().click();
    await expect(page.getByRole('button', { name: 'Adjuntar resumen de atención' }).first()).toBeVisible();
  });

  test('T3 · Puente desde Órdenes («Pasar a Citas (Por agendar)») reutiliza soporte sin duplicar en Drive', async ({
    page,
  }) => {
    const { id } = await primerFamiliarHumano(page);

    const docsAntes = await page.evaluate((memberId) => {
      const clave = 'pate-salud-state:demo';
      const e = JSON.parse(localStorage.getItem(clave) ?? '{}');
      const ahora = new Date().toISOString();
      const docFicticio = {
        id: 'doc-orden-e2e-1',
        memberId,
        fileName: 'orden-cardiologia-ficticia.pdf',
        fileType: 'MEDICAL_ORDER',
        description: 'Soporte orden ficticia',
        uploadedAt: ahora,
        shareStatus: 'PRIVATE',
        driveFileId: 'drive-orden-ficticia-e2e',
        driveUrl: 'https://drive.google.com/file/d/ficticio/view',
      };
      e.documents = [...(e.documents ?? []), docFicticio];
      e.medicalOrders = [
        ...(e.medicalOrders ?? []),
        {
          id: 'ord-puente-e2e-1',
          memberId,
          title: 'Ecocardiograma Transtorácico Ficticio',
          orderType: 'IMAGING',
          specialty: 'Cardiología',
          doctorName: 'Dr. Arturo Ficticio',
          issuedAt: '2026-11-10',
          requiresAuthorization: true,
          authorizationStatus: 'AUTHORIZED',
          status: 'AUTHORIZED',
          documentId: 'doc-orden-e2e-1',
          createdAt: ahora,
          updatedAt: ahora,
        },
      ];
      localStorage.setItem(clave, JSON.stringify(e));
      return (e.documents ?? []).length as number;
    }, id);

    await page.goto(`/members/${id}/orders`);
    await expect(page.getByText('Ecocardiograma Transtorácico Ficticio')).toBeVisible();
    await exigirCeroViolacionesAxe(page, 'orders con puente');

    await page.getByRole('button', { name: 'Pasar a Citas (Por agendar)' }).first().click();
    await expect(page.getByRole('link', { name: 'Ver en Citas (Por agendar)' }).first()).toBeVisible();

    const docsDespues = await page.evaluate(() => {
      const e = JSON.parse(localStorage.getItem('pate-salud-state:demo') ?? '{}');
      return (e.documents ?? []).length as number;
    });
    expect(docsDespues).toBe(docsAntes);

    await page.getByRole('link', { name: 'Ver en Citas (Por agendar)' }).first().click();
    await page.waitForURL(new RegExp(`/members/${id}/appts\\?etapa=por-agendar`));
    await expect(page.getByText('Ecocardiograma Transtorácico Ficticio')).toBeVisible();
    await expect(page.getByText('Desde orden médica')).toBeVisible();
    await expect(page.getByRole('button', { name: /Ver soporte \(orden-cardiologia-ficticia\.pdf\)/i })).toBeVisible();
  });

  test('T4 · Regla #4: MIEMBRO no sincroniza calendario del titular y ve enlace «Añadir a mi Google Calendar»', async ({
    page,
  }) => {
    const { id } = await primerFamiliarHumano(page);

    await page.evaluate(() => {
      const clave = 'pate-salud-state:demo';
      const e = JSON.parse(localStorage.getItem(clave) ?? '{}');
      e.simulatedRole = 'MEMBER_SELF';
      localStorage.setItem(clave, JSON.stringify(e));
    });

    await page.goto(`/members/${id}/appts`);
    await expect(page.getByRole('button', { name: 'Programar cita' })).toBeVisible();

    // Ninguna tarjeta debe mostrar el botón exclusivo del titular
    await expect(page.getByRole('button', { name: 'Reflejar en calendario titular' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Programar cita' }).click();
    const dlg = page.locator('dialog[open]');
    await dlg.getByLabel(/Fecha de la cita/i).fill('2026-12-29');
    await dlg.getByLabel(/Hora de la cita/i).fill('11:15');
    await dlg.getByLabel(/Especialidad/i).fill('Fisioterapia');
    await dlg.getByLabel(/Médico \/ Profesional/i).fill('Dr. Camilo Ficticio');
    await dlg.getByLabel(/Motivo de consulta/i).fill('Valoración de movilidad');
    await dlg.getByRole('button', { name: 'Guardar cita' }).click();
    await expect(dlg).toBeHidden();

    // Aviso destacado de Regla #4 con enlace personal de Google Calendar
    const banner = page.getByRole('status').filter({ hasText: /No se modificó el calendario del titular/i });
    await expect(banner).toBeVisible();
    const enlacePersonal = banner.getByRole('link', { name: 'Añadir a mi Google Calendar' });
    await expect(enlacePersonal).toHaveAttribute('href', /https:\/\/calendar\.google\.com\/calendar\/render\?/);
    await expect(enlacePersonal).toHaveAttribute('href', /action=TEMPLATE/);
    await expect(enlacePersonal).toHaveAttribute('href', /ctz=America(%2F|\/)Bogota/);

    // Sin botón exclusivo de sincronización del titular y estado LOCAL_ONLY en estado guardado
    await expect(page.getByRole('button', { name: 'Reflejar en calendario titular' })).toHaveCount(0);
    const citaGuardada = await page.evaluate(() => {
      const e = JSON.parse(localStorage.getItem('pate-salud-state:demo') ?? '{}');
      return (e.appointments ?? []).find((a: { doctorName?: string }) => a.doctorName === 'Dr. Camilo Ficticio');
    });
    expect(citaGuardada?.calendarSyncStatus).toBe('LOCAL_ONLY');
  });

  test('T5 · Rol LECTOR oculta todos los botones de alta, carga, edición, programación y baja', async ({
    page,
  }) => {
    const { id } = await primerFamiliarHumano(page);

    await page.evaluate((memberId) => {
      const clave = 'pate-salud-state:demo';
      const e = JSON.parse(localStorage.getItem(clave) ?? '{}');
      const ahora = new Date().toISOString();
      e.simulatedRole = 'VIEWER';
      e.checkups = [
        ...(e.checkups ?? []),
        {
          id: 'chk-lector-e2e',
          memberId,
          checkupType: 'Control Lectura Solamente',
          scheduledDate: '2026-12-18',
          status: 'SCHEDULED',
        },
      ];
      e.medicalOrders = [
        ...(e.medicalOrders ?? []),
        {
          id: 'ord-lector-e2e',
          memberId,
          title: 'Orden Solo Lectura E2E',
          orderType: 'LAB_EXAM',
          issuedAt: '2026-11-12',
          requiresAuthorization: false,
          authorizationStatus: 'AUTHORIZED',
          status: 'AUTHORIZED',
          createdAt: ahora,
          updatedAt: ahora,
        },
      ];
      localStorage.setItem(clave, JSON.stringify(e));
    }, id);

    // 1. Ficha médica
    await page.goto(`/members/${id}/health`);
    await expect(page.getByText(/Resumen clínico vivo/i)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cargar resumen de atención' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Editar datos' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Editar ficha clínica' })).toHaveCount(0);

    // 2. Citas unificadas (las 3 etapas)
    await page.goto(`/members/${id}/appts`);
    for (const etiqueta of [
      'Programar cita',
      'Cargar boleta (PDF/foto)',
      'Agregar control por agendar',
      'Marcar Completada',
      'Cancelar',
      'Reflejar en calendario titular',
    ]) {
      await expect(page.getByRole('button', { name: etiqueta })).toHaveCount(0);
    }

    await page.getByRole('button', { name: /Por agendar/i }).click();
    await expect(page.getByText('Control Lectura Solamente')).toBeVisible();
    await expect(page.getByRole('button', { name: /Ya tengo fecha/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Dar de baja' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Editar' })).toHaveCount(0);

    await page.getByRole('button', { name: /Completadas/i }).click();
    await expect(page.getByRole('button', { name: 'Adjuntar resumen de atención' })).toHaveCount(0);

    // 3. Órdenes
    await page.goto(`/members/${id}/orders`);
    await expect(page.getByText('Orden Solo Lectura E2E')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Pasar a Citas (Por agendar)' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Agendar Cita Médica' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Nueva Orden' })).toHaveCount(0);
  });
});
