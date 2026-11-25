'use client';

import React, { useState, useEffect } from 'react';
import EstadoError from '@/components/ui/EstadoError';
import EstadoCarga from '@/components/ui/EstadoCarga';
import Link from 'next/link';
import { useRouter, useParams } from 'next/navigation';
import { useApp } from '@/context/AppContext';
import { ArrowLeft, Save, ShieldAlert, Camera, Trash2 } from 'lucide-react';
import { Relationship, BloodType, MemberDocumentType } from '@/domain/models';

export default function EditMemberPage() {
  const router = useRouter();
  const params = useParams();
  const id = params.id as string;
  const { user, members, updateMember, uploadMemberAvatar, deleteMemberAvatar, isLoading, capacidades } = useApp();

  const [fullName, setFullName] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [relationship, setRelationship] = useState<Relationship>('CHILD');
  const [bloodType, setBloodType] = useState<BloodType | ''>('');
  const [notes, setNotes] = useState('');
  const [email, setEmail] = useState('');
  const [documentType, setDocumentType] = useState<MemberDocumentType>('CC');
  const [documentNumber, setDocumentNumber] = useState('');
  const [isInitialized, setIsInitialized] = useState(false);

  // Avatar states
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [avatarPath, setAvatarPath] = useState<string | null>(null);
  const [isAvatarDeleted, setIsAvatarDeleted] = useState(false);
  
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isLoading && !user) {
      router.replace('/login');
    }
  }, [user, isLoading, router]);

  const member = members.find(m => m.id === id);

  useEffect(() => {
    if (member && !isInitialized) {
      setFullName(member.fullName);
      setBirthDate(member.birthDate);
      setRelationship(member.relationship);
      setBloodType(member.bloodType || '');
      setNotes(member.notes || '');
      setEmail(member.email || '');
      if (member.documentType) {
        setDocumentType(member.documentType);
      }
      if (member.documentNumber) {
        setDocumentNumber(member.documentNumber);
      }
      
      setAvatarUrl(member.avatarUrl || null);
      setAvatarPath(member.avatarPath || null);
      setAvatarPreview(member.avatarUrl || null);
      setIsInitialized(true);
    }
  }, [member, isInitialized]);

  // Sugerir tipo de documento según la fecha de nacimiento (solo si se altera activamente tras inicializar)
  useEffect(() => {
    if (!isInitialized || !birthDate) return;
    const today = new Date();
    const birth = new Date(birthDate);
    let age = today.getFullYear() - birth.getFullYear();
    const m = today.getMonth() - birth.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) {
      age--;
    }
    
    if (age < 18) {
      setDocumentType('TI');
    } else {
      setDocumentType('CC');
    }
  }, [birthDate, isInitialized]);

  if (isLoading || !user) {
    return (
      <EstadoCarga mensaje="Cargando tu expediente…" />
    );
  }

  if (!member) {
    return (
      <EstadoError
        variante="bloque"
        titulo="Miembro no encontrado"
        mensaje="Tu expediente se abrió correctamente, pero no hay ningún familiar con ese identificador. Puede que se haya eliminado, o que el enlace esté mal."
        accionSecundaria={{ etiqueta: 'Volver a la lista de familiares', href: '/members' }}
      />
    );
  }

  if (!capacidades.puedeEscribirClinico) {
    return (
      <EstadoError
        variante="bloque"
        titulo="Modo consulta (solo lectura)"
        mensaje="Tu acceso actual permite consultar el expediente pero no modificar los datos del perfil."
        accionSecundaria={{ etiqueta: 'Volver a la ficha', href: `/members/${id}` }}
      />
    );
  }

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      setError('El archivo seleccionado debe ser una imagen.');
      return;
    }

    const MAX_SIZE = 2 * 1024 * 1024; // 2MB
    if (file.size > MAX_SIZE) {
      setError('El archivo seleccionado supera el límite de 2MB.');
      return;
    }

    setError(null);
    setAvatarFile(file);
    setAvatarPreview(URL.createObjectURL(file));
    setIsAvatarDeleted(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!fullName.trim()) {
      setError('El nombre completo es obligatorio');
      return;
    }

    if (!birthDate) {
      setError('La fecha de nacimiento es obligatoria');
      return;
    }

    if (!documentNumber.trim()) {
      setError('El número de documento es obligatorio');
      return;
    }

    // Validar duplicados de documento en miembros activos/inactivos, excluyendo el actual
    const normalizedDocNumber = documentNumber.trim();
    const duplicateExists = members.some(
      (m) =>
        m.id !== id &&
        m.status !== 'DELETED' &&
        m.documentNumber?.trim().toLowerCase() === normalizedDocNumber.toLowerCase()
    );

    if (duplicateExists) {
      setError('El número de documento ya está registrado para otro miembro familiar');
      return;
    }

    let finalUrl = avatarUrl;
    let finalPath = avatarPath;

    if (isAvatarDeleted) {
      if (avatarPath) {
        try {
          await deleteMemberAvatar(avatarPath);
        } catch (err: any) {
          console.warn('Failed to delete avatar:', err);
        }
      }
      finalUrl = null;
      finalPath = null;
    } else if (avatarFile) {
      try {
        const uploadResult = await uploadMemberAvatar(id, avatarFile, avatarPath);
        finalUrl = uploadResult.url;
        finalPath = uploadResult.path;
      } catch (err: any) {
        setError(err.message || 'Error al subir la imagen de perfil');
        return;
      }
    }

    updateMember(id, {
      fullName,
      birthDate,
      relationship,
      bloodType: bloodType === '' ? null : bloodType,
      notes: notes.trim() || null,
      email: email.trim() || null,
      documentType,
      documentNumber: normalizedDocNumber,
      avatarUrl: finalUrl,
      avatarPath: finalPath
    });

    router.replace(`/members/${id}`);
  };

  return (
    <div className="flex flex-col gap-6 pb-12">
      
      {/* Navigation Header */}
      <section className="flex justify-between items-center">
        <Link 
          href={`/members/${id}`} 
          className="flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-slate-800 transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Cancelar</span>
        </Link>
        <h2 className="text-sm font-black text-slate-800 tracking-wide uppercase">Editar Familiar</h2>
      </section>

      {/* Form Card */}
      <form onSubmit={handleSubmit} className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm flex flex-col gap-5">
        
        {/* Error notification */}
        {error && (
          <div className="flex gap-2.5 p-3.5 bg-rose-50 border border-rose-100 rounded-xl text-xs text-rose-700 font-semibold items-center">
            <ShieldAlert className="h-4.5 w-4.5" />
            <span>{error}</span>
          </div>
        )}

        {/* Foto de Perfil */}
        <div className="flex flex-col items-center gap-3 py-2 border-b border-slate-100">
          <label className="text-xs font-extrabold text-slate-700 self-start">Foto de Perfil</label>
          <div className="relative h-20 w-20 rounded-full bg-teal-600/10 border border-slate-200 overflow-hidden flex items-center justify-center font-black text-2xl text-teal-700 shadow-inner group">
            {avatarPreview ? (
              <img 
                src={avatarPreview} 
                alt="Vista previa" 
                className="h-full w-full object-cover" 
              />
            ) : (
              fullName ? fullName.substring(0, 2).toUpperCase() : '?'
            )}
            <label className="absolute inset-0 bg-black/40 text-white opacity-0 hover:opacity-100 flex flex-col items-center justify-center cursor-pointer transition-opacity duration-200">
              <Camera className="h-5 w-5 mb-0.5" />
              <span className="text-xs font-bold">Cambiar</span>
              <input 
                type="file" 
                accept="image/*" 
                onChange={handleFileChange} 
                className="hidden" 
              />
            </label>
          </div>
          <div className="flex gap-2 text-[10px] font-bold">
            <label className="cursor-pointer text-teal-700 hover:text-teal-800 bg-teal-50 px-3 py-1.5 rounded-lg border border-teal-100 transition-colors">
              Subir imagen
              <input 
                type="file" 
                accept="image/*" 
                onChange={handleFileChange} 
                className="hidden" 
              />
            </label>
            {(avatarPreview || avatarUrl) && (
              <button 
                type="button" 
                onClick={() => {
                  setAvatarFile(null);
                  setAvatarPreview(null);
                  setIsAvatarDeleted(true);
                }} 
                className="text-rose-700 hover:text-rose-700 bg-rose-50 px-3 py-1.5 rounded-lg border border-rose-100 flex items-center gap-1 transition-colors"
              >
                <Trash2 className="h-3 w-3" />
                Eliminar
              </button>
            )}
          </div>
          <span className="text-[10px] text-slate-500 font-semibold leading-none">Formatos soportados: JPG, PNG · Máximo 2MB</span>
        </div>

        {/* Full Name */}
        <div className="flex flex-col gap-2">
          <label htmlFor="editar-nombre-completo" className="text-xs font-extrabold text-slate-700">Nombre Completo</label>
          <input
            id="editar-nombre-completo"
            type="text"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Ej. Juan Pérez"
            className="h-12 px-4.5 bg-white border border-slate-200 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/10 hover:bg-slate-50 rounded-xl text-sm font-semibold text-slate-900 placeholder:text-slate-400 outline-none transition-all duration-200"
          />
        </div>

        {/* Birth Date */}
        <div className="flex flex-col gap-2">
          <label htmlFor="editar-fecha-de-nacimiento" className="text-xs font-extrabold text-slate-700">Fecha de Nacimiento</label>
          <input
            id="editar-fecha-de-nacimiento"
            type="date"
            value={birthDate}
            onChange={(e) => setBirthDate(e.target.value)}
            className="h-12 px-4.5 bg-white border border-slate-200 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/10 hover:bg-slate-50 rounded-xl text-sm font-semibold text-slate-900 outline-none transition-all duration-200"
          />
        </div>

        {/* Document Type and Document Number */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="flex flex-col gap-2">
            <label htmlFor="editar-tipo-de-documento" className="text-xs font-extrabold text-slate-700">Tipo de Documento</label>
            <select
              id="editar-tipo-de-documento"
              value={documentType}
              onChange={(e) => setDocumentType(e.target.value as any)}
              className="h-12 px-4.5 bg-white border border-slate-200 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/10 hover:bg-slate-50 rounded-xl text-sm font-semibold text-slate-900 outline-none transition-all duration-200"
            >
              <option value="CC">Cédula de Ciudadanía (CC)</option>
              <option value="TI">Tarjeta de Identidad (TI)</option>
              <option value="CE">Cédula de Extranjería (CE)</option>
              <option value="PASSPORT">Pasaporte (PASSPORT)</option>
              <option value="OTHER">Otro (OTHER)</option>
            </select>
          </div>

          <div className="flex flex-col gap-2">
            <label htmlFor="editar-numero-de-documento" className="text-xs font-extrabold text-slate-700">Número de Documento</label>
            <input
              id="editar-numero-de-documento"
              type="text"
              value={documentNumber}
              onChange={(e) => setDocumentNumber(e.target.value)}
              placeholder="Ej. 1020304050"
              className="h-12 px-4.5 bg-white border border-slate-200 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/10 hover:bg-slate-50 rounded-xl text-sm font-semibold text-slate-900 placeholder:text-slate-400 outline-none transition-all duration-200"
            />
          </div>
        </div>

        {/* Grid for selectors */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* Relationship */}
          <div className="flex flex-col gap-2">
            <label htmlFor="editar-parentesco" className="text-xs font-extrabold text-slate-700">Parentesco</label>
            <select
              id="editar-parentesco"
              value={relationship}
              onChange={(e) => setRelationship(e.target.value as Relationship)}
              className="h-12 px-4.5 bg-white border border-slate-200 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/10 hover:bg-slate-50 rounded-xl text-sm font-semibold text-slate-900 outline-none transition-all duration-200"
            >
              <option value="CHILD">Hijo/a</option>
              <option value="SPOUSE">Cónyuge</option>
              <option value="PARENT">Padre/Madre</option>
              <option value="SIBLING">Hermano/a</option>
              <option value="GRANDPARENT">Abuelo/a</option>
              <option value="SELF">Titular</option>
              <option value="OTHER">Otro</option>
            </select>
          </div>

          {/* Blood Type */}
          <div className="flex flex-col gap-2">
            <label htmlFor="editar-grupo-sanguineo" className="text-xs font-extrabold text-slate-700">Grupo Sanguíneo</label>
            <select
              id="editar-grupo-sanguineo"
              value={bloodType}
              onChange={(e) => setBloodType(e.target.value as BloodType | '')}
              className="h-12 px-4.5 bg-white border border-slate-200 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/10 hover:bg-slate-50 rounded-xl text-sm font-semibold text-slate-900 outline-none transition-all duration-200"
            >
              <option value="">No asignado</option>
              <option value="O_POSITIVE">RH O+</option>
              <option value="O_NEGATIVE">RH O-</option>
              <option value="A_POSITIVE">RH A+</option>
              <option value="A_NEGATIVE">RH A-</option>
              <option value="B_POSITIVE">RH B+</option>
              <option value="B_NEGATIVE">RH B-</option>
              <option value="AB_POSITIVE">RH AB+</option>
              <option value="AB_NEGATIVE">RH AB-</option>
            </select>
          </div>
        </div>

        {/* Acceso al Portal Familiar */}
        <hr className="border-slate-100" />
        <h4 className="text-xs font-extrabold text-slate-800 tracking-wide uppercase px-1">Acceso al Portal Familiar</h4>

        {/* Email */}
        <div className="flex flex-col gap-2">
          <label htmlFor="editar-correo-electronico-opcional" className="text-xs font-extrabold text-slate-700">Correo Electrónico (Opcional)</label>
          <input
            id="editar-correo-electronico-opcional"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="correo@ejemplo.com"
            className="h-12 px-4.5 bg-white border border-slate-200 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/10 hover:bg-slate-50 rounded-xl text-sm font-semibold text-slate-900 placeholder:text-slate-400 outline-none transition-all duration-200"
          />
        </div>

        {/* Bloque L · Quién puede entrar lo decide ACCESO en la hoja, no este
            formulario: aquí solo se guarda el correo. La invitación real sale
            de Ajustes ▸ Invitaciones (o del botón de la ficha). */}
        {email.trim() !== '' && (
          <p className="text-[11px] text-slate-600 font-semibold leading-relaxed bg-slate-50 border border-slate-100 rounded-2xl p-3.5">
            Para que entre a la aplicación con este correo, envíale una invitación desde{' '}
            <a href={`/settings?invitar=${encodeURIComponent(id)}#invitaciones`} className="text-teal-800 underline font-extrabold">
              Ajustes ▸ Invitaciones
            </a>
            . Le llegará un enlace por correo; su acceso se ve en la ficha del familiar.
          </p>
        )}

        {/* Notes */}
        <div className="flex flex-col gap-2">
          <label htmlFor="editar-alertas-o-notas-medicas-opcional" className="text-xs font-extrabold text-slate-700">Alertas o Notas Médicas (Opcional)</label>
          <textarea
            id="editar-alertas-o-notas-medicas-opcional"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Alergia a la penicilina, intolerancia a la lactosa, asma activa..."
            className="h-24 p-4 bg-white border border-slate-200 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/10 hover:bg-slate-50 rounded-xl text-sm font-semibold text-slate-900 placeholder:text-slate-400 outline-none resize-none transition-all duration-200"
          />
        </div>

        <button
          type="submit"
          className="flex items-center justify-center gap-2 w-full h-13 bg-teal-700 hover:bg-teal-800 active:bg-teal-900 text-white font-extrabold rounded-2xl shadow-md shadow-teal-600/10 active:translate-y-0.5 transition-all duration-200"
        >
          <Save className="h-4.5 w-4.5" />
          <span>Guardar Cambios</span>
        </button>

      </form>

    </div>
  );
}
