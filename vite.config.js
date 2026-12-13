import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
          orbital: ['satellite.js'],
          geo: ['topojson-client', 'world-atlas/countries-110m.json']
        }
      }
    }
  },
  server: {
    host: true,
    port: 5173
  }
});
