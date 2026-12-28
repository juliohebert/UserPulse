import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      // O suporte confere Origin x Host nas escritas; estas duas rotas preservam o Host do navegador em desenvolvimento.
      '/api/suporte': { target: 'http://localhost:3333', changeOrigin: false },
      '/api/admin/suporte': { target: 'http://localhost:3333', changeOrigin: false },
      '/api': 'http://localhost:3333',
    },
  },
})
