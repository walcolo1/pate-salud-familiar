import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { bloquearGoogle, entrarEnModoDemo } from './apoyo';

/**
 * E2E · Fases C, D y E:
 *   1. Rangos multi-tramo (HbA1c y Vitamina D), edición completa de examen/notas y baja lógica.
 *   2. Corrección manual de un valor histórico corrupto (`2026-04-14T05:00:00.000Z` -> `14,4`).
 *   3. Rol `LECTOR` (`VIEWER`): cero botones de edición, corrección o baja.
 *   4. «Nota médica relevante» en la ficha del familiar: nota manual intacta, tope de 4
 *      hallazgos ordenados por prioridad, enlace `?examen=` y limpieza tras corregir/normalizar.
 *   5. Auditoría WCAG 2.1 AA (`axe-core`) con 0 violaciones en todas las vistas intervenidas.
 */

async function primerFamiliarDemo(page: Page): Promise<string> {
  const id = await page.evaluate(() => {
    const e = JSON.parse(localStorage.getItem('pate-salud-state:demo') ?? '{}');
    return (e.members ?? [])[0]?.id ?? null;
  });
  expect(id, 'la demostración trae un familiar').toBeTruthy();
  return id as string;
}

async function esperarZeroViolacionesAxe(page: Page, contexto: string) {
  const res = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(
    res.violations,
    `Violaciones WCAG 2.1 AA en ${contexto}: ${res.violations.map((v) => `${v.id} (${v.nodes.length})`).join(', ')}`,
  ).toEqual([]);
}

