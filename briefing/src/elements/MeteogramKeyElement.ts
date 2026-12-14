import {
  buildKeySpec,
  type KeySpec,
  type KeySpecOptions,
  type MeteogramScene,
} from "../scene/index.js";
import { MeteoBriefingElement, parseNumericAttr, resolveBooleanAttr } from "./lib/base.js";
import { h } from "./lib/dom.js";
import { buildMeteogramKeySvgDom } from "./lib/svg-dom.js";
import { BriefingWidthObserver } from "./lib/width-observer.js";

let keyIdCounter = 0;

/**
 * Responsive `<meteo-meteogram-key>` custom element rendering a Meteogram
 * legend from either a prebuilt `spec` (`KeySpec`) or a `scene` (`MeteogramScene`).
 */
export class MeteogramKeyElement extends MeteoBriefingElement {
  static readonly observedAttributes = ["max-width-px", "include-stylesheet"];

  #scene: MeteogramScene | null | undefined = undefined;
  #spec: KeySpec | null | undefined = undefined;
  #keyOptions: KeySpecOptions | undefined;

  #wrap: HTMLElement | null = null;
  readonly #idPrefix = `meteo-gram-key-el-${++keyIdCounter}`;
  readonly #widthObserver = new BriefingWidthObserver(720, () => this.requestRender());

  constructor() {
    super();
    for (const prop of ["scene", "spec", "keyOptions"]) {
      this.upgradeProperty(prop);
    }
  }

  get scene(): MeteogramScene | null | undefined {
    return this.#scene;
  }
  set scene(value: MeteogramScene | null | undefined) {
    this.#scene = value;
    this.requestRender();
  }

  get spec(): KeySpec | null | undefined {
    return this.#spec;
  }
  set spec(value: KeySpec | null | undefined) {
    this.#spec = value;
    this.requestRender();
  }

  get keyOptions(): KeySpecOptions | undefined {
    return this.#keyOptions;
  }
  set keyOptions(value: KeySpecOptions | undefined) {
    this.#keyOptions = value;
    this.requestRender();
  }

  protected override disconnected(): void {
    this.#widthObserver.disconnect();
    this.#wrap = null;
  }

  protected override render(): void {
    const resolvedSpec: KeySpec | null =
      this.#spec ?? (this.#scene ? buildKeySpec(this.#scene, this.#keyOptions) : null);

    if (!resolvedSpec) {
      this.#widthObserver.disconnect();
      this.#wrap = null;
      this.replaceChildren();
      return;
    }

    if (this.#wrap == null || this.#wrap.parentElement !== this) {
      this.#wrap = h("div", { class: "meteo-briefing-key" });
      this.replaceChildren(this.#wrap);
    }

    const fixedWidth = parseNumericAttr(this, "max-width-px");
    let maxWidthPx: number;
    if (fixedWidth !== undefined && fixedWidth > 0) {
      this.#widthObserver.disconnect();
      maxWidthPx = fixedWidth;
    } else {
      maxWidthPx = this.#widthObserver.observe(this.#wrap);
    }

    const includeStylesheet = resolveBooleanAttr(this, "include-stylesheet", true);
    const svg = buildMeteogramKeySvgDom(resolvedSpec, {
      idPrefix: this.#idPrefix,
      maxWidthPx,
      includeStylesheet,
    });
    this.#wrap.replaceChildren(svg);
  }
}
