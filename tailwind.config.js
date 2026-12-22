import plugin from "tailwindcss/plugin";

/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./app/index.html",
    "./privacy/index.html",
    "./terms/index.html",
    "./blog/**/*.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: ["class", '[data-theme="dark"]'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"IBM Plex Sans"', "system-ui", "-apple-system", "BlinkMacSystemFont", '"Segoe UI"', "sans-serif"],
        mono: ['"IBM Plex Mono"', "ui-monospace", "Menlo", "Consolas", "monospace"],
      },
      // Colours come from CSS variables in src/styles/tokens.css. They are written as RGB
      // channels so opacity modifiers work: Tailwind 3 cannot apply `/50` to a plain
      // var(--x) colour and silently generates no CSS for it.
      colors: {
        page: "rgb(var(--page-rgb) / <alpha-value>)",
        sheet: "rgb(var(--sheet-rgb) / <alpha-value>)",
        ink: "rgb(var(--ink-rgb) / <alpha-value>)",
        "ink-soft": "rgb(var(--ink-soft-rgb) / <alpha-value>)",
        line: "rgb(var(--line-rgb) / <alpha-value>)",
        cobalt: "rgb(var(--cobalt-rgb) / <alpha-value>)",
        "cobalt-hover": "rgb(var(--cobalt-hover-rgb) / <alpha-value>)",
        "cobalt-subtle": "rgb(var(--cobalt-subtle-rgb) / calc(var(--cobalt-subtle-a) * <alpha-value>))",
        accent: "rgb(var(--brand-accent-rgb) / <alpha-value>)",
        fits: "rgb(var(--fits-rgb) / <alpha-value>)",
        "fits-bg": "rgb(var(--fits-bg-rgb) / calc(var(--fits-bg-a) * <alpha-value>))",
        near: "rgb(var(--near-rgb) / <alpha-value>)",
        "near-bg": "rgb(var(--near-bg-rgb) / calc(var(--near-bg-a) * <alpha-value>))",
        over: "rgb(var(--over-rgb) / <alpha-value>)",
        "over-bg": "rgb(var(--over-bg-rgb) / calc(var(--over-bg-a) * <alpha-value>))",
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
  plugins: [
    // `coarse:` styles apply where the main pointer is a finger (phones, tablets): larger
    // handles and buttons there, unchanged for mouse and trackpad.
    plugin(({ addVariant }) => {
      addVariant("coarse", "@media (pointer: coarse)");
    }),
  ],
};
