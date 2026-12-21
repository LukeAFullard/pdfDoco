import { resolve } from "node:path";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

const COI_HEADERS = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Resource-Policy": "same-origin",
};

// Where the site is served from. "/" for Cloudflare Pages and local dev; the GitHub
// Pages workflow sets BASE_PATH=/<repo>/ because a project site lives in a subfolder.
const base = process.env.BASE_PATH ?? "/";

export default defineConfig({
  base,
  build: {
    rollupOptions: {
      // Landing page at the site root, the app itself at /app/ (same layout as TimeDoco).
      input: {
        landing: resolve(import.meta.dirname, "index.html"),
        app: resolve(import.meta.dirname, "app/index.html"),
      },
    },
  },
  server: {
    headers: COI_HEADERS,
  },
  preview: {
    headers: COI_HEADERS,
  },
  plugins: [
    react(),
    VitePWA({
      registerType: "prompt",
      // Registered from src/main.tsx, so only the app registers the worker; the landing
      // page never downloads the app's precache.
      injectRegister: null,
      // The worker controls the app only, never the landing page.
      scope: `${base}app/`,
      includeAssets: ["favicon.svg"],
      workbox: {
        navigateFallback: `${base}app/index.html`,
        navigateFallbackAllowlist: [new RegExp(`^${base}app/`)],
        // Precache app shell, .mjs workers (pdf.worker/ort), bundled UI .woff2 fonts and the small
        // sample PDFs offline; keep large WASM and PDF embedding fonts lazy.
        globPatterns: ["**/*.{js,mjs,css,html,woff2,svg}", "samples/*.pdf"],
        globIgnores: ["**/*.wasm", "fonts/**", "index.html", "landing/**", "assets/landing-*"],
        runtimeCaching: [
          {
            urlPattern: /\.wasm(\?.*)?$/,
            handler: "CacheFirst",
            options: {
              cacheName: "pdfdoco-wasm-cache",
              expiration: { maxEntries: 6, maxAgeSeconds: 60 * 60 * 24 * 90 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: /fonts\/.*\.ttf(\?.*)?$/,
            handler: "CacheFirst",
            options: {
              cacheName: "pdfdoco-fonts-cache",
              expiration: { maxEntries: 4, maxAgeSeconds: 60 * 60 * 24 * 90 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
      manifest: {
        name: "pdfDoco",
        short_name: "pdfDoco",
        description: "Privacy-first, 100% client-side PDF organizer and toolkit.",
        // Relative to the manifest, so they follow `base` on any host.
        start_url: "app/",
        scope: "app/",
        display: "standalone",
        background_color: "#F2F4F7",
        theme_color: "#16202B",
        icons: [
          {
            src: "favicon.svg",
            sizes: "any",
            type: "image/svg+xml",
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: [
      // Use the WASM-only ORT entry so Vite never emits the 29.5 MB jsep.wasm binary (> 25 MiB Cloudflare Pages cap).
      // Exact regex match preserves subpath imports like onnxruntime-web/ort-wasm-simd-threaded.wasm?url.
      { find: /^onnxruntime-web$/, replacement: "onnxruntime-web/wasm" },
    ],
  },
  optimizeDeps: {
    exclude: ["@llamaindex/liteparse-wasm", "onnxruntime-web", "ppu-paddle-ocr"],
  },
  worker: {
    format: "es",
  },
  test: {
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
  },
});
