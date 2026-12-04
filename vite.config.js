import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        // Keep lazy pages' shared imports separate from the script that mounts React.
        manualChunks: {
          'app-shell': ['./src/App.jsx']
        }
      }
    }
  },
  server: {
    port: 5173,
    host: '0.0.0.0',
    watch: { ignored: ['**/server/storage/**', '**/server/sandboxes/**'] },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:5001',
        changeOrigin: true,
        configure(proxy) {
          proxy.on('proxyReq', (proxyRequest, request) => {
            proxyRequest.setHeader('X-CodeTogether-Client-Address', request.socket.remoteAddress);
          });
        }
      },
      '/socket.io': {
        target: 'http://127.0.0.1:5001',
        ws: true
      }
    }
  }
});
