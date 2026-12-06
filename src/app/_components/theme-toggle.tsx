"use client";

import { MoonIcon, SunIcon } from "./icons";

/**
 * The switch holds no React state, on purpose.
 *
 * Which icon shows is decided in CSS from the `data-theme` attribute on
 * <html>, so the server and the browser render identical markup and there is
 * nothing to hydrate. The click handler writes the attribute and remembers
 * the choice; the script in layout.tsx reads it back on the next visit.
 */
export default function ThemeToggle() {
  function toggle() {
    const root = document.documentElement;
    const next = root.dataset.theme === "dark" ? "light" : "dark";
    root.dataset.theme = next;
    try {
      localStorage.setItem("docschat-theme", next);
    } catch {
      // Private browsing with storage blocked: the theme still changes, it
      // just will not be remembered.
    }
  }

  return (
    <button
      type="button"
      onClick={toggle}
      title="Switch between light and dark"
      aria-label="Switch between light and dark"
      className="grid size-9 place-items-center rounded-lg border border-line text-ink-2 transition hover:border-line-strong hover:text-ink"
    >
      <MoonIcon className="when-light size-4.5" />
      <SunIcon className="when-dark size-4.5" />
    </button>
  );
}
