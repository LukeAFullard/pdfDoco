/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./app/index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  darkMode: ["class", '[data-theme="dark"]'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"IBM Plex Sans"', "system-ui", "-apple-system", "BlinkMacSystemFont", '"Segoe UI"', "sans-serif"],
        mono: ['"IBM Plex Mono"', "ui-monospace", "Menlo", "Consolas", "monospace"],
      },
      colors: {
        page: "var(--page)",
        sheet: "var(--sheet)",
        ink: "var(--ink)",
        "ink-soft": "var(--ink-soft)",
        line: "var(--line)",
        cobalt: "var(--cobalt)",
        "cobalt-hover": "var(--cobalt-hover)",
        "cobalt-subtle": "var(--cobalt-subtle)",
        accent: "var(--brand-accent)",
        fits: "var(--fits)",
        "fits-bg": "var(--fits-bg)",
        near: "var(--near)",
        "near-bg": "var(--near-bg)",
        over: "var(--over)",
        "over-bg": "var(--over-bg)",
      },
      borderRadius: {
        control: "4px",
        panel: "8px",
      },
      zIndex: {
        60: "60",
        80: "80",
      },
    },
  },
  plugins: [],
};
