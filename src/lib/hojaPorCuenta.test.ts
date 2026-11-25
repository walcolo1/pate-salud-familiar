import { describe, it, expect } from 'vitest';
import {
  CLAVE_GRUPOS_POR_CUENTA,
  CLAVE_HOJAS_POR_CUENTA,
  activarGrupoDeCuenta,
  actualizarMetadatosGrupo,
  agregarOActivarGrupo,
  esRegistroGruposSano,
  grupoActivoDeCuenta,
  guardarHojaVerificada,
  huellaDeBackendSincrona,
  huellaDeCuentaSincrona,
  listarGruposDeCuenta,
  resolverHoja,
  retirarGrupoDeCuenta,
  sanitizarAliasFamilia,
} from './hojaPorCuenta';
import { CLAVE_SESION_FAMILIAR, type AlmacenSimple } from './invitacionEntrante';

const DEFECTO = 'https://script.google.com/macros/s/AKfy_oficial_familia_1_abcdef/exec';
const NUEVA = 'https://script.google.com/macros/s/AKfy_familia_nueva_2_abcdef/exec';
const OTRA = 'https://script.google.com/macros/s/AKfy_tercera_familia_3_abcd/exec';
const CUENTA_TITULAR = 'sub-cuenta-ficticia-0001';
const CUENTA_INVITADA = 'sub-cuenta-ficticia-0002';

