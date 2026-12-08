import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // O pacote só exporta um index.js para Node; o corretor importa os
      // arquivos .aff/.dic direto como texto (vão para /assets com hash).
      '@dictionary-pt': fileURLToPath(new URL('./node_modules/dictionary-pt', import.meta.url)),
    },
  },
  worker: {
    // O worker do corretor carrega o dicionário sob demanda (import dinâmico)
    format: 'es',
  },
})
