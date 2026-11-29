import { useState, useEffect } from 'react';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';

export interface ProfileSettings {
  name: string;
  title: string;
  coachTitle: string;
  photoUrl: string;
  bio: string;
  quote: string;
  experienceYears: number;
  logoUrl?: string;
}

const removeUnwantedProfileLabel = (value: unknown): string =>
  String(value ?? '')
    .replace(/\s*\[\s*TERAPEUTA\s+CERTIFICADO\s*\]\s*/gi, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

const DEFAULT_PROFILE: ProfileSettings = {
  name: "DEUWY Robert Terán Medina",
  title: "Ingeniero de Producción | Sistemas de Gestión y Mejora Continua",
  coachTitle: "Calidad, procesos y transformación digital",
  photoUrl: "",
  bio: "Profesional de Ingeniería de Producción con aproximadamente 30 años de experiencia internacional en entornos industriales y de servicios. Trayectoria en calidad, producción, compras, gestión comercial, auditorías y desarrollo de soluciones digitales. Experiencia documentada en General Motors, Aister SL, Aproinca Group, Rototech y otras organizaciones. Enfoque en sistemas de gestión ISO, Lean Manufacturing, Kaizen, Value Stream Mapping, Six Sigma, 8D y Just-in-Time.",
  quote: "Integro gestión de calidad, mejora continua y soluciones digitales para fortalecer operaciones y apoyar decisiones basadas en evidencia.",
  experienceYears: 30,
  logoUrl: ""
};

const sanitizeProfile = (profile: ProfileSettings): ProfileSettings => {
  const merged = { ...DEFAULT_PROFILE, ...profile };
  const profileText = [merged.title, merged.coachTitle, merged.bio, merged.quote].join(" ");
  const containsUnverifiedClaims = /economista|economist|economics|economia|ibm\s*2025|irca|psicopedagog|psychopedagog|bem-estar laboral|organizational emotional intelligence|inteligencia emocional organizacional/i.test(profileText);
  const usesStockPortrait = /images\.unsplash\.com\/photo-1560250097-0b93528c311a/i.test(merged.photoUrl);
  return {
    ...merged,
    name: "DEUWY Robert Terán Medina",
    title: containsUnverifiedClaims ? DEFAULT_PROFILE.title : removeUnwantedProfileLabel(merged.title),
    coachTitle: containsUnverifiedClaims ? DEFAULT_PROFILE.coachTitle : removeUnwantedProfileLabel(merged.coachTitle),
    bio: containsUnverifiedClaims ? DEFAULT_PROFILE.bio : removeUnwantedProfileLabel(merged.bio),
    quote: containsUnverifiedClaims ? DEFAULT_PROFILE.quote : removeUnwantedProfileLabel(merged.quote),
    photoUrl: usesStockPortrait ? "" : merged.photoUrl
  };
};

export function useProfileSettings() {
  const [profile, setProfile] = useState<ProfileSettings>(() => {
    try {
      const saved = localStorage.getItem('coachiso_profile_settings');
      if (saved) {
        return sanitizeProfile({ ...DEFAULT_PROFILE, ...JSON.parse(saved) });
      }
    } catch (e) {
      console.warn("Error leyendo perfil de localStorage:", e);
    }
    return DEFAULT_PROFILE;
  });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const handleSync = () => {
      try {
        const saved = localStorage.getItem('coachiso_profile_settings');
        if (saved) {
          setProfile(sanitizeProfile({ ...DEFAULT_PROFILE, ...JSON.parse(saved) }));
        }
      } catch (err) {
        console.warn("Error sincronizando perfil local:", err);
      }
    };

    window.addEventListener('profile-updated' as any, handleSync);
    window.addEventListener('storage', handleSync);

    const unsub = onSnapshot(doc(db, 'settings', 'profile'), (snap) => {
      if (snap.exists()) {
        const data = snap.data() as ProfileSettings;
        const merged = sanitizeProfile({ ...DEFAULT_PROFILE, ...data });
        setProfile(merged);
        try {
          localStorage.setItem('coachiso_profile_settings', JSON.stringify(merged));
        } catch (e) {}
      }
      setLoading(false);
    }, (error) => {
      setLoading(false);
      console.warn(
        "👋 [Aviso de Configuración] Perfil de Firebase cargado en modo local/fallback (Falta configurar o desplegar las reglas de Firestore).",
        error
      );
    });

    return () => {
      window.removeEventListener('profile-updated' as any, handleSync);
      window.removeEventListener('storage', handleSync);
      unsub();
    };
  }, []);

  const updateProfile = async (newProfile: ProfileSettings) => {
    const cleanProfile = sanitizeProfile(newProfile);
    setProfile(cleanProfile);
    try {
      localStorage.setItem('coachiso_profile_settings', JSON.stringify(cleanProfile));
    } catch (e) {}
    window.dispatchEvent(new CustomEvent('profile-updated', { detail: cleanProfile }));

    await setDoc(doc(db, 'settings', 'profile'), cleanProfile);
  };

  return { profile, updateProfile, loading };
}

