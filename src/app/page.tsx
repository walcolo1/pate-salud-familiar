'use client';

import { useEffect } from 'react';
import EstadoCarga from '@/components/ui/EstadoCarga';
import { useRouter } from 'next/navigation';
import { useApp } from '@/context/AppContext';
import { hojaDelEnlace } from '@/lib/invitacionEntrante';

export default function Home() {
  const router = useRouter();
  const { user, isLoading } = useApp();

  useEffect(() => {
    if (!isLoading) {
      const hoja =
        typeof window !== 'undefined' ? hojaDelEnlace(window.location.search) : null;
      if (user) {
        router.replace('/dashboard');
      } else if (hoja) {
        // Fase 4 · Reconexión multidispositivo en un solo clic vía `/invitacion?hoja=…`
        router.replace(`/invitacion?hoja=${encodeURIComponent(hoja)}`);
      } else {
        router.replace('/login');
      }
    }
  }, [user, isLoading, router]);

  return (
    <EstadoCarga mensaje="Cargando Paté Salud…" />
  );
}
