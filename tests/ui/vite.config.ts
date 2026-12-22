import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

// Test-only server: real production UI modules, entirely in-memory backend.
// This config is never used by the normal dev or production builds.
export default defineConfig({
  optimizeDeps: { entries: ['tests/ui/editor.html'] },
  plugins: [{ name: 'ui-fixture-backend', enforce: 'pre', resolveId(source, importer) {
    if (source === './events' && importer?.replaceAll('\\', '/').includes('/src/')) {
      return fileURLToPath(new URL('./backend.ts', import.meta.url));
    }
  } }],
});
