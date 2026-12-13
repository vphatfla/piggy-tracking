import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// Separate from vite.config.ts on purpose: that one carries the PWA plugin and
// the production `base`, neither of which a jsdom test run should pay for or
// be affected by. Only the React plugin is needed here, for JSX.
export default defineConfig({
  plugins: [react()],
  test: {
    // These are component tests — they mount real DOM and assert on what a
    // user can see, so unlike the backend's suite they need a browser-ish
    // environment rather than node.
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['./src/test/setup.ts'],
    globals: true,
  },
})
