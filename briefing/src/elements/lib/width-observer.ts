/**
 * Persistent ResizeObserver helper for briefing chart custom elements.
 * Ignores zero-width measurements (hidden tabs) and falls back cleanly when
 * ResizeObserver is unavailable (e.g. jsdom).
 */
export class BriefingWidthObserver {
  #width: number | null = null;
  #target: Element | null = null;
  #observer: ResizeObserver | null = null;
  readonly #fallbackWidth: number;
  readonly #onChange: () => void;

  constructor(fallbackWidth: number, onChange: () => void) {
    this.#fallbackWidth = fallbackWidth;
    this.#onChange = onChange;
  }

  observe(element: Element): number {
    if (typeof ResizeObserver === "undefined") {
      this.#target = element;
      this.#observer = null;
      this.#width = element.clientWidth > 0 ? Math.floor(element.clientWidth) : this.#fallbackWidth;
      return this.#width;
    }
    if (this.#target === element && this.#observer != null) {
      if (this.#width == null && element.clientWidth > 0) {
        this.#width = Math.floor(element.clientWidth);
      }
      return this.#width ?? this.#fallbackWidth;
    }
    this.#observer?.disconnect();
    this.#target = element;
    if (element.clientWidth > 0) {
      this.#width = Math.floor(element.clientWidth);
    }
    this.#observer = new ResizeObserver((entries) => {
      const measured = entries[0]?.contentRect.width ?? 0;
      if (measured > 0) {
        const next = Math.floor(measured);
        if (next !== this.#width) {
          this.#width = next;
          this.#onChange();
        }
      }
    });
    this.#observer.observe(element);
    return this.#width ?? this.#fallbackWidth;
  }

  disconnect(): void {
    this.#observer?.disconnect();
    this.#observer = null;
    this.#target = null;
  }
}
