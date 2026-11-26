import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    host: '127.0.0.1', // Node resolves "localhost" to IPv6 only; browsers opening 127.0.0.1 would fail
    strictPort: true,
    proxy: { '/api': 'http://localhost:4000' },
  },
});
