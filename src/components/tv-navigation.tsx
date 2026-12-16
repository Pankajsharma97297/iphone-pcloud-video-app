"use client";

import { useEffect } from "react";

type Direction = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";

const FOCUSABLE_SELECTOR =
  'a[href],button:not(:disabled),input:not(:disabled):not([type="hidden"]),select:not(:disabled),[tabindex="0"]';

function isDirection(key: string): key is Direction {
  return key === "ArrowUp" || key === "ArrowDown" || key === "ArrowLeft" || key === "ArrowRight";
}

function getVisibleFocusables(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter((el) => {
    if (el.offsetWidth <= 0 && el.offsetHeight <= 0) return false;
    const style = window.getComputedStyle(el);
    return style.visibility !== "hidden" && style.display !== "none";
  });
}

function findSpatialNext(current: HTMLElement, focusables: HTMLElement[], direction: Direction): HTMLElement | null {
  const origin = current.getBoundingClientRect();
  const ox = origin.left + origin.width / 2;
  const oy = origin.top + origin.height / 2;
  const isHorizontal = direction === "ArrowLeft" || direction === "ArrowRight";

  let best: HTMLElement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const candidate of focusables) {
    if (candidate === current) continue;
    const rect = candidate.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = cx - ox;
    const dy = cy - oy;

    const inDirection =
      (direction === "ArrowRight" && dx > 4) ||
      (direction === "ArrowLeft" && dx < -4) ||
      (direction === "ArrowDown" && dy > 4) ||
      (direction === "ArrowUp" && dy < -4);

    if (!inDirection) continue;

    const primary = isHorizontal ? Math.abs(dx) : Math.abs(dy);
    const secondary = isHorizontal ? Math.abs(dy) : Math.abs(dx);
    // Weight perpendicular drift slightly higher so D-pad stays aligned along rows/columns.
    const score = primary + secondary * 2.2;
    if (score < bestScore) {
      bestScore = score;
      best = candidate;
    }
  }

  return best;
}

export function TVNavigation() {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (!isDirection(event.key)) return;
      const target = event.target as HTMLElement | null;
      if (!target) return;

      if (target.tagName === "TEXTAREA" || target.tagName === "SELECT") return;
      if (target.tagName === "INPUT") {
        const inputType = (target as HTMLInputElement).type;
        if (inputType !== "range") return;
        // Let range sliders adjust value on Left/Right, and move focus on Up/Down.
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") return;
      }

      const focusables = getVisibleFocusables();
      if (focusables.length === 0) return;

      const current = document.activeElement as HTMLElement | null;
      const currentIndex = current ? focusables.indexOf(current) : -1;
      if (currentIndex < 0 || !current) {
        focusables[0]?.focus();
        event.preventDefault();
        return;
      }

      const spatial = findSpatialNext(current, focusables, event.key);
      const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1;
      const fallback = focusables[Math.max(0, Math.min(focusables.length - 1, currentIndex + step))] ?? null;
      const next = spatial ?? (event.key === "ArrowLeft" || event.key === "ArrowRight" ? fallback : null);

      if (next) {
        next.focus();
        next.scrollIntoView({ block: "nearest", inline: "nearest" });
        event.preventDefault();
      }
    }

    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return null;
}
