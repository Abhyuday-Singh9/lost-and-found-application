import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The API is proxied under /api so the httpOnly refresh cookie is same-origin (no CORS/cookie pain).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:4000',
      '/socket.io': { target: 'http://localhost:4000', ws: true }, // chat + notifications
    },
  },
});
