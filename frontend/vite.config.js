import { defineConfig, loadEnv } from 'vite'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')

  return {
    plugins: [
      tailwindcss(),
    ],
    server: {
      host: '127.0.0.1',
      port: 5173,
      proxy: {
        // Development only: forward API calls to the configured backend.
        '/api': {
          target: env.VITE_API_TARGET || 'http://127.0.0.1:5000',
          changeOrigin: true,
        },
      },
    },
  }
})
