/* Classes emitted as consumer styling seams, unstyled by styles.css on
 * purpose. Published as docs/theming.md's "Hook-only classes" table — keep
 * the two in sync by hand; the class-contract gate cannot read prose. */
export const HOOK_ONLY_CLASSES = [
  "meteo-speed",
  "meteo-temperature",
  "meteo-pressure",
  "meteo-grid-label",
  "meteo-tick",
  "meteo-wind-gap",
  "meteo-wind-vane-calm",
  "meteo-wind-vane-unknown",
  "meteo-wind-dial",
  "meteo-wind-dial-bezel",
  "meteo-wind-needle",
  "meteo-current-observed",
  "meteo-current-chill",
  "meteo-current-flank-gust",
  "meteo-current-flank-lull",
  "meteo-station-card-identity",
  "meteo-station-card-elevation",
  "meteo-station-card-source",
  "meteo-station-table-time",
  "meteo-strip-time",
  "meteo-air-corner",
  "meteo-compass-fan",
] as const;
