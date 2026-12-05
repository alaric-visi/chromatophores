// Light/dark theme: follow a same-origin embedding parent if there is one, else the OS setting.

/**
 * Keeps `<html class="dark">` in sync and calls `onChange(isDark)` now and on every change.
 * Returns a function that stops watching.
 */
export function watchTheme(onChange: (dark: boolean) => void): () => void {
  const root = document.documentElement;
  const apply = (dark: boolean) => {
    root.classList.toggle("dark", dark);
    onChange(dark);
  };

  try {
    if (window.parent && window.parent !== window) {
      const parentHtml = window.parent.document.documentElement; // throws if cross-origin
      const update = () => apply(parentHtml.classList.contains("dark"));
      const mo = new MutationObserver(m => { if (m.some(x => x.attributeName === "class")) update(); });
      mo.observe(parentHtml, { attributes: true });
      update();
      return () => mo.disconnect();
    }
  } catch {
    /* cross-origin parent: fall through to the OS preference */
  }

  const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
  const update = () => apply(!!mq?.matches);
  mq?.addEventListener?.("change", update);
  update();
  return () => mq?.removeEventListener?.("change", update);
}

export const prefersReducedMotion = (): boolean =>
  !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
