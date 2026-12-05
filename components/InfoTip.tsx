'use client';

// components/InfoTip.tsx
//
// Piccolo pulsante "i" che apre una spiegazione breve (testi in
// lib/glossary.ts). Il riquadro e' posizionato con position:fixed, calcolato
// dal pulsante: cosi' non viene tagliato dai pannelli con scorrimento (la
// colonna dei risultati scorre) e non esce dallo schermo. Si chiude con un
// clic fuori, con Esc, o scorrendo la pagina.

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { getGlossaryEntry, type GlossaryKey } from '@/lib/glossary';
import { useLanguage } from '@/lib/i18n/LanguageProvider';

const POPOVER_WIDTH = 272;
const MARGIN = 8;

export function InfoTip({ term, className = '' }: { term: GlossaryKey; className?: string }) {
  const { lang } = useLanguage();
  const entry = getGlossaryEntry(term, lang);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLSpanElement>(null);
  const id = useId();
  const open = pos !== null;

  const close = useCallback(() => setPos(null), []);

  function toggle(e: React.MouseEvent) {
    e.stopPropagation();
    if (open) {
      close();
      return;
    }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const left = Math.min(Math.max(MARGIN, rect.left + rect.width / 2 - POPOVER_WIDTH / 2), window.innerWidth - POPOVER_WIDTH - MARGIN);
    // Sotto il pulsante; se non c'e' spazio (meno di ~220 px) sopra.
    const below = window.innerHeight - rect.bottom > 220;
    setPos({ left, top: below ? rect.bottom + 8 : Math.max(MARGIN, rect.top - 8 - 200) });
  }

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (buttonRef.current?.contains(t) || popRef.current?.contains(t)) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close();
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open, close]);

  return (
    <span className={`inline-flex align-middle normal-case tracking-normal ${className}`}>
      <button
        ref={buttonRef}
        type="button"
        onClick={toggle}
        aria-label={`${lang === 'en' ? 'Information' : 'Informazioni'}: ${entry.title}`}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        className={`h-4 w-4 shrink-0 rounded-full border text-[10px] leading-none font-semibold flex items-center justify-center transition-colors ${
          open
            ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
            : 'border-stone-300 text-stone-400 hover:border-emerald-400 hover:text-emerald-700'
        }`}
      >
        i
      </button>
      {open && pos && (
        <span
          ref={popRef}
          id={id}
          role="dialog"
          style={{ position: 'fixed', top: pos.top, left: pos.left, width: POPOVER_WIDTH }}
          className="z-50 block rounded-xl border border-stone-200 bg-white p-3 text-left font-normal shadow-lg"
        >
          <span className="block text-xs font-semibold text-stone-900 mb-1">{entry.title}</span>
          <span className="block text-xs leading-relaxed text-stone-600">{entry.text}</span>
        </span>
      )}
    </span>
  );
}
