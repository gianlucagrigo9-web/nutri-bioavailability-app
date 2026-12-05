'use client';

// lib/i18n/LanguageProvider.tsx
//
// Lingua dell'interfaccia (2026-12-05). Oggi esiste solo il meccanismo: i testi
// dei pulsanti "i" (lib/glossary.ts) sono gia' in italiano e inglese e leggono
// la lingua da qui. Il selettore di lingua NON e' visibile: viene attivato
// (LANGUAGE_SWITCH_ENABLED) quando tutta l'app sara' tradotta, per non
// mostrare un'app a meta' tra due lingue.

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Lang } from '@/lib/glossary';

export const LANGUAGE_SWITCH_ENABLED = false;
const STORAGE_KEY = 'nutri-lang';

interface LanguageContextValue {
  lang: Lang;
  setLang: (lang: Lang) => void;
}

const LanguageContext = createContext<LanguageContextValue>({ lang: 'it', setLang: () => {} });

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>('it');

  // Lettura della lingua salvata, solo se il selettore e' attivo. localStorage
  // puo' mancare o lanciare errori (navigazione privata): in quel caso resta
  // l'italiano.
  useEffect(() => {
    if (!LANGUAGE_SWITCH_ENABLED) return;
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === 'it' || saved === 'en') setLangState(saved);
    } catch {
      /* resta 'it' */
    }
  }, []);

  const value = useMemo<LanguageContextValue>(
    () => ({
      lang,
      setLang: (next) => {
        setLangState(next);
        try {
          window.localStorage.setItem(STORAGE_KEY, next);
        } catch {
          /* la preferenza vale solo per questa sessione */
        }
      },
    }),
    [lang]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): LanguageContextValue {
  return useContext(LanguageContext);
}
