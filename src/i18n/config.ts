import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import HttpBackend from 'i18next-http-backend';

i18n
  .use(HttpBackend)
  .use(initReactI18next)
  .init({
    fallbackLng: 'en',
    lng: 'en',
    debug: false,

    ns: ['common', 'navigation', 'reports', 'info'],
    defaultNS: 'common',

    interpolation: {
      escapeValue: false,
    },

    backend: {
      // ?v= ties the translations to this build; see __BUILD_ID__ in vite.config.ts.
      loadPath: `/locales/{{lng}}/{{ns}}.json?v=${__BUILD_ID__}`,
    },

    react: {
      useSuspense: false,
    },
  });

export default i18n;
