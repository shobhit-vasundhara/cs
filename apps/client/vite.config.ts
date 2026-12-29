import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  // Without this the dev server hands out the engine's debug build, which makes twice the garbage in every frame.
  // Its error messages help when working on shaders: ENGINE_DEBUG=1 npm run dev
  resolve: process.env.ENGINE_DEBUG ? {} : { alias: { playcanvas: fileURLToPath(new URL('../../node_modules/playcanvas/build/playcanvas/src/index.js', import.meta.url)) } },
  server: {
    port: 5288,
    host: true,
    // The game server runs beside Vite in development (npm run dev starts both).
    // xfwd passes the player's real address on, so the server does not take everyone for the host.
    proxy: {
      '/ws': { target: 'ws://localhost:5290', ws: true, xfwd: true },
      '/lobby': { target: 'ws://localhost:5290', ws: true, xfwd: true },
      '/api': { target: 'http://localhost:5290', xfwd: true },
    },
  },
  build: {
    target: 'es2022',
    sourcemap: true,
    chunkSizeWarningLimit: 2500,
  },
});
