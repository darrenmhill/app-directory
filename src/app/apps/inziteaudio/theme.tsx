"use client";

const KEY = "ia-theme";

/** Before anything is drawn, so that the page doesn't flash. */
export const themeScript = `try{const t=localStorage.getItem("${KEY}");if(t==="light"||t==="dark")document.documentElement.dataset.iaTheme=t}catch{}`;

/** Follows the system until someone chooses. */
export function ThemeButton() {
  function change() {
    const root = document.documentElement;
    const isDark = root.dataset.iaTheme ? root.dataset.iaTheme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    root.dataset.iaTheme = isDark ? "light" : "dark";
    try {
      localStorage.setItem(KEY, root.dataset.iaTheme);
    } catch {
      // Then only for this visit.
    }
  }
  return (
    <button
      onClick={change}
      aria-label="Switch between light and dark"
      title="Light or dark"
      className="grid h-9 w-9 place-items-center rounded-full text-(--ia-soft) ring-1 ring-(--ia-line-strong) hover:text-(--ia-text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    >
      <svg viewBox="0 0 24 24" className="ia-dark h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
        <circle cx="12" cy="12" r="4" /><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4" />
      </svg>
      <svg viewBox="0 0 24 24" className="ia-light h-5 w-5" fill="currentColor" aria-hidden><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5Z" /></svg>
    </button>
  );
}
