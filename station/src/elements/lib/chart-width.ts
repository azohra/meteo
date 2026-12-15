import { CHART_FALLBACK_WIDTH, measuredChartWidth } from "../../geometry.js";

/**
 * Shared ResizeObserver helper for chart custom elements.
 * Keeps one observer bound to the wrapper across renders, reads clientWidth
 * synchronously when visible, and ignores zero-width measurements (hidden tabs)
 * to match React's useMeasuredChartWidth.
 */
export class ChartWidthObserver {
  #width: number | null = null;
  #target: Element | null = null;
  #observer: ResizeObserver | null = null;
  readonly #onChange: () => void;

  constructor(onChange: () => void) {
    this.#onChange = onChange;
  }

  observe(element: Element): number | null {
    if (typeof ResizeObserver === "undefined") {
      this.#target = element;
      this.#observer = null;
      this.#width = CHART_FALLBACK_WIDTH;
      return this.#width;
    }
    if (this.#target === element && this.#observer != null) {
      if (this.#width == null && element.clientWidth > 0) {
        this.#width = measuredChartWidth(element.clientWidth);
      }
      return this.#width;
    }
    this.#observer?.disconnect();
    this.#target = element;
    if (element.clientWidth > 0) {
      this.#width = measuredChartWidth(element.clientWidth);
    }
    this.#observer = new ResizeObserver((entries) => {
      const measured = entries[0]?.contentRect.width ?? 0;
      if (measured > 0) {
        const next = measuredChartWidth(measured);
        if (next !== this.#width) {
          this.#width = next;
          this.#onChange();
        }
      }
    });
    this.#observer.observe(element);
    return this.#width;
  }

  disconnect(): void {
    this.#observer?.disconnect();
    this.#observer = null;
    this.#target = null;
  }
}
