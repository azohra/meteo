/**
 * Shared UI copy for interactive `@azohra/meteo.briefing` views (React and
 * custom elements). Touch-safe phrasing and Canadian English live here once so
 * both bindings stay aligned without duplicating prose.
 */

export const BRIEFING_STRINGS = {
  // Status & lifecycle states
  loading: "Loading forecast…",
  unavailable: "Forecast unavailable.",
  emptyForecast: "No forecast loaded.",
  emptyMeteogram: "No forecast profile loaded for Meteogram.",
  emptySounding: "No sounding hour available.",
  emptyHodograph: "No hodograph hour available.",
  emptyCompare: "No models available to compare.",
  emptySites: "No sites available.",

  // Touch-safe inspection hints
  meteogramHint: "Hover or tap to inspect hours and altitudes; select to pin.",
  soundingHint: "Hover or tap column to inspect temperature, buoyancy, and winds.",
  hodographHint: "Hover or tap wind points to inspect level speed and shear.",
  compareHint: "Select a row to switch models.",

  // Pin, controls, and badges
  pinned: "Pinned",
  liveStation: "Live station",
  noAlerts: "no alerts",

  // Cross-model agreement verdicts
  agreementWindow: "Models agree: thermal window",
  agreementSplit: "Models split on thermal window",
  agreementQuiet: "Models agree: quiet",
  agreementUnclear: "Model agreement unavailable",

  // Section titles
  soundingTitle: "Sounding",
  hodographTitle: "Hodograph",
  compareTitle: "Model comparison",
  siteOverviewTitle: "Site overview",
  soundingAndHodographToggle: "Sounding & Hodograph",
} as const;

export function triggerHint(triggerLabel: string): string {
  const clean = triggerLabel.replace(/^Tc\s+/i, "");
  return `Trigger ${clean} — hover or tap column to read level data.`;
}

export function meteogramStageAriaLabel(siteName: string): string {
  return `Interactive Meteogram for ${siteName}. Use Left and Right arrows to change hour, Up and Down arrows to step wind levels, Escape to unpin.`;
}

export function soundingStageAriaLabel(siteName: string): string {
  return `Interactive sounding for ${siteName}. Use Up and Down arrows to step altitudes, Escape to unpin.`;
}

export function hodographStageAriaLabel(siteName: string): string {
  return `Interactive hodograph for ${siteName}. Use Up and Down arrows to step wind levels, Escape to unpin.`;
}

export function compareRowAriaLabel(modelLabel: string): string {
  return `Select model ${modelLabel}`;
}

export function briefingEmptyMessage(
  state:
    | {
        status?: "idle" | "loading" | "ready" | "error";
        error?: { message: string } | null;
      }
    | null
    | undefined,
  fallback: string,
): string {
  if (state?.status === "loading") return BRIEFING_STRINGS.loading;
  if (state?.error) {
    return state.error.message
      ? `${BRIEFING_STRINGS.unavailable} ${state.error.message}`
      : BRIEFING_STRINGS.unavailable;
  }
  return fallback;
}

export function briefingEmptyRole(
  state:
    | {
        status?: "idle" | "loading" | "ready" | "error";
        error?: { message: string } | null;
      }
    | null
    | undefined,
): "alert" | "status" | "note" {
  if (state?.error) return "alert";
  if (state?.status === "loading") return "status";
  return "note";
}