function almacen(datos: Record<string, string> = {}): AlmacenSimple & { datos: Map<string, string> } {
  const m = new Map(Object.entries(datos));
  return {
    datos: m,
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
}

describe('Bloque M2 · cada cuenta, su hoja (compatibilidad base)', () => {
  it('el caso real: ?hoja= antes de entrar, otra cuenta del mismo navegador después', () => {
    const a = almacen();
    // 1 · Se abre «Abrir Paté ya conectado» sin sesión: la hoja queda sin dueño.
    expect(guardarHojaVerificada(a, NUEVA, null)).toBe(true);
    expect(resolverHoja(a, null, DEFECTO)).toEqual({ url: NUEVA, origen: 'sin-dueno' });
    // 2 · Entra la cuenta invitada: la adopta. Ya no ve la hoja por defecto.
    expect(resolverHoja(a, CUENTA_INVITADA, DEFECTO)).toEqual({ url: NUEVA, origen: 'cuenta' });
    // 3 · Entra otra cuenta en el mismo navegador: NO hereda la de la primera.
    expect(resolverHoja(a, CUENTA_TITULAR, DEFECTO)).toEqual({ url: DEFECTO, origen: 'defecto' });
    // 4 · Y la primera cuenta la sigue teniendo al volver.
    expect(resolverHoja(a, CUENTA_INVITADA, DEFECTO).url).toBe(NUEVA);
  });

  it('la dirección por defecto no tapa la hoja de una cuenta', () => {
    const a = almacen();
    guardarHojaVerificada(a, NUEVA, CUENTA_INVITADA);
    expect(resolverHoja(a, CUENTA_INVITADA, DEFECTO).url).toBe(NUEVA);
    expect(resolverHoja(a, CUENTA_TITULAR, DEFECTO).url).toBe(DEFECTO);
  });

  it('una instalación anterior (solo pate:familia:v1) la adopta la primera cuenta que entra', () => {
    const a = almacen({ [CLAVE_SESION_FAMILIAR]: NUEVA });
    expect(resolverHoja(a, CUENTA_TITULAR, DEFECTO).url).toBe(NUEVA);
    expect(resolverHoja(a, CUENTA_INVITADA, DEFECTO).url).toBe(DEFECTO);
    // La clave de siempre sigue ahí (la conserva la purga y la usan otros módulos).
    expect(a.getItem(CLAVE_SESION_FAMILIAR)).toBe(NUEVA);
  });

  it('cambiar de hoja con sesión la cambia solo para esa cuenta', () => {
    const a = almacen();
    guardarHojaVerificada(a, NUEVA, CUENTA_INVITADA);
    guardarHojaVerificada(a, OTRA, CUENTA_TITULAR);
    expect(resolverHoja(a, CUENTA_INVITADA, DEFECTO).url).toBe(NUEVA);
    expect(resolverHoja(a, CUENTA_TITULAR, DEFECTO).url).toBe(OTRA);
  });

  it('nunca guarda la cuenta en claro, y la huella cambia con la sal', () => {
    const a = almacen();
    guardarHojaVerificada(a, NUEVA, CUENTA_INVITADA);
    const crudoV2 = a.getItem(CLAVE_GRUPOS_POR_CUENTA);
    expect(crudoV2).not.toBeNull();
    expect(crudoV2).not.toContain(CUENTA_INVITADA);
    expect(huellaDeCuentaSincrona('s1', CUENTA_INVITADA)).not.toBe(huellaDeCuentaSincrona('s2', CUENTA_INVITADA));
    expect(huellaDeCuentaSincrona('s1', CUENTA_INVITADA)).toMatch(/^[0-9a-f]{28}$/);
    expect(huellaDeBackendSincrona('s1', NUEVA)).toMatch(/^[0-9a-f]{28}$/);
  });

  it('una dirección que no es /exec no se guarda, y un registro corrupto no rompe nada', () => {
    const a = almacen({ [CLAVE_HOJAS_POR_CUENTA]: '{no es json', [CLAVE_GRUPOS_POR_CUENTA]: '{tampoco' });
    expect(guardarHojaVerificada(a, 'https://malo.example/exec', CUENTA_INVITADA)).toBe(false);
    expect(resolverHoja(a, CUENTA_INVITADA, DEFECTO).url).toBe(DEFECTO);
    expect(resolverHoja(null, CUENTA_INVITADA, null)).toEqual({ url: null, origen: null });
  });
});

describe('Fase 3 · registro multi-familia (pate:grupos:v2) y migración idempotente', () => {
  it('migra pate:hojas:v1 a pate:grupos:v2 conservando la sal original y eliminando v1', () => {
    const salV1 = '0123456789abcdef0123456789abcdef';
    const hTitular = huellaDeCuentaSincrona(salV1, CUENTA_TITULAR);
    const hInvitada = huellaDeCuentaSincrona(salV1, CUENTA_INVITADA);
    const a = almacen({
      [CLAVE_HOJAS_POR_CUENTA]: JSON.stringify({
        v: 1,
        sal: salV1,
        cuentas: {
          [hTitular]: DEFECTO,
          [hInvitada]: NUEVA,
        },
        legadoDe: hTitular,
      }),
    });

    const gruposTitular = listarGruposDeCuenta(a, CUENTA_TITULAR);
    expect(gruposTitular).toHaveLength(1);
    expect(gruposTitular[0]).toMatchObject({
      urlBackend: DEFECTO,
      aliasFamilia: 'Mi familia',
      activo: true,
      estado: 'ACTIVO',
    });
    expect(listarGruposDeCuenta(a, CUENTA_INVITADA)[0]?.urlBackend).toBe(NUEVA);
    // La migración es idempotente y retira pate:hojas:v1
    expect(a.getItem(CLAVE_HOJAS_POR_CUENTA)).toBeNull();
    const guardadoV2 = JSON.parse(a.getItem(CLAVE_GRUPOS_POR_CUENTA)!) as { v: number; sal: string };
    expect(guardadoV2.v).toBe(2);
    expect(guardadoV2.sal).toBe(salV1);
    expect(listarGruposDeCuenta(a, CUENTA_TITULAR)).toHaveLength(1);
  });

  it('soporta N grupos por cuenta: agregar, activar, actualizar rol/estado y retirar con aislamiento total', () => {
    const a = almacen();

    const g1 = agregarOActivarGrupo(a, CUENTA_TITULAR, {
      urlBackend: DEFECTO,
      aliasFamilia: 'Familia Nuclear',
      rolUltimo: 'TITULAR',
    });
    const g2 = agregarOActivarGrupo(a, CUENTA_TITULAR, {
      urlBackend: NUEVA,
      aliasFamilia: 'Abuelos Maternos',
      rolUltimo: 'CUIDADOR',
    });
    // Otra cuenta en el mismo navegador tiene su propio grupo independiente
    agregarOActivarGrupo(a, CUENTA_INVITADA, {
      urlBackend: OTRA,
      aliasFamilia: 'Hogar Propio',
      rolUltimo: 'MIEMBRO',
    });

    expect(g1?.idGrupo).not.toBe(g2?.idGrupo);
    expect(listarGruposDeCuenta(a, CUENTA_TITULAR)).toHaveLength(2);
    // El último agregado queda activo
    expect(grupoActivoDeCuenta(a, CUENTA_TITULAR)?.urlBackend).toBe(NUEVA);
    expect(resolverHoja(a, CUENTA_TITULAR, null)).toEqual({ url: NUEVA, origen: 'cuenta' });

    // Alternar de vuelta al grupo 1
    expect(activarGrupoDeCuenta(a, CUENTA_TITULAR, g1!.idGrupo)?.urlBackend).toBe(DEFECTO);
    expect(grupoActivoDeCuenta(a, CUENTA_TITULAR)?.urlBackend).toBe(DEFECTO);
    expect(listarGruposDeCuenta(a, CUENTA_TITULAR).filter((g) => g.activo)).toHaveLength(1);

    // Marcar estado REVOCADO en el grupo 2 sin afectar a la otra cuenta
    const marcado = actualizarMetadatosGrupo(a, CUENTA_TITULAR, g2!.idGrupo, {
      estado: 'REVOCADO',
      rolUltimo: 'LECTOR',
    });
    expect(marcado?.estado).toBe('REVOCADO');
    expect(marcado?.rolUltimo).toBe('LECTOR');
    expect(grupoActivoDeCuenta(a, CUENTA_INVITADA)?.urlBackend).toBe(OTRA);

    // Retirar el grupo activo (g1) activa automáticamente el restante (g2)
    expect(retirarGrupoDeCuenta(a, CUENTA_TITULAR, g1!.idGrupo)).toBe(true);
    const restantes = listarGruposDeCuenta(a, CUENTA_TITULAR);
    expect(restantes).toHaveLength(1);
    expect(restantes[0].idGrupo).toBe(g2!.idGrupo);
    expect(restantes[0].activo).toBe(true);
  });

  it('impide guardar correos en aliasFamilia y rechaza registros contaminados en esRegistroGruposSano', () => {
    expect(sanitizarAliasFamilia('persona@example.invalid', 1)).toBe('Mi familia');
    expect(sanitizarAliasFamilia('persona@example.invalid', 2)).toBe('Familia 2');
    expect(sanitizarAliasFamilia('  Padres  ', 2)).toBe('Padres');

    const a = almacen();
    agregarOActivarGrupo(a, CUENTA_TITULAR, {
      urlBackend: DEFECTO,
      aliasFamilia: 'intento@example.invalid',
    });
    const crudo = a.getItem(CLAVE_GRUPOS_POR_CUENTA)!;
    expect(crudo).not.toContain('@');
    expect(esRegistroGruposSano(crudo)).toBe(true);
    expect(esRegistroGruposSano(crudo.replace('Mi familia', 'infiltrado@example.invalid'))).toBe(false);
  });
});
