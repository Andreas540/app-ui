// Where the app sends its API calls (/api/*, /.netlify/functions/*).
//
// Deployed (staging and production): '' — the site's own functions, so staging
// talks to the staging database and production to production.
//
// Local `npm run dev`: VITE_API_BASE from your .env, defaulting to the STAGING
// deploy, so local work never touches live data by accident. To point local dev
// at production on purpose, set VITE_API_BASE=https://data-entry-beta.netlify.app
// in .env (and remove it again afterwards). See DEPLOY.md.
const STAGING = 'https://staging--data-entry-beta.netlify.app'

export const API_BASE: string = import.meta.env.DEV
  ? (import.meta.env.VITE_API_BASE || STAGING).replace(/\/+$/, '')
  : ''
