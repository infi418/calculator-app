import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Where the /api requests go. Local-only for now:
//   npm run py:dev       -> Python API + local SQLite/D1 on :8788
//   npm run dev          -> Vite UI proxying to local API
//   npm run dev:cloud    -> Vite UI proxying to Cloudflare (later)
const LOCAL_API_URL = 'http://localhost:8788'
const CLOUD_API_URL = 'https://calculator-api-py.ad46939-calculator.workers.dev'
const API_URL = process.env.API_URL ?? LOCAL_API_URL

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': {
        target: API_URL,
        changeOrigin: true,
      },
    },
  },
})
