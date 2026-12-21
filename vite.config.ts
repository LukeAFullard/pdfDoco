import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: "prompt",
      injectRegister: "auto",
      includeAssets: ["favicon.svg"],
      workbox: {
        // Never precache large WASM bundles or PDF embedding fonts on first visit; cache them lazily on first use.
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
  optimizeDeps: {
    exclude: ["@llamaindex/liteparse-wasm"],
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
