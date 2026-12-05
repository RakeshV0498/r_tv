import { useEffect } from "react";

/** Elements the d-pad can land on. */
export const FOCUSABLE = "[data-focusable]";

type Dir = "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown";

/** Pick the nearest focusable element in the pressed direction, preferring the same row/column. */
export function nextFocus(from: DOMRect, candidates: { el: HTMLElement; rect: DOMRect }[], dir: Dir) {
  const cx = from.left + from.width / 2;
  const cy = from.top + from.height / 2;
  let best: { el: HTMLElement; score: number } | null = null;
  for (const { el, rect } of candidates) {
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const dx = x - cx;
    const dy = y - cy;
    const horizontal = dir === "ArrowLeft" || dir === "ArrowRight";
    const forward = dir === "ArrowRight" ? dx > 1 : dir === "ArrowLeft" ? dx < -1 : dir === "ArrowDown" ? dy > 1 : dy < -1;
    if (!forward) continue;
    const main = Math.abs(horizontal ? dx : dy);
    const cross = Math.abs(horizontal ? dy : dx);
    const score = main + cross * 3;
    if (!best || score < best.score) best = { el, score };
  }
  return best?.el ?? null;
}

/** Arrow keys move focus; Enter activates the focused element; Escape/Backspace/GoBack calls onBack. */
export function useSpatialNav(onBack: () => void, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      const typing = tag === "INPUT" || tag === "TEXTAREA";
      if (e.key === "Escape" || e.key === "GoBack" || (e.key === "Backspace" && !typing)) {
        e.preventDefault();
        onBack();
        return;
      }
      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
      if (typing && (e.key === "ArrowLeft" || e.key === "ArrowRight")) return;
      const active = document.activeElement as HTMLElement | null;
      const all = [...document.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (!active || !active.matches(FOCUSABLE)) {
        all[0]?.focus();
        e.preventDefault();
        return;
      }
      const cands = all.filter((el) => el !== active).map((el) => ({ el, rect: el.getBoundingClientRect() }));
      const next = nextFocus(active.getBoundingClientRect(), cands, e.key as Dir);
      if (next) {
        e.preventDefault();
        next.focus();
        next.scrollIntoView({ block: "center", inline: "center", behavior: "smooth" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onBack, enabled]);
}
