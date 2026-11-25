'use client';

/**
 * PuertaExpediente — guarda central de carga y de vinculación de grupo (C2 + Fase 3)
 * ════════════════════════════════════════════════════════════════════════════
 *
 * Tras retirar `URL_BACKEND_OFICIAL`, una cuenta autenticada que aún no tenga
 * ningún grupo familiar registrado en `pate:grupos:v2` (y sin
 * `NEXT_PUBLIC_WEBAPP_URL` explícita) o cuya hoja activa haya respondido
 * `ACCESO_DENEGADO` recibe de inmediato `BienvenidaSinAcceso` con los dos
 * caminos accionables: conectar un enlace compartido o crear su propio
 * expediente familiar.
 */

import React from 'react';
import { usePathname } from 'next/navigation';
import { useApp } from '@/context/AppContext';
import EstadoError from '@/components/ui/EstadoError';
import BienvenidaSinAcceso from '@/components/layout/BienvenidaSinAcceso';
import { rutaPermitidaSinAcceso } from '@/lib/altaFamilia';

export default function PuertaExpediente({ children }: { children: React.ReactNode }) {
  const { errorCarga, reintentarCarga, sinAcceso, hojaRegistrada, origenDatos, user } = useApp();
  const ruta = usePathname();

  const requiereBienvenida =
    origenDatos === 'REAL' &&
    Boolean(user) &&
    (!hojaRegistrada || sinAcceso) &&
    !rutaPermitidaSinAcceso(ruta);

  if (requiereBienvenida) {
    return (
      <BienvenidaSinAcceso
        email={user?.email}
        motivo={sinAcceso ? 'SIN_ACCESO' : 'SIN_GRUPO'}
      />
    );
  }

  if (errorCarga) {
    return (
      <EstadoError
        titulo="No se pudo abrir tu expediente"
        mensaje={
          <>
            {errorCarga}{' '}
            Si el problema no se resuelve, puedes restaurar una copia de seguridad desde
            Ajustes ▸ Herramientas avanzadas.
          </>
        }
        onReintentar={reintentarCarga}
        etiquetaReintentar="Volver a intentarlo"
        accionSecundaria={{ etiqueta: 'Ir a Ajustes', href: '/settings' }}
      />
    );
  }

  return <>{children}</>;
}
