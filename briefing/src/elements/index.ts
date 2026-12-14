import { BriefingElement } from "./BriefingElement.js";
import { CompareBoardElement } from "./CompareBoardElement.js";
import { ForecastDeckElement } from "./ForecastDeckElement.js";
import { HodographElement } from "./HodographElement.js";
import { MeteogramElement } from "./MeteogramElement.js";
import { MeteogramKeyElement } from "./MeteogramKeyElement.js";
import { SiteOverviewElement } from "./SiteOverviewElement.js";
import { SoundingElement } from "./SoundingElement.js";

export { BriefingElement } from "./BriefingElement.js";
export { CompareBoardElement } from "./CompareBoardElement.js";
export { ForecastDeckElement } from "./ForecastDeckElement.js";
export { HodographElement } from "./HodographElement.js";
export { MeteogramElement } from "./MeteogramElement.js";
export { MeteogramKeyElement } from "./MeteogramKeyElement.js";
export { SiteOverviewElement } from "./SiteOverviewElement.js";
export { SoundingElement } from "./SoundingElement.js";
export type { AmbientBriefingContext } from "./lib/context.js";

/* Providers first: `<meteo-briefing>` must be upgraded before its descendants
   during whole-document custom-element upgrade. */
export const meteoBriefingElementTags = {
  "meteo-briefing": BriefingElement,
  "meteo-meteogram": MeteogramElement,
  "meteo-meteogram-key": MeteogramKeyElement,
  "meteo-sounding": SoundingElement,
  "meteo-hodograph": HodographElement,
  "meteo-compare-board": CompareBoardElement,
  "meteo-site-overview": SiteOverviewElement,
  "meteo-forecast-deck": ForecastDeckElement,
} as const;

export function defineMeteoBriefingElements(
  registry: CustomElementRegistry = customElements,
): void {
  for (const [tag, ctor] of Object.entries(meteoBriefingElementTags)) {
    const existing = registry.get(tag);
    if (existing === ctor) continue;
    if (existing != null) {
      console.warn(
        `meteo.briefing: <${tag}> is already defined by a different constructor; skipping.`,
      );
      continue;
    }
    registry.define(tag, ctor);
  }
}
