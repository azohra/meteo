"use client";
import { useId, useMemo, useRef } from "react";
import {
  buildKeySpec,
  type KeySpec,
  type KeySpecOptions,
  type MeteogramScene,
} from "../../scene/index.js";
import { MeteogramKeySvg } from "../lib/svg-views.js";
import { useMeasuredWidth } from "../lib/use-measured-width.js";

export interface MeteogramKeyProps {
  /** Scene to derive the key from via `buildKeySpec(scene, keyOptions)`. */
  scene?: MeteogramScene | null;
  /** Prebuilt `KeySpec`; takes precedence over `scene`. */
  spec?: KeySpec | null;
  /** Options forwarded to `buildKeySpec` when `scene` is passed. */
  keyOptions?: KeySpecOptions;
  /** Maximum SVG width in px; wraps key entries onto multiple rows when set. Defaults to container width. */
  maxWidthPx?: number;
  /** Include the embedded SVG `<style>` block (default true). */
  includeStylesheet?: boolean;
  className?: string;
}

/**
 * Responsive legend component for a Meteogram scene or `KeySpec`, rendering
 * real dash patterns, ramp chips, and stability classes directly from the scene.
 */
export function MeteogramKey(props: MeteogramKeyProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const spec = useMemo<KeySpec | null>(() => {
    if (props.spec) return props.spec;
    if (props.scene) return buildKeySpec(props.scene, props.keyOptions);
    return null;
  }, [props.spec, props.scene, props.keyOptions]);

  const measuredWidth = useMeasuredWidth(wrapRef, {
    fallbackWidth: 720,
    fixedWidth: props.maxWidthPx,
    enabled: spec !== null,
  });
  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const idPrefix = `meteo-gram-key-${reactId}`;

  if (!spec) return null;

  return (
    <div ref={wrapRef} className={`meteo-briefing-key ${props.className ?? ""}`.trim()}>
      <MeteogramKeySvg
        spec={spec}
        idPrefix={idPrefix}
        maxWidthPx={props.maxWidthPx ?? measuredWidth}
        includeStylesheet={props.includeStylesheet}
      />
    </div>
  );
}
