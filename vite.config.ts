import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// Changes on every build. Appended to the translation files' URL so a phone that
// has the new code never pairs it with last deploy's translations (which showed
// raw keys such as "timeReporting.showEmployees" on the button), and written to
// /version.json so an open page can tell a new deploy has gone out.
const BUILD_ID = Date.now().toString(36)

// Emits /version.json ({ "build": BUILD_ID }) next to the app. The external
// employee page compares it with its own __BUILD_ID__ and reloads itself once
// when they differ (TimeEntrySimple.tsx).
function versionFile(): Plugin {
  return {
    name: 'version-file',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: BUILD_ID }) })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), versionFile()],
  define: {
    __BUILD_ID__: JSON.stringify(BUILD_ID),
  },
})
