import { defineConfig, normalizePath } from 'vite';
import { fileURLToPath } from 'node:url';

const local = (path: string) => normalizePath(fileURLToPath(new URL(path, import.meta.url)));
const events = local('../../src/events.ts');

// Test-only server: real production UI modules, entirely in-memory backend.
// This config is never used by the normal dev or production builds.
export default defineConfig({
  envDir: false,
  define: {
    'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('http://fixture.invalid'),
    'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY': JSON.stringify('fixture'),
  },
  resolve: { alias: { '@supabase/supabase-js': local('./fixture-client.ts') } },
  server: { headers: {
    'Content-Security-Policy': "connect-src 'self' blob: data:; img-src 'self' blob: data:; form-action 'self'",
    'Permissions-Policy': 'geolocation=()',
  } },
  optimizeDeps: { entries: ['tests/ui/editor.html','admin.html','index.html'] },
  plugins: [{
    name: 'ui-fixture-backend', enforce: 'pre',
    async resolveId(source, importer) {
      if (!importer || !source.startsWith('.') || source.includes('?')) return;
      const resolved = await this.resolve(source, importer, { skipSelf: true });
      if (resolved?.id === events) return local('./fixture-events.ts');
    },
    transform(code, id) {
      if (id === local('../../src/admin.ts')) return "performance.mark('admin-start');\n"+code;
      if (id !== local('../../src/map/markers.ts') && id !== local('../../src/main.ts') && id !== local('../../src/location-picker.ts')) return;
      // Keep MapLibre and the real marker loop. Remove only the external tile service.
      return code.replace("'https://tiles.openfreemap.org/styles/liberty'", '{version:8,sources:{},layers:[]}')
        .replace('map.addControl(new NavigationControl', 'window.fixtureMap = map; map.addControl(new NavigationControl')
        .replace('const index = indexEvents(', "performance.mark('markers-start'); const index = indexEvents(")
        .replace('const message = events.length', "performance.measure('markers', 'markers-start'); const message = events.length");
    },
    transformIndexHtml(_, ctx) {
      if (!['/admin.html', '/index.html', '/'].includes(ctx.path)) return;
      return [{ tag: 'script', attrs: { type: 'module', src: '/tests/ui/baseline.js' }, injectTo: 'body' }];
    },
  }],
});
