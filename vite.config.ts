import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    rollupOptions: {
      input: ['index.html', 'admin.html'],
      output: {
        manualChunks(id) {
          // Keep the SDK cached across UI changes. MapLibre is split by import().
          if (id.includes('/node_modules/@supabase/')) return 'supabase';
        },
      },
    },
  },
});
