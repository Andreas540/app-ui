import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import i18n from '../i18n/config';
import { useAuth } from './AuthContext';
import { API_BASE } from '../lib/apiBase'
import { BRANCH_VIEW_EVENT, getSingleViewedBranch } from '../lib/branchView'

// Apply stored language before first render so i18n never starts in the wrong locale
;(() => {
  try {
    const u = JSON.parse(localStorage.getItem('userData') || 'null')
    const lang = u?.preferred_language || u?.tenant_default_language
    if (lang && lang !== 'en') i18n.changeLanguage(lang)
  } catch {}
})()

interface LocaleContextType {
  language: string;
  locale: string;
  currency: string;
  timezone: string;
  setLanguage: (lang: string) => void;
  setCurrency: (currency: string) => void;
  setTimezone: (timezone: string) => void;
  availableLanguages: string[];
  formatCurrency: (amount: number) => string;
}

const LocaleContext = createContext<LocaleContextType | undefined>(undefined);

const LANGUAGE_TO_LOCALE: Record<string, string> = {
  en: 'en-US',
  sv: 'sv-SE',
  es: 'es-419',
};

function getStoredUser() {
  try { return JSON.parse(localStorage.getItem('userData') || 'null') } catch { return null }
}

// The user's own timezone, else the one branch in view's (branch selector), else
// the account's. Several branches in view use the account's, as the server does
// (utils/scope.mjs tzInView).
function resolveTimezone(u: any): string {
  return u?.preferred_timezone ?? getSingleViewedBranch()?.timezone ?? u?.tenant_default_timezone ?? 'UTC'
}

export function LocaleProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();

  const [language, setLanguageState] = useState<string>(() => {
    const u = getStoredUser()
    return u?.preferred_language || u?.tenant_default_language || 'en'
  });
  const [locale, setLocaleState] = useState<string>(() => {
    const u = getStoredUser()
    const lang = u?.preferred_language || u?.tenant_default_language || 'en'
    return LANGUAGE_TO_LOCALE[lang] || 'en-US'
  });
  const [currency, setCurrencyState] = useState<string>(() => {
    const u = getStoredUser()
    return u?.preferred_currency ?? u?.tenant_default_currency ?? 'USD'
  });
  const [timezone, setTimezoneState] = useState<string>(() => resolveTimezone(getStoredUser()));

  // Load tenant/user preferences on mount or when user changes
  useEffect(() => {
    if (user) {
      const lang = user.preferred_language || user.tenant_default_language || 'en';
      const loc = LANGUAGE_TO_LOCALE[lang] || 'en-US';
      const curr = user.preferred_currency ?? user.tenant_default_currency ?? 'USD';
      const tz = resolveTimezone(user);

      setLanguageState(lang);
      setLocaleState(loc);
      setCurrencyState(curr);
      setTimezoneState(tz);
      i18n.changeLanguage(lang);
      document.documentElement.lang = lang;
    }
  }, [user]);

  // A new branch selection changes the timezone without a reload.
  useEffect(() => {
    const sync = () => setTimezoneState(resolveTimezone(getStoredUser()))
    window.addEventListener(BRANCH_VIEW_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(BRANCH_VIEW_EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])

  async function saveUserGeo(fields: { language?: string; currency?: string; timezone?: string }) {
    try {
      const token = localStorage.getItem('authToken');
      const activeTenantId = localStorage.getItem('activeTenantId');
      if (!token || !user?.id) return;
      const base = API_BASE;
      await fetch(`${base}/api/tenant-admin`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          ...(activeTenantId ? { 'X-Active-Tenant': activeTenantId } : {}),
        },
        body: JSON.stringify({ action: 'updateUserGeo', userId: user.id, ...fields }),
      });
    } catch (e) {
      console.error('Failed to save geo preferences:', e);
    }
  }

  const setLanguage = (lang: string) => {
    setLanguageState(lang);
    i18n.changeLanguage(lang);
    document.documentElement.lang = lang;
    const loc = LANGUAGE_TO_LOCALE[lang] || 'en-US';
    setLocaleState(loc);
    saveUserGeo({ language: lang });
  };

  const setCurrency = (curr: string) => {
    setCurrencyState(curr);
    saveUserGeo({ currency: curr });
  };

  const setTimezone = (tz: string) => {
    setTimezoneState(tz);
    saveUserGeo({ timezone: tz });
  };

  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: currency,
    }).format(amount);
  };

  const availableLanguages = user?.tenant_available_languages || ['en', 'sv', 'es'];

  return (
    <LocaleContext.Provider
      value={{
        language,
        locale,
        currency,
        timezone,
        setLanguage,
        setCurrency,
        setTimezone,
        availableLanguages,
        formatCurrency,
      }}
    >
      {children}
    </LocaleContext.Provider>
  );
}

export const useLocale = () => {
  const context = useContext(LocaleContext);
  if (!context) {
    throw new Error('useLocale must be used within LocaleProvider');
  }
  return context;
};
