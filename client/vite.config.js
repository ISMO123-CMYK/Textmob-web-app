import { retainRouteAssets } from './retainRouteAssets.js'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'

function legalRoutes(req, res, next) {
  const path = req.url.split('?')[0]
  if (path === '/verify-age' || path === '/delete' || path === '/child-safety') req.url = `${path}.html`
  next()
}

export default defineConfig({
  plugins: [react(), retainRouteAssets(), {
    name: 'legal-page-routes',
    configureServer(server) { server.middlewares.use(legalRoutes) },
    configurePreviewServer(server) { server.middlewares.use(legalRoutes) },
  }],
  resolve: {
    extensions: ['.js', '.jsx', '.ts', '.tsx', '.json'],
  },
  build: {
    rollupOptions: {
      input: {
        ageCheck: resolve(__dirname, 'verify-age.html'),
        deletion: resolve(__dirname, 'delete.html'),
        childSafety: resolve(__dirname, 'child-safety.html'),
        main: resolve(__dirname, 'index.html'),
        about: resolve(__dirname, 'about.html'),
        terms: resolve(__dirname, 'terms.html'),
        privacy: resolve(__dirname, 'privacy.html')
      }
    }
  }
})
