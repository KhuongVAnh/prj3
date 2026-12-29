import React, { useEffect, useRef, useState } from 'react';
import { Check, Globe } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { AppLanguage, normalizeLanguage, setAppLanguage } from '../i18n';

interface LanguageSwitcherProps {
  compact?: boolean;
}

export const LanguageSwitcher: React.FC<LanguageSwitcherProps> = ({ compact = false }) => {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const current = normalizeLanguage(i18n.language);

  useEffect(() => {
    if (!open) return;
    const handlePointer = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handlePointer);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointer);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const choose = async (lng: AppLanguage) => {
    await setAppLanguage(lng);
    setOpen(false);
  };

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen(prev => !prev)}
        title={t('language.switch')}
        aria-label={t('language.switch')}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-surface-subtle hover:bg-surface-muted border border-line-subtle text-xs font-medium text-ink-primary transition-colors"
      >
        <Globe className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
        <span className={compact ? 'hidden sm:inline' : ''}>
          {current === 'en' ? t('language.english') : t('language.vietnamese')}
        </span>
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={t('language.label')}
          className="absolute right-0 mt-1.5 w-44 rounded-xl bg-surface border border-line-subtle shadow-card overflow-hidden z-40 animate-fade-in"
        >
          {([
            { id: 'vi' as const, flag: '🇻🇳', label: t('language.vietnamese') },
            { id: 'en' as const, flag: '🇬🇧', label: t('language.english') }
          ]).map(option => {
            const selected = current === option.id;
            return (
              <button
                key={option.id}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => void choose(option.id)}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-xs transition-colors ${
                  selected
                    ? 'bg-accent-soft text-ink-primary'
                    : 'text-ink-secondary hover:bg-surface-muted hover:text-ink-primary'
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <span aria-hidden="true">{option.flag}</span>
                  <span>{option.label}</span>
                </span>
                {selected && <Check className="w-3.5 h-3.5 text-accent" strokeWidth={2} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
