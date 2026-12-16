import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import react from '@vitejs/plugin-react'
import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'
import { VitePWA } from 'vite-plugin-pwa'

// Serve the dev app over HTTPS when local certificates exist (created by
// scripts/gen-certs.sh). Authentication requires a secure context.
const certDir = fileURLToPath(new URL('../certs', import.meta.url))
const certFile = `${certDir}/dev-cert.pem`
const keyFile = `${certDir}/dev-key.pem`
// Playwright previews over plain HTTP on localhost so self-signed local certs
// do not interfere with WebKit service-worker tests.
const https =
  process.env.PLAYWRIGHT_HTTP !== '1' &&
  existsSync(certFile) &&
  existsSync(keyFile)
    ? { cert: readFileSync(certFile), key: readFileSync(keyFile) }
    : undefined

const envDir = fileURLToPath(new URL('..', import.meta.url))
const appVersion = readFileSync(
  fileURLToPath(new URL('../VERSION', import.meta.url)),
  'utf8',
).trim()

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, envDir, '')
  const apiPort = env.API_PORT || '8000'
  // Short commit SHA baked in by the deploy build so Settings can show which
  // build is actually running (the version alone does not change per commit).
  const buildSha = (env.VITE_BUILD_SHA || 'dev').trim()
  // Proxy the API through the dev server so the browser only ever talks to
  // one origin. This avoids CORS and cross-origin certificate trust problems
  // in development; production serves both from the same origin too.
  const apiProxy = {
    '/api': {
      target: `https://localhost:${apiPort}`,
      changeOrigin: false,
      secure: false,
    },
    '/health': {
      target: `https://localhost:${apiPort}`,
      changeOrigin: false,
      secure: false,
    },
    '/analytics': {
      target: `https://localhost:${apiPort}`,
      changeOrigin: false,
      secure: false,
    },
  }

  return {
    define: {
      __APP_VERSION__: JSON.stringify(appVersion),
      __BUILD_SHA__: JSON.stringify(buildSha),
    },
    server: {
      ...(https ? { https } : {}),
      proxy: apiProxy,
    },
    // `vite preview` serves the production build, which includes the service
    // worker. Reuse TLS and the API proxy so the installed app works here.
    preview: {
      ...(https ? { https } : {}),
      proxy: apiProxy,
    },
    plugins: [
      react(),
      {
        // Served no-cache by Caddy. The client compares this with its own
        // build to notice a deployment even when the service worker has not
        // checked for a new script yet.
        name: 'odojournal-version-manifest',
        generateBundle() {
          this.emitFile({
            type: 'asset',
            fileName: 'version.json',
            source: JSON.stringify({
              version: appVersion,
              build: buildSha,
            }),
          })
        },
      },
      // Installable PWA. The web app manifest is checked into public/ so it
      // is explicit and testable; Workbox generates the service worker at
      // build.
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: false,
        manifest: false,
        workbox: {
          // `injectRegister: false` means vite-plugin-pwa does not add its
          // autoUpdate defaults, so set them explicitly. Without these, a new
          // service worker installs but waits behind the old one, and the
          // auto-update client (which reloads on `activated`) never fires.
          skipWaiting: true,
          clientsClaim: true,
          // Push/notificationclick handlers live beside the generated worker.
          // The query string ties the imported script to the build so a new
          // deployment is not served a stale handler.
          importScripts: [`push-sw.js?v=${buildSha}`],
          globPatterns: ['**/*.{js,css,html,ico,png,svg,webmanifest,ttf}'],
          // Attachment viewers are lazy chunks; they are cached on first use
          // instead of bloating the install-time precache.
          globIgnores: [
            '**/heic-to-*.js',
            '**/pdf-*.js',
            '**/pdf.worker-*.mjs',
            '**/browser-*.js',
          ],
          runtimeCaching: [
            {
              // Vehicle models are large and only needed once a map is opened.
              // Cache the selected model on first use instead of precaching
              // every car at install time.
              urlPattern: /\/models\/.*\.glb$/,
              handler: 'CacheFirst',
              options: {
                cacheName: 'odojournal-vehicle-models',
                expiration: {
                  maxEntries: 4,
                  maxAgeSeconds: 60 * 60 * 24 * 90,
                },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
            {
              // PDF.js, its worker, and the HEIC decoder stay out of the
              // shell precache but work offline after the first use.
              urlPattern:
                /\/assets\/(?:heic-to|pdf|pdf\.worker|browser)-[^/]+\.(?:js|mjs)$/,
              handler: 'CacheFirst',
              options: {
                cacheName: 'odojournal-attachment-viewers',
                expiration: {
                  maxEntries: 8,
                  maxAgeSeconds: 60 * 60 * 24 * 90,
                },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
          ],
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/health/, /^\/api\//, /^\/analytics\//],
          cleanupOutdatedCaches: true,
        },
        // Off unless explicitly requested: a dev service worker fights HMR
        // and can cache stale modules. Set VITE_PWA_DEV=true to test install
        // on the dev server; `npm run build && npm run preview` is preferred.
        devOptions: { enabled: env.VITE_PWA_DEV === 'true' },
      }),
    ],
    // Read the repository-root .env so the frontend shares configuration with
    // the backend (see docs/design.md, "Existing decisions and conventions").
    envDir: '..',
    test: {
      environment: 'jsdom',
      globals: false,
      setupFiles: ['./tests/setup.ts'],
      include: ['tests/**/*.test.{ts,tsx}'],
      // Tests render the app without a Clerk provider; keep the real key out.
      env: { VITE_CLERK_PUBLISHABLE_KEY: '' },
    },
  }
})
