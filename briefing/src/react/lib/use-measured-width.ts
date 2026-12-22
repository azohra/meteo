"use client";
import { useEffect, useLayoutEffect, useState } from "react";

const useMeasureEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

function measureElementWidth(element: Element): number {
  const rectWidth = element.getBoundingClientRect().width;
  const raw = rectWidth > 0 ? rectWidth : element.clientWidth;
  return raw > 0 ? Math.floor(raw) : 0;
}

/**
 * Measures an element's container width before paint via ResizeObserver,
 * ignoring zero-width measurements (hidden tabs / collapsed drawers) so charts
 * never collapse to 0 px. Falls back to `fallbackWidth` during SSR or when
 * ResizeObserver is unavailable so server renders produce complete SVGs.
 */
export function useMeasuredWidth(
  ref: { readonly current: Element | null },
  options: { fallbackWidth?: number; fixedWidth?: number; enabled?: boolean } = {},
): number {
  const { fallbackWidth = 720, fixedWidth, enabled = true } = options;
  const [measured, setMeasured] = useState<number>(fixedWidth ?? fallbackWidth);

  useMeasureEffect(() => {
    if (fixedWidth !== undefined) {
      setMeasured(fixedWidth);
      return;
    }
    const element = ref.current;
    if (!enabled || element == null) return;
    const initial = measureElementWidth(element);
    if (initial > 0) {
      setMeasured((prev) => (prev === initial ? prev : initial));
    }
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      if (width > 0) {
        const floored = Math.floor(width);
        setMeasured((prev) => (prev === floored ? prev : floored));
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, enabled, fixedWidth]);

  return fixedWidth ?? measured;
}
