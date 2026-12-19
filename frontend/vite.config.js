import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // three.js (~700 kB) is its own chunk, loaded only when the 3D hotel is opened
  build: { chunkSizeWarningLimit: 800 },
})