test.describe('Fases C–E · Exámenes multi-tramo, corrección y Nota médica relevante', () => {
  test.beforeEach(async ({ page }) => {
    await bloquearGoogle(page);
    await entrarEnModoDemo(page);
  });

  test('1. Alta con plantillas multi-tramo, edición de fecha/notas y baja lógica con 0 violaciones axe-core', async ({ page }) => {
    const id = await primerFamiliarDemo(page);
    await page.goto(`/members/${id}/exams`);
    await expect(page.getByRole('heading', { name: 'Comparativo histórico' })).toBeVisible();

    // Abrir registro manual y configurar HbA1c + Vitamina D usando plantillas multi-tramo
    await page.getByRole('button', { name: 'Registrar examen' }).first().click();
    const dialogo = page.locator('dialog[open]');
    await expect(dialogo).toBeVisible();

    await dialogo.getByLabel('Nombre del examen').fill('Control metabólico Ficticio');
    await dialogo.getByLabel('Fecha de la muestra').fill('2026-08-18');
    await dialogo.getByLabel('Notas del examen (opcional)').fill('Ayuno de 10 horas verificado.');
    await dialogo.getByRole('button', { name: 'A mano' }).click();

    // Fila 1: HbA1c con plantilla editable
    await dialogo.getByRole('button', { name: 'Agregar fila' }).click();
    await dialogo
      .getByRole('group', { name: 'Tipo de referencia, fila 1' })
      .getByRole('button', { name: 'Varios tramos' })
      .click();
    await dialogo.getByRole('button', { name: /Hemoglobina glicosilada/i }).click();
    await dialogo.getByLabel('Valor, fila 1').fill('6,1');
    await expect(dialogo.locator('[data-fila-verificacion="1"]')).toContainText('Pre-diabetes');

    // Fila 2: Vitamina D con plantilla editable (20,5 cae en hueco entre <=20 y 21-29 -> aviso no bloqueante)
    await dialogo.getByRole('button', { name: 'Agregar fila' }).click();
    await dialogo
      .getByRole('group', { name: 'Tipo de referencia, fila 2' })
      .getByRole('button', { name: 'Varios tramos' })
      .click();
    const segundaSubfila = dialogo.locator('tr', { hasText: 'Vitamina D 25-OH total' }).nth(1);
    await segundaSubfila.getByRole('button', { name: /Vitamina D 25-OH total/i }).click();
    await dialogo.getByLabel('Valor, fila 2').fill('20,5');
    await expect(dialogo.locator('[data-fila-verificacion="2"]')).toContainText('Entre tramos');
    await expect(segundaSubfila.getByRole('status').filter({ hasText: 'espacio sin cubrir' }).first()).toBeVisible();

    await esperarZeroViolacionesAxe(page, 'RegistroExamen con editor multi-tramo');

    await dialogo.getByLabel(/Revisé cada valor/).check();
    await dialogo.getByRole('button', { name: /Guardar examen y 2 valores/ }).click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);

    // Verificar ambos analitos en el comparativo
    const hba1c = page.locator('[data-serie="HBA1C|%"]');
    await expect(hba1c).toContainText('6,1');
    await expect(hba1c).toContainText('Pre-diabetes');

    const vitD = page.locator('[data-serie="VITAMINA_D|ng/ml"]');
    await expect(vitD).toContainText('20,5');
    await expect(vitD).toContainText('Entre tramos');

    await esperarZeroViolacionesAxe(page, 'Comparativo multi-tramo');

    // Abrir el examen recién creado y editar notas + dar de baja Vitamina D + actualizar valor HbA1c
    await page.getByRole('button', { name: /Control metabólico Ficticio/ }).click();
    const detalle = page.locator('dialog[open]');
    await expect(detalle).toContainText('Ayuno de 10 horas verificado.');
    await expect(detalle).toContainText('Pre-diabetes');

    // Dar de baja un resultado individual (Vitamina D)
    await detalle.getByRole('button', { name: /Dar de baja resultado Vitamina D/i }).click();
    const dlgConfirm = page.getByRole('dialog', { name: 'Dar de baja resultado' });
    await expect(dlgConfirm).toBeVisible();
    await dlgConfirm.getByRole('button', { name: 'Dar de baja' }).click();
    await expect(detalle).not.toContainText('Vitamina D 25-OH total');

    // Editar examen completo (cambiar nota, fecha y valor HbA1c a normal 5,4)
    await detalle.getByRole('button', { name: 'Editar examen y resultados' }).click();
    const editDlg = page.locator('dialog[open]');
    await editDlg.getByLabel('Fecha de la muestra').fill('2026-08-20');
    await editDlg.getByLabel('Notas del examen (opcional)').fill('Valor ajustado tras revisión.');
    await editDlg.getByLabel('Valor, fila 1').fill('5,4');
    await editDlg.getByLabel(/Revisé cada valor/).check();
    await editDlg.getByRole('button', { name: 'Guardar cambios' }).click();

    await expect(page.locator('dialog[open]')).toContainText('Valor ajustado tras revisión.');
    await expect(page.locator('dialog[open]')).toContainText('Normal');
    await page.getByRole('button', { name: 'Cerrar Resultados' }).click();

    await expect(page.locator('[data-serie="HBA1C|%"]')).toContainText('5,4');
    await expect(page.locator('[data-serie="VITAMINA_D|ng/ml"]')).toHaveCount(0);
  });

  test('2. Corrección manual de valor histórico corrupto (2026-04-14T05:00:00.000Z -> 14,4) y rol LECTOR sin botones de edición', async ({ page }) => {
    const id = await primerFamiliarDemo(page);

    // Sembrar un examen con valor de Hemoglobina corrupto por conversión de fecha de Sheets
    await page.evaluate((memberId) => {
      const clave = 'pate-salud-state:demo';
      const estado = JSON.parse(localStorage.getItem(clave) ?? '{}');
      estado.exams = [
        ...(estado.exams ?? []),
        {
          id: 'exam-corrupto-e2e',
          memberId,
          examName: 'Hemograma Ficticio Corrupto',
          orderedDate: '2026-04-14',
          performedDate: '2026-04-14',
          laboratory: 'Lab Sintético',
          status: 'COMPLETED',
          resultSummary: null,
          documentIds: [],
        },
      ];
      estado.examResults = {
        ...(estado.examResults ?? {}),
        'exam-corrupto-e2e': [
          {
            id: 'res-hb-corrupto',
            examId: 'exam-corrupto-e2e',
            parameterName: 'Hemoglobina',
            value: '2026-04-14T05:00:00.000Z',
            unit: 'g/dL',
            referenceRange: '12 - 16',
            isAbnormal: false,
            recordedAt: '2026-04-14T10:00:00.000Z',
            extractionConfidence: 'ALTA',
            verifiedBy: 'REVISION_HUMANA:2026-04-14',
          },
        ],
      };
      localStorage.setItem(clave, JSON.stringify(estado));
    }, id);

    // Primero probar bajo rol LECTOR: NO debe ver botones de editar, corregir ni dar de baja
    await page.evaluate(() => {
      const clave = 'pate-salud-state:demo';
      const estado = JSON.parse(localStorage.getItem(clave) ?? '{}');
      estado.simulatedRole = 'VIEWER';
      localStorage.setItem(clave, JSON.stringify(estado));
    });
    await page.goto(`/members/${id}/exams`);
    await expect(page.locator('[data-serie="HEMOGLOBINA|g/dl"]')).toContainText('Valor por corregir');
    await expect(page.getByRole('button', { name: 'Registrar examen' })).toHaveCount(0);
    await expect(page.locator('[data-serie="HEMOGLOBINA|g/dl"]').getByRole('button', { name: /Corregir/i })).toHaveCount(0);

    await page.getByRole('button', { name: /Hemograma Ficticio Corrupto/ }).click();
    const detalleLector = page.locator('dialog[open]');
    await expect(detalleLector).toContainText('Valor por corregir');
    await expect(detalleLector.getByRole('button', { name: /Corregir|Editar|Dar de baja/i })).toHaveCount(0);
    await detalleLector.getByRole('button', { name: 'Cerrar Resultados' }).click();

    // Restaurar rol TITULAR (`FAMILY_ADMIN`) para corregir manualmente el valor
    await page.evaluate(() => {
      const clave = 'pate-salud-state:demo';
      const estado = JSON.parse(localStorage.getItem(clave) ?? '{}');
      estado.simulatedRole = null;
      localStorage.setItem(clave, JSON.stringify(estado));
    });
    await page.goto(`/members/${id}/exams`);

    const serieHb = page.locator('[data-serie="HEMOGLOBINA|g/dl"]');
    await expect(serieHb).toContainText('Valor por corregir');
    await serieHb.getByRole('button', { name: /Corregir Hemoglobina/i }).click();

    const modalCorreccion = page.locator('dialog[open]');
    await expect(modalCorreccion).toContainText('14/04');
    await modalCorreccion.getByLabel('Valor corregido').fill('14,4');
    await modalCorreccion.getByRole('button', { name: 'Guardar corrección' }).click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);

    await expect(serieHb).toContainText('14,4');
    await expect(serieHb).toContainText('Normal');
    await expect(serieHb).not.toContainText('Valor por corregir');

    // Verificar persistencia normalizada (`14.4` y `CORREGIDO`)
    const guardado = await page.evaluate(() => {
      const e = JSON.parse(localStorage.getItem('pate-salud-state:demo') ?? '{}');
      return (e.examResults?.['exam-corrupto-e2e'] ?? [])[0];
    });
    expect(guardado.value).toBe('14.4');
    expect(guardado.extractionConfidence).toBe('CORREGIDO');
    expect(String(guardado.verifiedBy)).toMatch(/^REVISION_HUMANA:/);
  });

  test('3. Nota médica relevante en ficha del familiar: conserva nota manual, topa en 4, enlaza a ?examen= y limpia al normalizar', async ({ page }) => {
    const id = await primerFamiliarDemo(page);

    // Sembrar nota manual + 6 analitos alterados vigentes (4 críticos + 2 PRECAUCION) + 1 corrupto + 1 SIN_RANGO
    await page.evaluate((memberId) => {
      const clave = 'pate-salud-state:demo';
      const estado = JSON.parse(localStorage.getItem(clave) ?? '{}');
      estado.members = (estado.members ?? []).map((m: { id: string }) =>
        m.id === memberId ? { ...m, notes: 'Alergia medicamentosa ficticia: sulfamidas.' } : m,
      );
      estado.exams = [
        {
          id: 'ex-antiguo-1',
          memberId,
          examName: 'Panel antiguo ficticio',
          orderedDate: '2025-02-01',
          performedDate: '2025-02-01',
          laboratory: 'Lab Norte',
          status: 'COMPLETED',
          documentIds: [],
        },
        {
          id: 'ex-reciente-2',
          memberId,
          examName: 'Panel metabólico reciente',
          orderedDate: '2026-07-15',
          performedDate: '2026-07-15',
          laboratory: 'Lab Norte',
          status: 'COMPLETED',
          documentIds: [],
        },
      ];
      estado.examResults = {
        'ex-antiguo-1': [
          {
            id: 'r-ant-crea',
            examId: 'ex-antiguo-1',
            parameterName: 'Creatinina',
            value: '1.8',
            unit: 'mg/dL',
            referenceRange: '0.6 - 1.2',
            isAbnormal: true,
            recordedAt: '2025-02-01T10:00:00Z',
            verifiedBy: 'REVISION_HUMANA:2025-02-01',
          },
          {
            id: 'r-ant-vitd',
            examId: 'ex-antiguo-1',
            parameterName: 'Vitamina D',
            value: '24',
            unit: 'ng/mL',
            referenceRange: '<= 20: Deficiencia [ALTERADO] | 21 - 29: Insuficiencia [PRECAUCION] | >= 30: Nivel recomendado [NORMAL]',
            isAbnormal: true,
            recordedAt: '2025-02-01T10:00:00Z',
            verifiedBy: 'REVISION_HUMANA:2025-02-01',
          },
        ],
        'ex-reciente-2': [
          {
            id: 'r-rec-glu',
            examId: 'ex-reciente-2',
            parameterName: 'Glucosa',
            value: '132',
            unit: 'mg/dL',
            referenceRange: '70 - 100',
            isAbnormal: true,
            recordedAt: '2026-07-15T10:00:00Z',
            verifiedBy: 'REVISION_HUMANA:2026-07-15',
          },
          {
            id: 'r-rec-col',
            examId: 'ex-reciente-2',
            parameterName: 'Colesterol total',
            value: '235',
            unit: 'mg/dL',
            referenceRange: '< 200',
            isAbnormal: true,
            recordedAt: '2026-07-15T10:00:00Z',
            verifiedBy: 'REVISION_HUMANA:2026-07-15',
          },
          {
            id: 'r-rec-tg',
            examId: 'ex-reciente-2',
            parameterName: 'Triglicéridos',
            value: '220',
            unit: 'mg/dL',
            referenceRange: '< 150',
            isAbnormal: true,
            recordedAt: '2026-07-15T10:00:00Z',
            verifiedBy: 'REVISION_HUMANA:2026-07-15',
          },
          {
            id: 'r-rec-hba1c',
            examId: 'ex-reciente-2',
            parameterName: 'HbA1c',
            value: '6.0',
            unit: '%',
            referenceRange: '< 5.7: Normal [NORMAL] | 5.7 - 6.4: Pre-diabetes [PRECAUCION] | >= 6.5: Alto [ALTERADO]',
            isAbnormal: true,
            recordedAt: '2026-07-15T10:00:00Z',
            verifiedBy: 'REVISION_HUMANA:2026-07-15',
          },
          // Corrupto y sin rango no deben ensuciar la nota médica relevante
          {
            id: 'r-rec-corr',
            examId: 'ex-reciente-2',
            parameterName: 'Hemoglobina',
            value: '2026-04-14T05:00:00.000Z',
            unit: 'g/dL',
            referenceRange: '12 - 16',
            isAbnormal: true,
            recordedAt: '2026-07-15T10:00:00Z',
            verifiedBy: 'REVISION_HUMANA:2026-07-15',
          },
          {
            id: 'r-rec-sin',
            examId: 'ex-reciente-2',
            parameterName: 'Observación cualitativa',
            value: 'Positivo',
            unit: '',
            referenceRange: '',
            isAbnormal: true,
            recordedAt: '2026-07-15T10:00:00Z',
            verifiedBy: 'REVISION_HUMANA:2026-07-15',
          },
        ],
      };
      localStorage.setItem(clave, JSON.stringify(estado));
    }, id);

    await page.goto(`/members/${id}`);
    const seccionNota = page.locator('section', { has: page.getByRole('heading', { name: 'Nota médica relevante' }) });
    await expect(seccionNota).toBeVisible();
    await expect(seccionNota).toContainText('Alergia medicamentosa ficticia: sulfamidas.');

    const listaHallazgos = seccionNota.getByRole('list', { name: 'Resultados recientes fuera de referencia' });
    await expect(listaHallazgos.getByRole('listitem')).toHaveCount(4);
    await expect(seccionNota.getByRole('link', { name: 'Ver los 6 resultados alterados en Exámenes Clínicos' })).toBeVisible();
    // No aparecen el corrupto ni el SIN_RANGO ni los 2 de PRECAUCION que quedaron detrás de los 4 críticos
    await expect(seccionNota).not.toContainText('2026-04-14T05:00:00.000Z');
    await expect(seccionNota).not.toContainText('Observación cualitativa');

    await esperarZeroViolacionesAxe(page, 'Nota médica relevante con hallazgos alterados');

    // Clic en el hallazgo de Glucosa abre `/members/${id}/exams?examen=ex-reciente-2` con el modal abierto
    await listaHallazgos.getByRole('link', { name: /Glucosa/i }).click();
    await page.waitForURL(`**/members/${id}/exams?examen=ex-reciente-2`);
    const detalleAuto = page.locator('dialog[open]');
    await expect(detalleAuto).toContainText('Panel metabólico reciente');

    // Normalizar Glucosa de 132 -> 90 y volver a la ficha del familiar para comprobar que desaparece
    await detalleAuto.getByRole('button', { name: 'Editar resultado Glucosa' }).click();
    const editModal = page.locator('dialog[open]');
    await editModal.getByLabel('Valor corregido').fill('90');
    await editModal.getByRole('button', { name: 'Guardar corrección' }).click();
    await page.getByRole('button', { name: 'Cerrar Resultados' }).click();

    await page.goto(`/members/${id}`);
    const seccionTras = page.locator('section', { has: page.getByRole('heading', { name: 'Nota médica relevante' }) });
    await expect(seccionTras).toContainText('Alergia medicamentosa ficticia: sulfamidas.');
    await expect(seccionTras).not.toContainText('Glucosa');
    await expect(seccionTras).toContainText('Pre-diabetes');
    await expect(seccionTras.getByRole('link', { name: 'Ver los 5 resultados alterados en Exámenes Clínicos' })).toBeVisible();
  });
});
