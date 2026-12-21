import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

const COI_HEADERS = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Resource-Policy": "same-origin",
};

export default defineConfig({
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
      injectRegister: "auto",
      includeAssets: ["favicon.svg"],
      workbox: {
        // Precache app shell, .mjs workers (pdf.worker/ort), and bundled UI .woff2 fonts offline; keep large WASM and PDF embedding fonts lazy.
        globPatterns: ["**/*.{js,mjs,css,html,woff2,svg}"],
        globIgnores: ["**/*.wasm", "fonts/**"],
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
        start_url: "/",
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
