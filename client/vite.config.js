import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'

function deleteRoute(req, res, next) {
  if (req.url.split('?')[0] === '/delete') req.url = '/delete.html'
  next()
}

export default defineConfig({
  plugins: [react(), {
    name: 'account-deletion-route',
    configureServer(server) { server.middlewares.use(deleteRoute) },
    configurePreviewServer(server) { server.middlewares.use(deleteRoute) },
  }],
  resolve: {
    extensions: ['.js', '.jsx', '.ts', '.tsx', '.json'],
  },
  build: {
    rollupOptions: {
      input: {
        deletion: resolve(__dirname, 'delete.html'),
        main: resolve(__dirname, 'index.html'),
        about: resolve(__dirname, 'about.html'),
        terms: resolve(__dirname, 'terms.html'),
        privacy: resolve(__dirname, 'privacy.html')
      }
    }
  }
})
