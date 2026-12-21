// Landing page behaviour: honour the theme chosen inside the app, and offer the same toggle.
// The app stores its choice under "pdfdoco-theme"; with nothing stored, the tokens follow
// the system setting through prefers-color-scheme.
import "./landing.css";

const KEY = "pdfdoco-theme";
const root = document.documentElement;

function storedTheme(): "light" | "dark" | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : null;
  } catch {
    return null;
  }
}

function effectiveTheme(): "light" | "dark" {
  return storedTheme() ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
}

function apply(theme: "light" | "dark" | null) {
  if (theme) root.dataset.theme = theme;
  else delete root.dataset.theme;
  const toggle = document.getElementById("theme-toggle");
  if (toggle) {
    const next = effectiveTheme() === "dark" ? "light" : "dark";
    toggle.setAttribute("aria-label", `Switch to ${next} mode`);
    toggle.setAttribute("title", `Switch to ${next} mode`);
    toggle.dataset.mode = effectiveTheme();
  }
}

apply(storedTheme());

document.getElementById("theme-toggle")?.addEventListener("click", () => {
  const next = effectiveTheme() === "dark" ? "light" : "dark";
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // Storage blocked: still switch for this visit.
  }
  apply(next);
});

const year = document.getElementById("year");
if (year) year.textContent = String(new Date().getFullYear());
