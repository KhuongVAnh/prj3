import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import vi from './locales/vi/translation.json';
import en from './locales/en/translation.json';

export const LANGUAGE_STORAGE_KEY = 'omnicam_language';
export type AppLanguage = 'vi' | 'en';

export function normalizeLanguage(value: string | null | undefined): AppLanguage {
  return value === 'en' ? 'en' : 'vi';
}

export function getStoredLanguage(): AppLanguage {
  try {
    return normalizeLanguage(localStorage.getItem(LANGUAGE_STORAGE_KEY));
  } catch {
    return 'vi';
  }
}

function applyDocumentLanguage(lng: AppLanguage) {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = lng;
  document.title = i18n.t('meta.title');
}

void i18n.use(initReactI18next).init({
  resources: {
    vi: { translation: vi },
    en: { translation: en }
  },
  lng: typeof window === 'undefined' ? 'vi' : getStoredLanguage(),
  fallbackLng: 'vi',
  interpolation: { escapeValue: false },
  returnNull: false
});

applyDocumentLanguage(normalizeLanguage(i18n.language));

i18n.on('languageChanged', lng => {
  applyDocumentLanguage(normalizeLanguage(lng));
});

export async function setAppLanguage(lng: AppLanguage) {
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, lng);
  } catch {
    // Ignore storage failures; the in-memory language still switches immediately.
  }
  await i18n.changeLanguage(lng);
}

export default i18n;
