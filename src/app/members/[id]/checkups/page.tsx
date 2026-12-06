'use client';

/**
 * Redirección no destructiva de `/members/[id]/checkups` hacia
 * `/members/[id]/appts?etapa=por-agendar`.
 * Conserva intactos todos los registros históricos de `CONTROLES`.
 */

import React, { useEffect } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import EstadoCarga from '@/components/ui/EstadoCarga';

export default function CheckupsRedirectPage() {
  const router = useRouter();
  const params = useParams();
  const id = typeof params.id === 'string' ? params.id : '';
  const destino = id ? `/members/${encodeURIComponent(id)}/appts?etapa=por-agendar` : '/members';

  useEffect(() => {
    router.replace(destino);
  }, [router, destino]);

  return (
    <div className="flex flex-col items-center gap-3 pb-12">
      <EstadoCarga mensaje="Redirigiendo a Citas y controles…" />
      <Link
        href={destino}
        className="text-xs font-extrabold text-teal-800 underline hover:text-teal-900"
      >
        Ir a Citas y controles
      </Link>
    </div>
  );
}
