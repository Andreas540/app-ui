import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  define: {
    // Changes on every build. Appended to the translation files' URL so a phone
    // that has the new code never pairs it with last deploy's translations (which
    // showed raw keys such as "timeReporting.showEmployees" on the button).
    __BUILD_ID__: JSON.stringify(Date.now().toString(36)),
  },
})
