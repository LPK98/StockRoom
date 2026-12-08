import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// Standalone test config: vite.config.ts is a function config with dev-only
// options (proxy, devtools) that tests do not need.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    restoreMocks: true,
    unstubGlobals: true,
  },
})
