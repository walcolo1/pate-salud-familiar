'use client';

/**
 * Editor en sitio de Datos Clínicos Clave (Bloque 1 de Ficha médica).
 * Accesible WCAG 2.1 AA: etiquetas explícitas, alto contraste y chips editables.
 */

import React, { useId, useState } from 'react';
import { Plus, Save, X } from 'lucide-react';
import type { HealthProfile } from '@/domain/models';

export interface EditorDatosClinicosProps {
  perfilInicial?: HealthProfile | null;
  onGuardar: (cambios: Partial<HealthProfile>) => void;
  onCancelar: () => void;
}

const CAMPO =
  'h-11 w-full px-3.5 bg-white border border-slate-300 focus:border-teal-700 focus:ring-2 focus:ring-teal-700/20 rounded-xl text-xs font-semibold text-slate-900 placeholder:text-slate-500 outline-none';

function SeccionChips({
  idBase,
  etiqueta,
  placeholder,
  valores,
  tonoChip,
  onAgregar,
  onQuitar,
}: {
  idBase: string;
  etiqueta: string;
  placeholder: string;
  valores: readonly string[];
  tonoChip: string;
  onAgregar: (item: string) => void;
  onQuitar: (indice: number) => void;
}) {
  const [borrador, setBorrador] = useState('');

  const confirmar = () => {
    const limpio = borrador.trim();
    if (!limpio) return;
    onAgregar(limpio);
    setBorrador('');
  };

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={idBase} className="text-[11px] font-extrabold uppercase text-slate-800">
        {etiqueta}
      </label>
      <div className="flex gap-2">
        <input
          id={idBase}
          type="text"
          value={borrador}
          placeholder={placeholder}
          onChange={(e) => setBorrador(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              confirmar();
            }
          }}
          className={CAMPO}
        />
        <button
          type="button"
          onClick={confirmar}
          disabled={!borrador.trim()}
          className="inline-flex h-11 shrink-0 items-center gap-1 rounded-xl border border-slate-300 bg-slate-50 px-3.5 text-xs font-extrabold text-slate-800 hover:bg-slate-100 disabled:opacity-50"
        >
          <Plus aria-hidden className="h-4 w-4" />
          <span>Agregar</span>
        </button>
      </div>
      {valores.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={`Lista de ${etiqueta}`}>
          {valores.map((item, idx) => (
            <li key={`${item}-${idx}`}>
              <span className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs font-bold ${tonoChip}`}>
                <span>{item}</span>
                <button
                  type="button"
                  onClick={() => onQuitar(idx)}
                  aria-label={`Quitar ${item} de ${etiqueta}`}
                  className="rounded-md p-0.5 hover:bg-black/10"
                >
                  <X aria-hidden className="h-3.5 w-3.5" />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function EditorDatosClinicos({
  perfilInicial,
  onGuardar,
  onCancelar,
}: EditorDatosClinicosProps) {
  const ids = useId();
  const [allergies, setAllergies] = useState<string[]>(() => perfilInicial?.allergies ?? []);
  const [chronicConditions, setChronicConditions] = useState<string[]>(
    () => perfilInicial?.chronicConditions ?? [],
  );
  const [currentMedications, setCurrentMedications] = useState<string[]>(
    () => perfilInicial?.currentMedications ?? [],
  );
  const [insuranceInfo, setInsuranceInfo] = useState(() => perfilInicial?.insuranceInfo ?? '');
  const [primaryDoctor, setPrimaryDoctor] = useState(() => perfilInicial?.primaryDoctor ?? '');
  const [emergencyContact, setEmergencyContact] = useState(
    () => perfilInicial?.emergencyContact ?? '',
  );

  const agregarSinDuplicar = (
    setter: React.Dispatch<React.SetStateAction<string[]>>,
    valor: string,
  ) => {
    setter((prev) =>
      prev.some((x) => x.trim().toLowerCase() === valor.toLowerCase()) ? prev : [...prev, valor],
    );
  };

  const enviar = (e: React.FormEvent) => {
    e.preventDefault();
    onGuardar({
      allergies,
      chronicConditions,
      currentMedications,
      insuranceInfo: insuranceInfo.trim() || null,
      primaryDoctor: primaryDoctor.trim() || null,
      emergencyContact: emergencyContact.trim() || null,
    });
  };

  return (
    <form onSubmit={enviar} className="flex flex-col gap-4">
      <SeccionChips
        idBase={`${ids}-alergias`}
        etiqueta="Alergias conocidas"
        placeholder="Ej. Penicilina, frutos secos"
        valores={allergies}
        tonoChip="border-rose-200 bg-rose-50 text-rose-900"
        onAgregar={(v) => agregarSinDuplicar(setAllergies, v)}
        onQuitar={(idx) => setAllergies((prev) => prev.filter((_, i) => i !== idx))}
      />

      <SeccionChips
        idBase={`${ids}-cronicas`}
        etiqueta="Condiciones crónicas o diagnósticos activos"
        placeholder="Ej. Hipertensión, Asma"
        valores={chronicConditions}
        tonoChip="border-amber-200 bg-amber-50 text-amber-900"
        onAgregar={(v) => agregarSinDuplicar(setChronicConditions, v)}
        onQuitar={(idx) => setChronicConditions((prev) => prev.filter((_, i) => i !== idx))}
      />

      <SeccionChips
        idBase={`${ids}-meds`}
        etiqueta="Medicamentos de rutina (anotados manualmente)"
        placeholder="Ej. Vitamina D 2000 UI/día"
        valores={currentMedications}
        tonoChip="border-teal-200 bg-teal-50 text-teal-900"
        onAgregar={(v) => agregarSinDuplicar(setCurrentMedications, v)}
        onQuitar={(idx) => setCurrentMedications((prev) => prev.filter((_, i) => i !== idx))}
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label htmlFor={`${ids}-eps`} className="text-[11px] font-extrabold uppercase text-slate-800">
            Entidad de salud (EPS / Sanidad)
          </label>
          <input
            id={`${ids}-eps`}
            type="text"
            value={insuranceInfo}
            onChange={(e) => setInsuranceInfo(e.target.value)}
            placeholder="Ej. EPS Salud Ficticia"
            className={CAMPO}
          />
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor={`${ids}-medico`} className="text-[11px] font-extrabold uppercase text-slate-800">
            Médico de cabecera
          </label>
          <input
            id={`${ids}-medico`}
            type="text"
            value={primaryDoctor}
            onChange={(e) => setPrimaryDoctor(e.target.value)}
            placeholder="Ej. Dra. Elena Ficticia"
            className={CAMPO}
          />
        </div>

        <div className="flex flex-col gap-1 sm:col-span-2">
          <label htmlFor={`${ids}-contacto`} className="text-[11px] font-extrabold uppercase text-slate-800">
            Contacto de emergencia
          </label>
          <input
            id={`${ids}-contacto`}
            type="text"
            value={emergencyContact}
            onChange={(e) => setEmergencyContact(e.target.value)}
            placeholder="Ej. Familiar contacto · 300 000 0000"
            className={CAMPO}
          />
        </div>
      </div>

      <div className="flex gap-2.5 pt-1">
        <button
          type="button"
          onClick={onCancelar}
          className="h-11 flex-1 rounded-xl border border-slate-300 text-xs font-extrabold text-slate-800 hover:bg-slate-50"
        >
          Cancelar
        </button>
        <button
          type="submit"
          className="flex h-11 flex-[2] items-center justify-center gap-1.5 rounded-xl bg-teal-700 text-xs font-extrabold text-white hover:bg-teal-800"
        >
          <Save aria-hidden className="h-4 w-4" />
          <span>Guardar datos clínicos</span>
        </button>
      </div>
    </form>
  );
}
