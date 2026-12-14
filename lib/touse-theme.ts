export type TouseTheme = "light" | "dark";

// Key changed when dark became the default, so a light setting saved under the old look does not stick.
const STORAGE_KEY = "touse-theme-v2";

/** The product's look is dark. Light is a choice a person makes in Settings. */
export const DEFAULT_THEME: TouseTheme = "dark";

export function getSystemTheme(): TouseTheme {
  return DEFAULT_THEME;
}

export function getStoredTheme(): TouseTheme | null {
  if (typeof window === "undefined") return null;
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v === "dark" || v === "light") return v;
  } catch {
    /* ignore */
  }
  return null;
}

export function resolveTheme(): TouseTheme {
  return getStoredTheme() ?? getSystemTheme();
}

export function applyTheme(theme: TouseTheme, enableTransition = true) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.setAttribute("data-theme", theme);
  if (enableTransition) {
    root.setAttribute("data-theme-ready", "true");
  }
}

export function setTheme(theme: TouseTheme) {
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    /* ignore */
  }
  applyTheme(theme, true);
}

export function toggleTheme(): TouseTheme {
  const next = resolveTheme() === "dark" ? "light" : "dark";
  setTheme(next);
  return next;
}

/** Inline script for root layout — runs before paint */
export const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem('touse-theme-v2');if(t!=='dark'&&t!=='light'){t='dark';}document.documentElement.setAttribute('data-theme',t);}catch(e){document.documentElement.setAttribute('data-theme','dark');}})();`;
