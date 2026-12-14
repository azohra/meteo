import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  ACCENT,
  ACCENT_INK,
  ACCENT_STRONG,
  CODE_BG,
  codeSegments,
  DISPLAY,
  esc,
  HALO,
  INK,
  INK_MUTE,
  INK_SOFT,
  MONO,
  paper,
  placeChart,
  round,
  RULE,
  RULE_STRONG,
  splitLightDark,
  STRIP_BG,
  SURFACE,
  SURFACE_ACCENT,
  SURFACE_SUNKEN,
  t,
} from "./compose-helpers.mjs";
import { measureText, wrapText } from "./fonts.mjs";

const FRAME_MARGIN = 30;
/* Figures sit in the docs content column (about 640 CSS px); a body near
   720 units keeps 12-unit labels legible there. */
const COLUMN_CHART_WIDTH = 720;

function wrapped(x, y, lines, o, lineHeight) {
  return lines.map((line, index) => t(x, y + index * lineHeight, line, o)).join("\n  ");
}

export function frame({
  id,
  title,
  lesson,
  caption,
  units,
  description,
  bodyWidth,
  bodyHeight,
  body,
}) {
  const width = bodyWidth + FRAME_MARGIN * 2;
  const textWidth = width - FRAME_MARGIN * 2;

  const lessonLines = wrapText(lesson, textWidth, {
    family: "ibm-plex-sans",
    weight: 400,
    size: 13,
  });
  const captionLines = wrapText(caption, textWidth, {
    family: "ibm-plex-sans",
    weight: 400,
    size: 11,
  });

  let y = FRAME_MARGIN + 24;
  const header = [];
  header.push(
    t(FRAME_MARGIN, y, title.toUpperCase(), { font: DISPLAY, size: 25, weight: 800, ls: 0.5 }),
  );
  y += 22;
  header.push(wrapped(FRAME_MARGIN, y, lessonLines, { size: 13, fill: INK_SOFT }, 19));
  y += (lessonLines.length - 1) * 19 + 15;
  header.push(`<path d="M${FRAME_MARGIN} ${y}h${textWidth}" stroke="${RULE}" stroke-width="1.5"/>`);
  y += 18;

  const bodyTop = y;
  y += bodyHeight + 20;
  const footer = [];
  footer.push(
    `<path d="M${FRAME_MARGIN} ${y}h${textWidth}" stroke="${RULE}" stroke-opacity=".6"/>`,
  );
  y += 19;
  footer.push(wrapped(FRAME_MARGIN, y, captionLines, { size: 11, fill: INK_MUTE }, 16));
  y += (captionLines.length - 1) * 16;
  if (units) {
    y += 18;
    footer.push(t(FRAME_MARGIN, y, units, { font: MONO, size: 9.5, fill: INK_MUTE }));
  }
  const height = y + FRAME_MARGIN - 6;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${round(width)} ${round(height)}" role="img" aria-labelledby="${id}-title ${id}-description">
  <title id="${id}-title">${esc(title)}</title>
  <desc id="${id}-description">${esc(description)}</desc>
  ${paper(id, round(width), round(height), 14)}
  ${header.join("\n  ")}
  <g transform="translate(${FRAME_MARGIN} ${round(bodyTop)})">
  ${body}
  </g>
  ${footer.join("\n  ")}
</svg>
`;
}

function flowMarker(id) {
  return `<defs><marker id="${id}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0 L10 5 L0 10 Z" fill="${INK_SOFT}"/></marker></defs>`;
}

function chip(cx, cy, label, { fill = ACCENT, r = 9, ink = ACCENT_INK } = {}) {
  return `<circle cx="${round(cx)}" cy="${round(cy)}" r="${r}" fill="${fill}" stroke="${HALO}" stroke-width="1.5"/>
  ${t(cx, cy + 3.5, String(label), { font: MONO, size: 11, weight: 800, fill: ink, anchor: "middle" })}`;
}

function panelChip(x, y, letter) {
  return `<rect x="${x}" y="${y}" width="24" height="24" fill="${ACCENT}"/>
  ${t(x + 12, y + 17, letter, { font: MONO, size: 13, weight: 800, fill: ACCENT_INK, anchor: "middle" })}`;
}

function legendRows(rows, width, top = 0) {
  const spec = { family: "ibm-plex-mono", weight: 400, size: 12 };
  const parts = [];
  let y = top;
  for (const row of rows) {
    const lines = wrapText(row.text, width - 30, spec);
    parts.push(chip(10, y + 4, row.n, row.muted ? { fill: INK_MUTE, ink: SURFACE } : {}));
    parts.push(wrapped(30, y + 8, lines, { font: MONO, size: 12, fill: INK }, 17));
    y += lines.length * 17 + 8;
  }
  return { markup: parts.join("\n  "), height: y - top };
}

function ledgerRows(rows, width, top = 0) {
  const spec = { family: "ibm-plex-mono", weight: 400, size: 12 };
  const termWidth = 150;
  const parts = [];
  let y = top;
  for (const row of rows) {
    const lines = wrapText(row.text, width - termWidth - 12, spec);
    parts.push(t(0, y + 8, row.term, { font: MONO, size: 12, weight: 700, fill: INK_SOFT }));
    parts.push(wrapped(termWidth, y + 8, lines, { font: MONO, size: 12, fill: INK }, 17));
    y += lines.length * 17 + 7;
  }
  return { markup: parts.join("\n  "), height: y - top };
}

function mountChart(rendered, x, y) {
  const { scene, svg } = rendered;
  const chart = { svg, width: scene.width, height: scene.height };
  return placeChart(chart, { x, y, width: scene.width }).markup;
}

function onlyOverlays(DEFAULT_OVERLAYS, ...enabled) {
  const selected = new Set(enabled);
  return Object.fromEntries(
    Object.keys(DEFAULT_OVERLAYS).map((name) => [name, selected.has(name)]),
  );
}

const localTime = (local) => local.slice(11, 16);
const localeRound = (value) => Math.round(value).toLocaleString("en-CA");

async function composeTwoTransports(ctx) {
  const idxPath = join(ctx.root, "grib", "test", "fixtures-idx", "hrrr.t12z.wrfprsf24.excerpt.idx");
  const idxLines = readFileSync(idxPath, "utf-8")
    .trim()
    .split("\n")
    .map((line) => line.split(":"));

  const wanted = [
    { varName: "HGT", level: "850 mb", label: "HGT:850 mb" },
    { varName: "UGRD", level: "850 mb", label: "UGRD:850 mb" },
    { varName: "TMP", level: "2 m above ground", label: "TMP:2 m" },
    { varName: "DPT", level: "2 m above ground", label: "DPT:2 m" },
  ];
  const records = wanted.map(({ varName, level, label }) => {
    const line = idxLines.find((fields) => fields[3] === varName && fields[4] === level);
    if (!line) throw new Error(`record ${varName}:${level} missing from ${idxPath}`);
    return { label, record: Number(line[0]), offset: Number(line[1]) };
  });
  const runStamp = idxLines[0][2].replace("d=", "");
  const runLabel = `${runStamp.slice(0, 4)}-${runStamp.slice(4, 6)}-${runStamp.slice(6, 8)} ${runStamp.slice(8, 10)}Z`;
  const maxOffset = Math.max(...idxLines.map((fields) => Number(fields[1])));
  const fileFloorMb = Math.round(maxOffset / 1e6);
  const bytes = (offset) => offset.toLocaleString("en-CA");

  const W = COLUMN_CHART_WIDTH;
  const BAR_LEFT = 0;
  const BAR_RIGHT = W;
  const hits = records.map((record, index) => ({
    ...record,
    n: index + 1,
    x: BAR_LEFT + (record.offset / maxOffset) * (BAR_RIGHT - BAR_LEFT),
  }));
  for (let i = 1; i < hits.length; i += 1) {
    if (hits[i].x - hits[i - 1].x < 26) hits[i] = { ...hits[i], x: hits[i - 1].x + 26 };
  }
  /* Keep the last chip and bar inside the body when the nudge pushes it. */
  const overflow = Math.max(0, hits[hits.length - 1].x - (BAR_RIGHT - 10));
  for (const hit of hits) hit.x -= overflow;

  const numChip = (cx, cy, n) =>
    `<circle cx="${round(cx)}" cy="${round(cy)}" r="8" fill="${SURFACE}" stroke="${ACCENT}" stroke-width="1.4"/>
  ${t(cx, cy + 4, String(n), { font: MONO, size: 11, weight: 700, fill: ACCENT_STRONG, anchor: "middle" })}`;

  const B = 424; // top of panel B
  const stepTop = B + 72;
  const gribBox = (x, dropped = false) =>
    dropped
      ? `<rect x="${x}" y="${stepTop}" width="84" height="80" fill="${SURFACE}" stroke="${RULE}" stroke-width="1.2" stroke-dasharray="4 4" opacity=".55"/>`
      : `<rect x="${x}" y="${stepTop}" width="84" height="80" fill="${SURFACE}" stroke="${RULE_STRONG}" stroke-width="1.4"/>`;

  const site = (cx, cy) =>
    `<circle cx="${cx}" cy="${cy}" r="3.4" fill="${ACCENT}"/><circle cx="${cx}" cy="${cy}" r="7" fill="none" stroke="${ACCENT}" stroke-width="1" opacity=".5"/>`;

  const note = (x, y, text, anchor) =>
    t(x, y, text, { size: 11, fill: INK_MUTE, ...(anchor ? { anchor } : {}) });

  /* Three equal step columns across panel B. */
  const col = (i) => W / 6 + (i * W) / 3;
  const step = (
    i,
    label,
    lines,
  ) => `${t(col(i), stepTop - 14, label, { font: DISPLAY, size: 14, weight: 800, ls: 0.56, anchor: "middle" })}
  ${lines.map((line, k) => note(col(i), stepTop + 102 + k * 15, line, "middle")).join("\n  ")}`;
  const stepArrow = (i) =>
    `<path d="M${round(col(i) + 56)} ${stepTop + 40} H${round(col(i + 1) - 56)}" stroke="${INK_SOFT}" stroke-width="1.5" fill="none" marker-end="url(#two-transports-head)"/>`;

  const RANGE_BOX = { x: W / 2 - 200, y: 322, w: 400, h: 58 };
  const statsTop = stepTop + 172;

  const body = `${flowMarker("two-transports-head")}
  ${panelChip(0, 0, "A")}
  ${t(34, 18, "INDEXED BYTE RANGES", { font: DISPLAY, size: 18, weight: 800, ls: 0.36 })}
  ${t(W, 17, "NOAA · HRRR, GFS", { font: MONO, size: 12, fill: INK_MUTE, anchor: "end" })}
  <line x1="0" y1="34" x2="${W}" y2="34" stroke="${RULE_STRONG}" stroke-width="1.2"/>

  <rect x="0" y="50" width="300" height="130" fill="${STRIP_BG}" stroke="${RULE}"/>
  ${t(14, 72, ".idx SIDECAR · PLAIN TEXT, FREE", { font: MONO, size: 12, weight: 700, ls: 0.55 })}
  ${hits
    .map(
      (hit, index) => `${numChip(24, 94 + index * 22, hit.n)}
  ${t(40, 98 + index * 22, hit.label, { font: MONO, size: 12, fill: INK_SOFT })}
  ${t(140, 98 + index * 22, `byte ${bytes(hit.offset)}`, { font: MONO, size: 12, fill: INK_MUTE })}`,
    )
    .join("\n  ")}
  ${note(320, 108, "the index alone places records")}
  ${note(320, 124, `beyond byte ${bytes(maxOffset)}, over ${fileFloorMb} MB`)}

  ${t(0, 210, `hrrr.t12z.wrfprsf24.grib2 · run ${runLabel} · one record per field and level`, { font: MONO, size: 12, weight: 600, fill: INK_SOFT })}
  <rect x="${BAR_LEFT}" y="236" width="${BAR_RIGHT - BAR_LEFT}" height="36" fill="${SURFACE_SUNKEN}" stroke="${RULE}" stroke-width=".7"/>
  ${hits
    .map(
      (hit) => `${numChip(hit.x, 225, hit.n)}
  <rect x="${round(hit.x - 4.5)}" y="236" width="9" height="36" fill="${ACCENT}" stroke="${ACCENT_STRONG}" stroke-width=".8"/>`,
    )
    .join("\n  ")}
  ${note(0, 292, "unshaded bytes never leave NOAA's bucket")}

  ${hits
    .map((hit) => {
      const cx = W / 2;
      const endX = cx + 60 + (hit.x - cx) / 6;
      return `<path d="M${round(hit.x)} 272 C${round(hit.x)} 294 ${round((hit.x + endX) / 2)} 300 ${round(endX)} ${RANGE_BOX.y - 4}" stroke="${INK_SOFT}" stroke-width="1.5" fill="none" marker-end="url(#two-transports-head)"/>`;
    })
    .join("\n  ")}

  <rect x="${RANGE_BOX.x}" y="${RANGE_BOX.y}" width="${RANGE_BOX.w}" height="${RANGE_BOX.h}" fill="${SURFACE}" stroke="${RULE_STRONG}" stroke-width="1.2"/>
  ${t(W / 2, RANGE_BOX.y + 23, "ONE RANGE REQUEST PER NEEDED RECORD", { font: DISPLAY, size: 15, weight: 800, ls: 0.45, anchor: "middle" })}
  ${t(W / 2, RANGE_BOX.y + 43, "only requested byte ranges transfer over the network", { size: 12, fill: INK_SOFT, anchor: "middle" })}

  ${panelChip(0, B, "B")}
  ${t(34, B + 18, "WHOLE-DOMAIN STREAM", { font: DISPLAY, size: 18, weight: 800, ls: 0.36 })}
  ${t(W, B + 17, "ECCC · HRDPS, RDPS, GDPS, REPS, GEPS; Datamart has no index", { font: MONO, size: 12, fill: INK_MUTE, anchor: "end" })}
  <line x1="0" y1="${B + 34}" x2="${W}" y2="${B + 34}" stroke="${RULE_STRONG}" stroke-width="1.2"/>

  ${step(0, "1 · FETCH", ["the whole domain,", "one message per file"])}
  ${gribBox(round(col(0) - 42))}
  ${[16, 30, 44, 58]
    .map(
      (dy) =>
        `<line x1="${round(col(0) - 34)}" y1="${stepTop + dy}" x2="${round(col(0) + 34)}" y2="${stepTop + dy}" stroke="${RULE}" stroke-width=".8" opacity=".8"/>`,
    )
    .join("\n  ")}
  ${stepArrow(0)}

  ${step(1, "2 · SAMPLE IN MEMORY", ["read once; keep only the", "catalogued launch cells"])}
  ${gribBox(round(col(1) - 42))}
  ${site(round(col(1) - 20), stepTop + 22)}
  ${site(round(col(1) + 12), stepTop + 34)}
  ${site(round(col(1) - 10), stepTop + 56)}
  ${site(round(col(1) + 24), stepTop + 64)}
  ${stepArrow(1)}

  ${step(2, "3 · DROP", ["released before the", "next fetch begins"])}
  ${gribBox(round(col(2) - 42), true)}

  ${t(W / 2, stepTop + 148, "repeat, file after file, through the run; memory never holds more than a handful of files", { font: MONO, size: 12, weight: 600, fill: INK_SOFT, anchor: "middle" })}

  <line x1="0" y1="${statsTop - 8}" x2="${W}" y2="${statsTop - 8}" stroke="${RULE}" stroke-width="1"/>
  ${t(0, statsTop + 28, "4–8 GiB", { font: DISPLAY, size: 28, weight: 800, ls: 0.28 })}
  ${note(190, statsTop + 18, "moved per deterministic run;")}
  ${note(190, statsTop + 33, "~9 GiB REPS · ~14 GiB GEPS")}
  ${t(0, statsTop + 76, "kilobytes kept", { font: DISPLAY, size: 28, weight: 800, ls: 0.28 })}
  ${note(190, statsTop + 66, "per site and run: the profile JSON")}
  ${note(190, statsTop + 81, "is the published output")}`;

  return frame({
    id: "two-transports",
    title: "NOAA range fetches vs. ECCC streams",
    lesson:
      "NOAA exposes indexed byte ranges while ECCC publishes whole files, so each builder follows its provider's transport contract.",
    description: `A comparison of NOAA indexed byte ranges and ECCC whole-domain streaming. Four HRRR records are located at byte offsets from the ${runLabel} index; ECCC builders stream one file at a time, sample configured sites, and discard the file.`,
    caption:
      "HRRR record offsets come from an archived 12Z .idx file; per-run ECCC volumes come from measured pipeline runs.",
    units: "byte offsets and transferred GiB where labelled",
    bodyWidth: W,
    bodyHeight: statsTop + 88,
    body,
  });
}

const DEG = Math.PI / 180;

/* Orthographic projection for the schematic globe: view-centred, with a
   visibility flag so graticule paths break cleanly at the limb. */
function orthographic(centerLat, centerLon, radius, cx, cy) {
  const sinC = Math.sin(centerLat * DEG);
  const cosC = Math.cos(centerLat * DEG);
  return (lat, lon) => {
    const phi = lat * DEG;
    const dLon = (lon - centerLon) * DEG;
    const cosPhi = Math.cos(phi);
    const sinPhi = Math.sin(phi);
    return {
      x: cx + radius * cosPhi * Math.sin(dLon),
      y: cy - radius * (cosC * sinPhi - sinC * cosPhi * Math.cos(dLon)),
      visible: sinC * sinPhi + cosC * cosPhi * Math.cos(dLon) > 0.001,
    };
  };
}

function arcPath(points, close = false) {
  let d = "";
  let pen = false;
  for (const point of points) {
    if (!point.visible) {
      pen = false;
      continue;
    }
    d += `${pen ? "L" : "M"}${round(point.x)} ${round(point.y)}`;
    pen = true;
  }
  return d === "" ? "" : d + (close ? "Z" : "");
}

async function composeRotatedGrid(ctx) {
  const { fromRotated, nearestGridpoint, parseFields, parseGrid, splitMessages, toRotated } =
    await ctx.importPackage("grib");
  const fixturePath = join(ctx.root, "grib", "test", "fixtures", "hrdps-continental-tmp-2m.grib2");
  const field = parseFields(splitMessages(new Uint8Array(readFileSync(fixturePath)))[0])[0];
  const grid = parseGrid(field.section3);
  if (grid.kind !== "rotated") {
    throw new Error(
      "[rotated-grid] the HRDPS continental fixture no longer parses as template 3.1",
    );
  }

  const launch = { latitude: 49.3634, longitude: -117.2361 };
  const nearest = nearestGridpoint(grid, launch.latitude, launch.longitude);
  const rot = toRotated(
    launch.latitude,
    launch.longitude,
    grid.southPoleLatitude,
    grid.southPoleLongitude,
  );
  const signed = (lon) => ((lon + 540) % 360) - 180;
  const poleLon = signed(grid.southPoleLongitude);
  const rotLon0 = signed(grid.longitudeOfFirstGridPoint);
  const rotLat0 = grid.latitudeOfFirstGridPoint;
  const di = grid.iDirectionIncrement;
  const dj = grid.jDirectionIncrement;
  const iFrac = (rot.longitude - rotLon0) / di;
  const jFrac = (rot.latitude - rotLat0) / dj;
  const iIndex = nearest.index % grid.ni;
  const jIndex = Math.floor(nearest.index / grid.ni);
  if (Math.round(iFrac) !== iIndex || Math.round(jFrac) !== jIndex) {
    throw new Error(
      "[rotated-grid] the analytic inverse and nearestGridpoint disagree on the cell",
    );
  }
  if (jIndex * grid.ni + iIndex !== nearest.index) {
    throw new Error("[rotated-grid] the storage-order index no longer decomposes as j * ni + i");
  }
  const kmPerDeg = (grid.earthRadiusM * Math.PI) / 180 / 1000;
  const cosLat = Math.cos(launch.latitude * DEG);
  const dxKm = signed(nearest.longitude - launch.longitude) * kmPerDeg * cosLat;
  const dyKm = (nearest.latitude - launch.latitude) * kmPerDeg;
  if (Math.abs(Math.hypot(dxKm, dyKm) - nearest.distanceKm) > 0.005) {
    throw new Error("[rotated-grid] the drawn residual does not reproduce the reported distanceKm");
  }
  const deg = (value, digits = 4) => `${value.toFixed(digits)}°`;
  /* Labels sit over graticule strokes throughout; a paper-coloured halo
     keeps them legible without erasing the geometry beneath. */
  const haloT = (x, y, content, o = {}) =>
    t(x, y, content, o).replace(
      "<text ",
      `<text stroke="${HALO}" stroke-width="3" paint-order="stroke" `,
    );

  /* ── Panel A: the two graticules on a schematic globe ── */
  const gx = 210;
  const gy = 232;
  const R = 168;
  const project = orthographic(10, -114, R, gx, gy);
  const truePaths = [];
  for (let lat = -60; lat <= 80; lat += 20) {
    const pts = [];
    for (let lon = -180; lon <= 180; lon += 3) pts.push(project(lat, lon));
    truePaths.push(arcPath(pts));
  }
  for (let lon = -180; lon < 180; lon += 30) {
    const pts = [];
    for (let lat = -88; lat <= 88; lat += 3) pts.push(project(lat, lon));
    truePaths.push(arcPath(pts));
  }
  const rotatedSample = (rlat, rlon) => {
    const geo = fromRotated(rlat, rlon, grid.southPoleLatitude, grid.southPoleLongitude);
    return project(geo.latitude, geo.longitude);
  };
  const rotatedPaths = [];
  for (let rlat = -60; rlat <= 80; rlat += 20) {
    if (rlat === 0) continue;
    const pts = [];
    for (let rlon = -180; rlon <= 180; rlon += 3) pts.push(rotatedSample(rlat, rlon));
    rotatedPaths.push(arcPath(pts));
  }
  for (let rlon = -180; rlon < 180; rlon += 30) {
    const pts = [];
    for (let rlat = -88; rlat <= 88; rlat += 3) pts.push(rotatedSample(rlat, rlon));
    rotatedPaths.push(arcPath(pts));
  }
  const equatorPts = [];
  for (let rlon = -180; rlon <= 180; rlon += 2) equatorPts.push(rotatedSample(0, rlon));
  const rotLon1 = rotLon0 + (grid.ni - 1) * di;
  const rotLat1 = rotLat0 + (grid.nj - 1) * dj;
  const domainPts = [];
  for (let rlon = rotLon0; rlon <= rotLon1; rlon += 0.75)
    domainPts.push(rotatedSample(rotLat0, rlon));
  for (let rlat = rotLat0; rlat <= rotLat1; rlat += 0.75)
    domainPts.push(rotatedSample(rlat, rotLon1));
  for (let rlon = rotLon1; rlon >= rotLon0; rlon -= 0.75)
    domainPts.push(rotatedSample(rotLat1, rlon));
  for (let rlat = rotLat1; rlat >= rotLat0; rlat -= 0.75)
    domainPts.push(rotatedSample(rlat, rotLon0));
  const pole = project(grid.southPoleLatitude, poleLon);
  const northPole = project(90, 0);
  const launchOnGlobe = project(launch.latitude, launch.longitude);
  const domainLabelAt = rotatedSample(rotLat0, (rotLon0 + rotLon1) / 2);

  const panelA = `${panelChip(24, 8, "A")}
  ${t(58, 26, "TRUE AND ROTATED GRATICULES", { font: DISPLAY, size: 18, weight: 800, ls: 0.36 })}
  ${t(430, 25, "schematic globe", { font: MONO, size: 11, fill: INK_MUTE, anchor: "end" })}
  <line x1="24" y1="42" x2="430" y2="42" stroke="${RULE_STRONG}" stroke-width="1.2"/>
  <circle cx="${gx}" cy="${gy}" r="${R}" fill="${SURFACE}" stroke="${RULE_STRONG}" stroke-width="1.5"/>
  <path d="${truePaths.join(" ")}" fill="none" stroke="${RULE_STRONG}" stroke-width=".7" stroke-opacity=".5"/>
  <path d="${rotatedPaths.join(" ")}" fill="none" stroke="${INK_SOFT}" stroke-width=".9" stroke-dasharray="4 3"/>
  <path d="${arcPath(equatorPts)}" fill="none" stroke="${ACCENT_STRONG}" stroke-width="1.7" stroke-dasharray="7 4"/>
  <path d="${arcPath(domainPts, true)}" fill="${ACCENT}" fill-opacity=".2" stroke="${ACCENT_STRONG}" stroke-width="1.4"/>
  ${northPole.visible ? haloT(northPole.x, northPole.y - 6, "N", { font: MONO, size: 10, weight: 700, fill: INK_SOFT, anchor: "middle" }) : ""}
  ${haloT(domainLabelAt.x, domainLabelAt.y + 16, "HRDPS domain", { font: MONO, size: 10, weight: 700, fill: ACCENT_STRONG, anchor: "middle" })}
  <circle cx="${round(launchOnGlobe.x)}" cy="${round(launchOnGlobe.y)}" r="3.4" fill="${ACCENT}" stroke="${HALO}" stroke-width="1.2"/>
  ${haloT(launchOnGlobe.x - 9, launchOnGlobe.y + 3.5, "launch", { font: MONO, size: 10, weight: 700, fill: INK, anchor: "end" })}
  <path d="M${round(pole.x)} ${round(pole.y - 6)} L${round(pole.x + 6)} ${round(pole.y)} L${round(pole.x)} ${round(pole.y + 6)} L${round(pole.x - 6)} ${round(pole.y)} Z" fill="${ACCENT_STRONG}" stroke="${HALO}" stroke-width="1.2"/>
  ${haloT(pole.x + 11, pole.y - 1, "rotated south pole", { font: MONO, size: 10, weight: 700, fill: INK })}
  ${haloT(pole.x + 11, pole.y + 12, `${deg(grid.southPoleLatitude)}, ${deg(poleLon)}`, { font: MONO, size: 9.5, fill: INK_MUTE })}
  <path d="M40 428 h26" stroke="${RULE_STRONG}" stroke-width="1.4"/>
  ${t(76, 432, "true graticule · solid", { font: MONO, size: 11, fill: INK_SOFT })}
  <path d="M40 446 h26" stroke="${INK_SOFT}" stroke-width="1.2" stroke-dasharray="4 3"/>
  ${t(76, 451, "rotated graticule · dashed · heavy dash: rotated equator", { font: MONO, size: 11, fill: INK_SOFT })}`;

  /* ── Panel B: the inverse at the launch, gridlines mapped through fromRotated ── */
  const bx = 470;
  const bw = 510;
  const bTop = 58;
  const bh = 282;
  const bcx = bx + bw / 2;
  const bcy = bTop + bh / 2;
  const S = 2700;
  const loc = (lat, lon) => ({
    x: bcx + signed(lon - launch.longitude) * cosLat * S,
    y: bcy - (lat - launch.latitude) * S,
  });
  const patch = [];
  patch.push(
    `<clipPath id="rotated-grid-patch"><rect x="${bx}" y="${bTop}" width="${bw}" height="${bh}"/></clipPath>`,
  );
  patch.push(
    `<rect x="${bx}" y="${bTop}" width="${bw}" height="${bh}" fill="${SURFACE}" stroke="${RULE_STRONG}" stroke-width="1.2"/>`,
  );
  const clipped = [];
  for (const lat of [49.3, 49.35, 49.4]) {
    const y = round(loc(lat, launch.longitude).y);
    clipped.push(
      `<path d="M${bx} ${y} h${bw}" stroke="${RULE_STRONG}" stroke-width=".7" stroke-opacity=".55"/>`,
    );
    clipped.push(
      haloT(bx + 6, y - 4, `${lat.toFixed(2)}°N`, { font: MONO, size: 9, fill: INK_MUTE }),
    );
  }
  for (const lon of [-117.3, -117.25, -117.2, -117.15]) {
    const x = round(loc(launch.latitude, lon).x);
    clipped.push(
      `<path d="M${x} ${bTop} v${bh}" stroke="${RULE_STRONG}" stroke-width=".7" stroke-opacity=".55"/>`,
    );
    clipped.push(
      haloT(x + 3, bTop + bh - 6, `${Math.abs(lon).toFixed(2)}°W`, {
        font: MONO,
        size: 9,
        fill: INK_MUTE,
      }),
    );
  }
  const rotatedLocal = (rlat, rlon) => {
    const geo = fromRotated(rlat, rlon, grid.southPoleLatitude, grid.southPoleLongitude);
    return loc(geo.latitude, geo.longitude);
  };
  const polyline = (pts) =>
    pts.map((p, index) => `${index === 0 ? "M" : "L"}${round(p.x)} ${round(p.y)}`).join("");
  const meridianTopX = new Map();
  for (let i = iIndex - 6; i <= iIndex + 6; i += 1) {
    const rlon = rotLon0 + i * di;
    const pts = [];
    for (let rlat = rot.latitude - 0.11; rlat <= rot.latitude + 0.11; rlat += 0.02) {
      pts.push(rotatedLocal(rlat, rlon));
    }
    clipped.push(
      `<path d="${polyline(pts)}" fill="none" stroke="${INK_SOFT}" stroke-width="1" stroke-dasharray="5 3"/>`,
    );
    const top = pts.reduce((best, p) =>
      Math.abs(p.y - (bTop + 16)) < Math.abs(best.y - (bTop + 16)) ? p : best,
    );
    meridianTopX.set(i, top.x);
  }
  const parallelRightY = new Map();
  for (let j = jIndex - 5; j <= jIndex + 5; j += 1) {
    const rlat = rotLat0 + j * dj;
    const pts = [];
    for (let rlon = rot.longitude - 0.16; rlon <= rot.longitude + 0.16; rlon += 0.02) {
      pts.push(rotatedLocal(rlat, rlon));
    }
    clipped.push(
      `<path d="${polyline(pts)}" fill="none" stroke="${INK_SOFT}" stroke-width="1" stroke-dasharray="5 3"/>`,
    );
    const rightTarget = bx + bw - 24;
    const right = pts.reduce((best, p) =>
      Math.abs(p.x - rightTarget) < Math.abs(best.x - rightTarget) ? p : best,
    );
    parallelRightY.set(j, right.y);
  }
  for (const i of [iIndex - 2, iIndex, iIndex + 2]) {
    const x = meridianTopX.get(i);
    clipped.push(
      haloT(x + 4, bTop + 16, i === iIndex ? `i ${i}` : String(i), {
        font: MONO,
        size: 9.5,
        weight: i === iIndex ? 700 : 400,
        fill: i === iIndex ? ACCENT_STRONG : INK_MUTE,
      }),
    );
  }
  for (const j of [jIndex - 2, jIndex, jIndex + 2]) {
    const y = parallelRightY.get(j);
    clipped.push(
      haloT(bx + bw - 8, y - 4, j === jIndex ? `j ${j}` : String(j), {
        font: MONO,
        size: 9.5,
        weight: j === jIndex ? 700 : 400,
        fill: j === jIndex ? ACCENT_STRONG : INK_MUTE,
        anchor: "end",
      }),
    );
  }
  for (let i = iIndex - 6; i <= iIndex + 6; i += 1) {
    for (let j = jIndex - 5; j <= jIndex + 5; j += 1) {
      const p = rotatedLocal(rotLat0 + j * dj, rotLon0 + i * di);
      clipped.push(`<circle cx="${round(p.x)}" cy="${round(p.y)}" r="1.8" fill="${INK_MUTE}"/>`);
    }
  }
  const launchAt = loc(launch.latitude, launch.longitude);
  const gridpointAt = loc(nearest.latitude, nearest.longitude);
  clipped.push(
    `<circle cx="${round(gridpointAt.x)}" cy="${round(gridpointAt.y)}" r="6.5" fill="none" stroke="${ACCENT_STRONG}" stroke-width="1.8"/>`,
  );
  clipped.push(
    `<circle cx="${round(launchAt.x)}" cy="${round(launchAt.y)}" r="3.2" fill="${ACCENT}" stroke="${HALO}" stroke-width="1.2"/>`,
  );
  clipped.push(
    `<circle cx="${round(launchAt.x)}" cy="${round(launchAt.y)}" r="15" fill="none" stroke="${ACCENT_STRONG}" stroke-width="1.2"/>`,
  );
  clipped.push(
    haloT(launchAt.x - 24, launchAt.y - 26, `launch -> cell (i ${iIndex}, j ${jIndex})`, {
      font: MONO,
      size: 10,
      weight: 700,
      fill: INK,
      anchor: "end",
    }),
  );
  clipped.push(
    haloT(
      launchAt.x - 24,
      launchAt.y - 12,
      `index ${jIndex} × ${grid.ni} + ${iIndex} = ${nearest.index}`,
      {
        font: MONO,
        size: 10,
        fill: INK_SOFT,
        anchor: "end",
      },
    ),
  );

  /* Magnifier inset: the residual is ~16× smaller than a cell, so it gets
     its own scale, with the zoom factor computed from the two scales. */
  const inW = 212;
  const inH = 136;
  const inX = bx + 20;
  const inY = bTop + bh + 14;
  const insetScale = 470; // px per km
  const zoom = Math.round(insetScale / (S / kmPerDeg));
  const inLaunch = { x: inX + 58, y: inY + 96 };
  const inGrid = { x: inLaunch.x + dxKm * insetScale, y: inLaunch.y - dyKm * insetScale };
  const inset = `<path d="M${round(launchAt.x - 5)} ${round(launchAt.y + 14)} L${round(inX + inW)} ${round(inY)}" stroke="${ACCENT_STRONG}" stroke-width="1" stroke-dasharray="3 3"/>
  <rect x="${inX}" y="${inY}" width="${inW}" height="${inH}" fill="${STRIP_BG}" stroke="${ACCENT_STRONG}" stroke-width="1.3"/>
  ${t(inX + 8, inY + 15, `×${zoom} magnified`, { font: MONO, size: 9.5, weight: 700, fill: ACCENT_STRONG })}
  <path d="M${round(inLaunch.x)} ${round(inLaunch.y)} L${round(inGrid.x)} ${round(inGrid.y)}" stroke="${ACCENT_STRONG}" stroke-width="1.6"/>
  <circle cx="${round(inGrid.x)}" cy="${round(inGrid.y)}" r="6.5" fill="none" stroke="${ACCENT_STRONG}" stroke-width="1.8"/>
  <circle cx="${round(inLaunch.x)}" cy="${round(inLaunch.y)}" r="3.2" fill="${ACCENT}" stroke="${HALO}" stroke-width="1.2"/>
  ${t(inLaunch.x - 6, inLaunch.y + 14, "launch", { font: MONO, size: 9.5, fill: INK_SOFT })}
  ${t(inGrid.x + 10, inGrid.y + 3, "gridpoint", { font: MONO, size: 9.5, fill: INK_SOFT })}
  ${t((inLaunch.x + inGrid.x) / 2 - 8, (inLaunch.y + inGrid.y) / 2 + 12, `distanceKm ${nearest.distanceKm.toFixed(3)} km`, { font: MONO, size: 10, weight: 700, fill: ACCENT_STRONG })}
  <path d="M${inX + inW - 8 - insetScale * 0.1} ${inY + inH - 12} h${round(insetScale * 0.1)}" stroke="${INK}" stroke-width="2"/>
  ${t(inX + inW - 8 - insetScale * 0.05, inY + inH - 18, "100 m", { font: MONO, size: 9, fill: INK_MUTE, anchor: "middle" })}`;

  const panelB = `${panelChip(470, 8, "B")}
  ${t(504, 26, "NEAREST GRIDPOINT AT LAUNCH", { font: DISPLAY, size: 18, weight: 800, ls: 0.36 })}
  ${t(980, 25, `${di.toFixed(4)}° cells · rotated frame`, { font: MONO, size: 11, fill: INK_MUTE, anchor: "end" })}
  <line x1="470" y1="42" x2="980" y2="42" stroke="${RULE_STRONG}" stroke-width="1.2"/>
  ${patch.join("\n  ")}
  <g clip-path="url(#rotated-grid-patch)">
  ${clipped.join("\n  ")}
  </g>
  ${inset}`;

  const rows = [
    {
      term: "grid",
      text:
        `template 3.${grid.gridDefinitionTemplateNumber} rotated latitude-longitude · ` +
        `${grid.ni} × ${grid.nj} points at ${di.toFixed(4)}° rotated spacing ` +
        `(hrdps-continental-tmp-2m.grib2)`,
    },
    {
      term: "rotated pole",
      text:
        `south pole of the rotated frame at ${deg(grid.southPoleLatitude)}, ${deg(poleLon)}: ` +
        `the graticule tilted until the domain lies along the rotated equator`,
    },
    {
      term: "analytic inverse",
      text:
        `toRotated(${deg(launch.latitude)}, ${deg(launch.longitude)}) -> ` +
        `(${deg(rot.latitude)}, ${deg(rot.longitude)}) rotated · ` +
        `i = ${iFrac.toFixed(2)} -> ${iIndex} · j = ${jFrac.toFixed(2)} -> ${jIndex} · ` +
        `index ${nearest.index}`,
    },
    {
      term: "residual",
      text:
        `nearestGridpoint -> ${deg(nearest.latitude)}, ${deg(nearest.longitude)} at ` +
        `distanceKm ${nearest.distanceKm.toFixed(3)} km (returned without throwing so callers can guard out-of-domain sites)`,
    },
  ];
  /* Panels stack for the docs column: A keeps its own coordinates, B is
     shifted from its authored x = 470 to the left edge beneath A. */
  const bodyWidth = 510;
  const aOffsetX = round((bodyWidth - 430) / 2);
  const panelBTop = 478;
  const ledgerTop = panelBTop + 506;
  const ledger = ledgerRows(rows, bodyWidth, ledgerTop);

  return frame({
    id: "rotated-grid",
    title: "Analytic inverse for rotated grids",
    lesson:
      "Rotated grid rows follow a tilted frame: toRotated maps geographic coordinates straight to grid indices and returns the residual distance.",
    description: `Two stacked panels. Above, a schematic globe: the true graticule in solid strokes, the rotated graticule in dashed strokes, the rotated south pole marked at ${deg(grid.southPoleLatitude)}, ${deg(poleLon)}, and the HRDPS continental domain lying along the rotated equator. Below, the neighbourhood of the launch at ${deg(launch.latitude)}, ${deg(launch.longitude)}: dashed rotated gridlines at ${di.toFixed(4)}° spacing tilted against the solid true graticule, the launch mapped by toRotated to rotated (${deg(rot.latitude)}, ${deg(rot.longitude)}), fractional cell (${iFrac.toFixed(2)}, ${jFrac.toFixed(2)}), nearest gridpoint (i ${iIndex}, j ${jIndex}) = storage index ${nearest.index}, with the ${nearest.distanceKm.toFixed(3)} km residual drawn in a magnified inset.`,
    caption:
      "Pole coordinates, grid spacing, indices, and residual distance are decoded directly from a real HRDPS continental GRIB2 message; the globe projection is schematic.",
    units: "coordinates degrees · grid spacing degrees (rotated frame) · residual km and m",
    bodyWidth,
    bodyHeight: ledgerTop + ledger.height,
    body: `<g transform="translate(${aOffsetX} 0)">
  ${panelA}
  </g>
  <g transform="translate(-470 ${panelBTop})">
  ${panelB}
  </g>
  ${ledger.markup}`,
  });
}

async function composeContractAnatomy(ctx) {
  const { p50 } = await ctx.importPackage("briefing/derive");
  const profile = await ctx.loadProfile("convective-cycle");

  let hourIndex = 0;
  let bestWstar = -Infinity;
  profile.hours.forEach((hour, index) => {
    const wstar = p50(hour.derived.thermalVelocityMps);
    if (wstar !== null && wstar > bestWstar) {
      bestWstar = wstar;
      hourIndex = index;
    }
  });
  const hour = profile.hours[hourIndex];
  const show = (value) => JSON.stringify(value, null, 2);

  const segments = [
    {
      path: "schemaVersion · model",
      role: "Check schemaVersion before anything else; model is an open catalogue slug, not a package enum.",
      json: show({ schemaVersion: profile.schemaVersion, model: profile.model }),
    },
    {
      path: "run",
      role: "Publication identity: (referenceTime, generatedAt). Ensemble documents add total membership at run.members.",
      json: show(profile.run),
    },
    {
      path: "site",
      role: "Site identity, coordinates, model terrain (modelElevationM), and optional timezone. Launch elevation is supplied at render time.",
      json: show(profile.site),
    },
    ...(profile.semantics
      ? [
          {
            path: "semantics",
            role: "Optional gust and precipitation meaning, stored with the document; absence creates no default.",
            json: show(profile.semantics),
          },
        ]
      : []),
    {
      path: `hours[${hourIndex}].surface`,
      role: `One of ${profile.hours.length} UTC hours (peak w*). Optional capability fields are omitted rather than set to zero.`,
      json: show({ validAt: hour.validAt, surface: hour.surface }),
    },
    {
      path: `hours[${hourIndex}].levels[0]`,
      role: `First of ${hour.levels.length} ascending pressure levels: height, temperature, moisture, and wind per isobaric coordinate.`,
      json: show(hour.levels[0]),
    },
    {
      path: `hours[${hourIndex}].derived`,
      role: "The pipeline-owned block: boundary-layer top, thermal velocity, cloud base, and the stored 1.0 m/s usable-lift top.",
      json: show(hour.derived),
    },
  ];

  const metaWidth = 260;
  const codeX = metaWidth + 18;
  const codeWidth = 442;
  const roleSpec = { family: "ibm-plex-sans", weight: 400, size: 12 };

  const parts = [];
  let y = 0;
  segments.forEach((segment, index) => {
    if (index > 0) {
      parts.push(
        `<path d="M0 ${round(y)} h${codeX + codeWidth}" stroke="${RULE}" stroke-opacity=".55"/>`,
      );
      y += 14;
    }
    const roleLines = wrapText(segment.role, metaWidth - 8, roleSpec);
    parts.push(
      t(0, y + 14, segment.path, { font: MONO, size: 12.5, weight: 700, fill: ACCENT_STRONG }),
    );
    parts.push(wrapped(0, y + 33, roleLines, { size: 12, fill: INK_SOFT }, 17));
    const metaHeight = 33 + roleLines.length * 17;

    const jsonLines = segment.json.split("\n");
    const monoProbe = { family: "ibm-plex-mono", weight: 400, size: 12 };
    const maxLine = Math.max(...jsonLines.map((line) => measureText(line, monoProbe)));
    const size = Math.min(12, round((12 * (codeWidth - 28)) / Math.max(maxLine, 1)));
    const lineHeight = round(size * 1.45);
    const codeHeight = 24 + jsonLines.length * lineHeight;
    parts.push(
      `<rect x="${codeX}" y="${round(y)}" width="${codeWidth}" height="${round(codeHeight)}" rx="6" fill="${CODE_BG}"/>`,
    );
    jsonLines.forEach((line, lineIndex) => {
      let cx = codeX + 14;
      const spec = { family: "ibm-plex-mono", weight: 400, size };
      for (const segmentPart of codeSegments(line)) {
        parts.push(
          t(cx, y + 18 + lineIndex * lineHeight, segmentPart.text, {
            font: MONO,
            size,
            fill: segmentPart.fill,
          }),
        );
        cx += measureText(segmentPart.text, spec);
      }
    });
    y += Math.max(metaHeight, codeHeight) + 14;
  });

  return frame({
    id: "contract-anatomy",
    title: "Profile document structure",
    lesson:
      "Each site profile is self-describing, pairing schemaVersion, publication identity, site metadata, semantics, and hourly atmospheric profiles.",
    description:
      "Excerpts of a sample profile: schemaVersion and model identity, the run block, the site block with its timezone, semantics, and the peak-w* hour's surface, first level, and derived blocks.",
    caption: `Sample excerpts from hours[${hourIndex}] of ${profile.hours.length}; every hour repeats the surface, levels, and derived structure.`,
    units: "heights m MSL · temperatures °C · wind m/s · pressure Pa",
    bodyWidth: codeX + codeWidth,
    bodyHeight: y - 14,
    body: parts.join("\n  "),
  });
}

async function composeDeriveSinkRate(ctx) {
  const { p50, usableLiftTopM } = await ctx.importPackage("briefing/derive");
  const { xForHour, yForAltitude, DEFAULT_OVERLAYS, TOKEN_DEFAULTS } =
    await ctx.importPackage("briefing/meteogram");
  const SINK_RATE_MS = 2.0;
  const overlays = onlyOverlays(
    DEFAULT_OVERLAYS,
    "boundaryLayerTop",
    "cloudBase",
    "usableLiftTop",
    "launch",
    "thermalStrength",
  );
  const rendered = await ctx.renderScene("convective-cycle", {
    idPrefix: "docs-derive-sink",
    overlays,
    widthPx: COLUMN_CHART_WIDTH,
  });
  const { scene, profile } = rendered;

  const points = [];
  for (const hour of profile.hours) {
    const sceneIndex = scene.hourValidAts.indexOf(hour.validAt);
    if (sceneIndex < 0) continue;
    const boundaryLayerTopM = p50(hour.derived.boundaryLayerTopM);
    const thermalVelocityMps = p50(hour.derived.thermalVelocityMps);
    const cloudBaseM = p50(hour.derived.cloudBaseM);
    if (thermalVelocityMps === null || cloudBaseM === null) continue;
    const levels = hour.levels.flatMap((level) => {
      const heightM = p50(level.heightM);
      return heightM === null ? [] : [{ heightM }];
    });
    const inputs = {
      modelElevationM: profile.site.modelElevationM,
      boundaryLayerTopM,
      thermalVelocityMps,
      cloudBaseM,
      levels,
    };
    const projected = usableLiftTopM(inputs, SINK_RATE_MS);
    if (projected === null) continue;
    const publishedM = p50(hour.derived.usableLiftTopM);
    const reproduced = usableLiftTopM(inputs, 1.0);
    points.push({
      x: xForHour(scene, sceneIndex),
      y: yForAltitude(scene, projected),
      altitudeM: projected,
      publishedM,
      reproducedDeltaM:
        publishedM === null || reproduced === null ? null : Math.abs(reproduced - publishedM),
      local: hour.validAt.slice(11, 16),
    });
  }
  if (points.length === 0) {
    throw new Error(
      "[derive-sink] convective-cycle no longer yields a projected usable-lift series — re-choose this figure's scenario",
    );
  }
  const linePath = points
    .map((point, index) => `${index === 0 ? "M" : "L"}${round(point.x)} ${round(point.y)}`)
    .join(" ");
  const peak = points.reduce((best, point) => (point.altitudeM > best.altitudeM ? point : best));
  const maxParityDelta = Math.max(...points.map((point) => point.reproducedDeltaM ?? 0));
  const usableColour = TOKEN_DEFAULTS.usable ?? "#2179ad";

  const legendSpec = { family: "ibm-plex-mono", weight: 400, size: 12 };
  const legendText =
    `published series (1.0 m/s, pipeline authority) · projected at ${SINK_RATE_MS} m/s sink: ` +
    `a heavier wing climbs to ${localeRound(peak.altitudeM)} m instead of ` +
    `${peak.publishedM === null ? "null" : localeRound(peak.publishedM)} m at ${peak.local}`;
  const legendLines = wrapText(legendText, scene.width - 100, legendSpec);
  const legendTop = scene.height + 18;

  const body = `${mountChart(rendered, 0, 0)}
  <path d="${linePath}" fill="none" stroke="${ACCENT_STRONG}" stroke-width="2.2" stroke-dasharray="7 5"/>
  ${points
    .map(
      (point) =>
        `<circle cx="${round(point.x)}" cy="${round(point.y)}" r="3.2" fill="${SURFACE}" stroke="${ACCENT_STRONG}" stroke-width="1.8"/>`,
    )
    .join("\n  ")}
  <text x="${round(peak.x)}" y="${round(peak.y - 10)}" text-anchor="middle" fill="${ACCENT_STRONG}" font-family="${MONO}" font-size="11" font-weight="700" stroke="${HALO}" stroke-width="3" paint-order="stroke">${esc(`usableLiftTopM(inputs, ${SINK_RATE_MS}) -> ${localeRound(peak.altitudeM)} m`)}</text>
  <path d="M0 ${round(legendTop - 4)} h26" stroke="${usableColour}" stroke-width="3"/>
  <path d="M40 ${round(legendTop - 4)} h26" stroke="${ACCENT_STRONG}" stroke-width="3" stroke-dasharray="6 4"/>
  ${wrapped(78, legendTop, legendLines, { font: MONO, size: 12, fill: INK }, 17)}`;

  return frame({
    id: "derive-sink-rate",
    title: "Projecting usable lift by sink rate",
    lesson:
      "usableLiftTopM(inputs, sinkRateMps) recomputes the lift ceiling for another glider sink rate without modifying the stored 1.0 m/s series.",
    description: `A Meteogram whose solid usable-lift line is the stored 1.0 m/s series, overlaid with a dashed line recomputed at ${SINK_RATE_MS} m/s sink by usableLiftTopM. At the peak hour the projection reaches ${localeRound(peak.altitudeM)} m against the published ${peak.publishedM === null ? "null" : localeRound(peak.publishedM)} m.`,
    caption: `Recomputed from the profile's published inputs (model elevation, boundary-layer top, w*, cloud base, and level heights). At 1.0 m/s, the same function matches the stored values within ${maxParityDelta.toFixed(1)} m.`,
    units: "heights m MSL · sink rate m/s · time UTC",
    bodyWidth: scene.width,
    bodyHeight: legendTop + (legendLines.length - 1) * 17 + 6,
    body,
  });
}

async function composeAnalyzeFindings(ctx) {
  const { analyzeForecast } = await ctx.importPackage("briefing/analyze");
  const { xForHour, yForAltitude } = await ctx.importPackage("briefing/meteogram");
  const rendered = await ctx.renderScene("convective-cycle", {
    idPrefix: "docs-analyze-findings",
    widthPx: COLUMN_CHART_WIDTH,
  });
  const { scene, profile } = rendered;
  const meta = ctx.scenarioMeta("convective-cycle");
  const analysis = analyzeForecast(profile, { launch: meta.launch });

  const window = analysis.findings.find((finding) => finding.kind === "thermalWindow");
  if (!window) {
    throw new Error(
      "[analyze-findings] convective-cycle no longer yields a thermalWindow finding — re-choose this figure's scenario",
    );
  }
  const peakAboveLaunchM = window.peakLiftTopAboveLaunchM;
  if (peakAboveLaunchM === null) {
    throw new Error(
      "[analyze-findings] the thermalWindow finding lost its launch-relative peak — re-choose this figure's scenario",
    );
  }
  const startIndex = scene.hourValidAts.indexOf(window.start.validAt);
  const endIndex = scene.hourValidAts.indexOf(window.end.validAt);
  if (startIndex < 0 || endIndex < 0) {
    throw new Error("[analyze-findings] the finding cites hours the scene did not render");
  }
  const half = scene.scales.columnWidth / 2;
  const bandLeft = xForHour(scene, startIndex) - half;
  const bandRight = xForHour(scene, endIndex) + half;
  const launchM = meta.launch.elevationM;
  const peak = {
    x: xForHour(scene, scene.hourValidAts.indexOf(window.peakLiftTopAt.validAt)),
    y: yForAltitude(scene, launchM + peakAboveLaunchM),
  };

  const capTiming = analysis.findings.find((finding) => finding.kind === "capTiming");
  const windSummary = analysis.findings.find((finding) => finding.kind === "windSummary");
  const dataCaveats = analysis.findings.find((finding) => finding.kind === "dataCaveats");

  const rows = [
    {
      term: "thermalWindow",
      text:
        `${localTime(window.start.local)}–${localTime(window.end.local)} local, peak ` +
        `${localeRound(peakAboveLaunchM)} m above launch at ${localTime(window.peakLiftTopAt.local)}; ` +
        `cites ${window.evidence.hours.length} source hours`,
    },
    ...(capTiming && capTiming.peakCapeAt
      ? [
          {
            term: "capTiming",
            text: `verdict ${capTiming.verdict}; peak CAPE ${localeRound(capTiming.peakCapeJkg)} J/kg at ${localTime(capTiming.peakCapeAt.local)}`,
          },
        ]
      : []),
    ...(windSummary?.maxGust
      ? [
          {
            term: "windSummary",
            text:
              `max gust ${windSummary.maxGust.gustMps} m/s at ${localTime(windSummary.maxGust.at.local)}` +
              (windSummary.maxGust.semantics ? ` (declared ${windSummary.maxGust.semantics})` : ""),
          },
        ]
      : []),
    ...(dataCaveats
      ? [
          {
            term: "dataCaveats",
            text: dataCaveats.caveats.map((entry) => entry.caveat).join(" · "),
          },
        ]
      : []),
  ];
  const ledger = ledgerRows(rows, scene.width, scene.height + 16);

  const plotTop = scene.scales.plotTop;
  const plotBottom = plotTop + scene.scales.plotHeight;
  const body = `${mountChart(rendered, 0, 0)}
  <rect x="${round(bandLeft)}" y="${round(plotTop)}" width="${round(bandRight - bandLeft)}" height="${round(scene.scales.plotHeight)}" fill="${ACCENT}" opacity="0.09"/>
  <line x1="${round(bandLeft)}" y1="${round(plotTop)}" x2="${round(bandLeft)}" y2="${round(plotBottom)}" stroke="${ACCENT_STRONG}" stroke-width="1.6" stroke-dasharray="5 4"/>
  <line x1="${round(bandRight)}" y1="${round(plotTop)}" x2="${round(bandRight)}" y2="${round(plotBottom)}" stroke="${ACCENT_STRONG}" stroke-width="1.6" stroke-dasharray="5 4"/>
  <rect x="${round(bandLeft)}" y="${round(plotTop)}" width="${round(bandRight - bandLeft)}" height="20" fill="${ACCENT}" opacity="0.92"/>
  ${t((bandLeft + bandRight) / 2, plotTop + 14, `thermalWindow ${localTime(window.start.local)}–${localTime(window.end.local)}`, { font: MONO, size: 11, weight: 700, fill: ACCENT_INK, anchor: "middle" })}
  <circle cx="${round(peak.x)}" cy="${round(peak.y)}" r="5" fill="none" stroke="${ACCENT_STRONG}" stroke-width="2"/>
  <text x="${round(peak.x)}" y="${round(peak.y - 10)}" text-anchor="middle" fill="${ACCENT_STRONG}" font-family="${MONO}" font-size="11" font-weight="700" stroke="${HALO}" stroke-width="3" paint-order="stroke">${esc(`peak ${localeRound(peakAboveLaunchM)} m above launch`)}</text>
  ${ledger.markup}`;

  return frame({
    id: "analyze-findings",
    title: "Analysis findings mapped to source hours",
    lesson:
      "Each finding includes its thresholds and cited hours so applications can overlay results directly onto the source Meteogram.",
    description: `A Meteogram with the thermalWindow finding from analyzeForecast overlaid from ${localTime(window.start.local)} to ${localTime(window.end.local)}, and companion findings listed below with their evidence values.`,
    caption: `Produced by analyzeForecast with default thresholds (w* at least ${window.thresholds.wstarMinMps} m/s and depth at least ${window.thresholds.depthMinM} m above launch).`,
    units: "time UTC · heights m MSL · w* m/s",
    bodyWidth: scene.width,
    bodyHeight: scene.height + 16 + ledger.height,
    body,
  });
}

async function composeCompareAgreement(ctx) {
  const { compareForecasts } = await ctx.importPackage("briefing/compare");
  const { siteForecastSchema } = await ctx.importPackage("briefing/contract");
  const { DEFAULT_OVERLAYS } = await ctx.importPackage("briefing/meteogram");
  const meta = ctx.scenarioMeta("model-timing-disagreement");

  const relabel = (profile, model) => siteForecastSchema.parse({ ...profile, model });
  const earlier = await ctx.loadProfile("model-timing-disagreement", "earlier");
  const later = await ctx.loadProfile("model-timing-disagreement", "later");
  const members = [relabel(earlier, "timing-earlier"), relabel(later, "timing-later")];
  const comparison = compareForecasts(members, { timeZone: meta.timeZone, launch: meta.launch });
  const agreement = comparison.findings.find((finding) => finding.kind === "windowAgreement");
  if (!agreement) {
    throw new Error(
      "[compare-agreement] the timing pair no longer yields a windowAgreement finding — re-choose this figure's scenario",
    );
  }
  const heightSpread = comparison.findings.find((finding) => finding.kind === "heightSpread");

  const overlays = onlyOverlays(
    DEFAULT_OVERLAYS,
    "thermalStrength",
    "boundaryLayerTop",
    "usableLiftTop",
    "launch",
    "selectedHour",
  );
  const options = { overlays, columnWidthPx: 80, plotHeightPx: 260 };
  const panels = [];
  for (const [variant, slug] of [
    ["earlier", "timing-earlier"],
    ["later", "timing-later"],
  ]) {
    const output = meta.outputs.find((entry) => entry.variant === variant);
    const rendered = await ctx.renderScene("model-timing-disagreement", {
      variant,
      idPrefix: `docs-compare-${variant}`,
      ...options,
    });
    panels.push({
      slug,
      label: output.title,
      rendered,
      vote: agreement.windows.find((vote) => vote.model === slug) ?? null,
    });
  }

  const gap = 20;
  const headerHeight = 28;
  const voteHeight = 24;
  const panelWidth = Math.max(...panels.map((panel) => panel.rendered.scene.width)) + 2;
  const chartHeight = Math.max(...panels.map((panel) => panel.rendered.scene.height));
  const panelHeight = headerHeight + chartHeight + voteHeight + 2;

  const panelMarkup = panels
    .map((panel, index) => {
      const y = index * (panelHeight + gap);
      const slugSpec = { family: "ibm-plex-mono", weight: 700, size: 11.5 };
      const vote = panel.vote
        ? `window ${localTime(panel.vote.start.local)}–${localTime(panel.vote.end.local)} · peak at ${localTime(panel.vote.peakLiftTopAt.local)}` +
          (panel.vote.clippedAtStart ? " · start clipped" : "") +
          (panel.vote.clippedAtEnd ? " · end clipped" : "")
        : "";
      return `<g transform="translate(0 ${round(y)})">
    <rect x="0" y="0" width="${round(panelWidth)}" height="${round(panelHeight)}" fill="${SURFACE}" stroke="${RULE}"/>
    ${t(10, 19, panel.slug, { font: MONO, size: 11.5, weight: 700, fill: ACCENT_STRONG })}
    ${t(18 + measureText(panel.slug, slugSpec), 19, panel.label, { font: MONO, size: 11.5, fill: INK_SOFT })}
    <path d="M0 ${headerHeight} h${round(panelWidth)}" stroke="${RULE}"/>
    ${mountChart(panel.rendered, 1, headerHeight + 1)}
    <path d="M0 ${headerHeight + chartHeight + 1} h${round(panelWidth)}" stroke="${RULE}"/>
    ${t(10, headerHeight + chartHeight + 17, vote, { font: MONO, size: 11, fill: INK })}
  </g>`;
    })
    .join("\n  ");

  const bodyWidth = panelWidth;
  const panelsHeight = panelHeight * 2 + gap;
  const rows = [
    {
      term: "windowAgreement",
      text:
        `${agreement.windows.length} of ${agreement.voters} models report a window` +
        `${agreement.unanimous ? " · unanimous" : ""}; start spread ` +
        `${JSON.stringify(agreement.timing.startSpreadHours)} (clipped edges excluded)`,
    },
    ...(heightSpread
      ? [
          {
            term: "heightSpread",
            text:
              `${heightSpread.spreadM} m between peaks placed ` +
              `${heightSpread.peaks.map((entry) => `at ${localTime(entry.at.local)}`).join(" and ")}` +
              " — identical peak height, two hours apart, without averaging",
          },
        ]
      : []),
  ];
  const ledger = ledgerRows(rows, bodyWidth, panelsHeight + 18);

  return frame({
    id: "compare-agreement",
    title: "Comparing two shifted model profiles",
    lesson: meta.lesson,
    description: `Two profiles with matching daytime development shifted two hours apart, rendered vertically with the windowAgreement finding from compareForecasts (${agreement.voters} models, unanimous ${String(agreement.unanimous)}).`,
    caption:
      "When a window is already open at the first forecast hour, its clipped start edge is excluded from the timing envelope, leaving startSpreadHours null.",
    units: "time UTC · heights m MSL · w* m/s",
    bodyWidth,
    bodyHeight: panelsHeight + 18 + ledger.height,
    body: `${panelMarkup}\n  ${ledger.markup}`,
  });
}

async function composeFirstMeteogram(ctx) {
  const { buildKeySpec, renderKeySvg } = await ctx.importPackage("briefing/meteogram");
  const rendered = await ctx.renderScene("convective-cycle", {
    idPrefix: "docs-first-meteogram",
    widthPx: COLUMN_CHART_WIDTH,
  });
  const { scene } = rendered;
  const meta = ctx.scenarioMeta("convective-cycle");

  const keySvg = renderKeySvg(buildKeySpec(scene), { idPrefix: "docs-first-meteogram-key" });
  const keyViewBox = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(keySvg);
  if (!keyViewBox) throw new Error("[first-meteogram] the rendered key has no viewBox");
  const key = { svg: keySvg, width: Number(keyViewBox[1]), height: Number(keyViewBox[2]) };

  const keyTop = scene.height + 16;
  const body = `${mountChart(rendered, 0, 0)}
  ${placeChart(key, { x: 0, y: keyTop, width: key.width }).markup}`;

  return frame({
    id: "first-meteogram",
    title: "Rendered Meteogram and derived key",
    lesson: meta.lesson,
    description:
      "A complete Meteogram and the matching key generated from its final scene, produced by the example code on this page.",
    caption:
      "Validate the profile, build the scene, render the Meteogram SVG, and derive the matching key from that scene. Replace the sample URL with your published profile to run against live data.",
    units:
      "altitude m MSL and ft · wind km/h · temperature °C · pressure kPa · precipitation mm/h · w* m/s",
    bodyWidth: Math.max(scene.width, key.width),
    bodyHeight: keyTop + key.height,
    body,
  });
}

async function composeSceneAnatomy(ctx) {
  const { xForHour } = await ctx.importPackage("briefing/meteogram");
  const rendered = await ctx.renderScene("convective-cycle", {
    idPrefix: "docs-scene-anatomy",
    widthPx: COLUMN_CHART_WIDTH,
  });
  const { scene } = rendered;

  const s = scene.scales;
  const plotBottom = s.plotTop + s.plotHeight;
  const stripTops = scene.strips.map((strip) => strip.top);
  const firstStripTop = stripTops.length > 0 ? Math.min(...stripTops) : scene.height;
  const stripsBottom = scene.strips.reduce(
    (bottom, strip) => Math.max(bottom, strip.top + strip.height),
    firstStripTop,
  );
  const stripKeys = scene.strips.map((strip) => strip.key).join(" · ");
  const selectedX = xForHour(scene, scene.selectedHourIndex);

  const regions = [
    {
      n: 1,
      x: s.plotLeft,
      y: s.plotTop,
      w: s.plotWidth,
      h: s.plotHeight,
      name: "Time–height plot",
      source: "scene.fields · scene.series · scene.barbs · scene.markers · scene.gusts",
      detail: "interpolated iso-band fields, derived-height lines, wind barbs, marker trains",
    },
    {
      n: 2,
      x: 3,
      y: s.plotTop,
      w: s.plotLeft - 6,
      h: s.plotHeight,
      name: "Altitude axes",
      source: "scene.axes.altitude · scene.axes.pressureAltitude",
      detail:
        "each tick holds y, labelMetres, and labelFeet; pressure ticks hold median level heights",
    },
    {
      n: 3,
      x: s.plotLeft,
      y: plotBottom + 2,
      w: s.plotWidth,
      h: Math.max(14, firstStripTop - plotBottom - 6),
      name: "Hour labels and surface row",
      source: "scene.axes.hours · scene.surfaceTemperatures",
      detail: "local hour ticks (hourLabel option) and the per-hour rounded temperature readout",
    },
    {
      n: 4,
      x: s.plotLeft,
      y: firstStripTop,
      w: s.plotWidth,
      h: stripsBottom - firstStripTop,
      name: "Metric strips",
      source: `scene.strips[] (${stripKeys})`,
      detail: "one MetricStrip per row with top, height, min/max, and line/area/band paths",
    },
  ];

  const legendEntries = [
    ...regions.map((region) => ({
      n: region.n,
      text: `${region.name} · ${region.source}: ${region.detail}`,
    })),
    ...(scene.launch
      ? [
          {
            n: 5,
            text: `Launch line · scene.launch: y, altitude, and label for the launch supplied at render time via MeteogramOptions.launch (${scene.launch.label})`,
          },
        ]
      : []),
    {
      n: 6,
      text: "Selected hour · scene.selectedHourIndex: the day's peak-W* column, highlighted by the selectedHour overlay",
    },
  ];
  const legend = legendRows(legendEntries, scene.width, scene.height + 16);

  const body = `${mountChart(rendered, 0, 0)}
  ${regions
    .map(
      (
        region,
      ) => `<rect x="${round(region.x)}" y="${round(region.y)}" width="${round(region.w)}" height="${round(region.h)}" fill="none" stroke="${ACCENT_STRONG}" stroke-width="1.6" stroke-dasharray="6 4"/>
  ${chip(region.x + 13, region.y + 13, region.n)}`,
    )
    .join("\n  ")}
  ${scene.launch ? chip(s.plotLeft + s.plotWidth - 14, scene.launch.y, 5) : ""}
  ${chip(selectedX, s.plotTop + s.plotHeight - 14, 6)}
  ${legend.markup}`;

  return frame({
    id: "scene-anatomy",
    title: "Meteogram scene regions",
    lesson:
      "buildMeteogramScene returns plain structured geometry where every visual region maps to a named collection on the scene object.",
    description:
      "A rendered Meteogram with outlined regions naming the MeteogramScene collections that produce them: the time–height plot (fields, series, barbs, markers), altitude axes, hour labels and surface row, metric strips, launch line, and selected-hour column.",
    caption:
      "Each dashed box is positioned from scene.scales and strip coordinates. Launch altitude comes from MeteogramOptions.launch at render time rather than from the forecast document.",
    units: "scene px · altitude m MSL and ft · time UTC",
    bodyWidth: scene.width,
    bodyHeight: scene.height + 16 + legend.height,
    body,
  });
}

async function composeInspectorSelection(ctx) {
  const { drawnBarbsForHour, xForHour } = await ctx.importPackage("briefing/meteogram");

  const probe = (
    await ctx.renderScene("convective-cycle", {
      idPrefix: "docs-inspector-probe",
      widthPx: COLUMN_CHART_WIDTH,
    })
  ).scene;
  const hourIndex = Math.max(0, probe.selectedHourIndex - 2);
  const ladder = drawnBarbsForHour(probe, hourIndex);
  const target = ladder[Math.min(ladder.length - 1, 2)] ?? ladder[0];

  const rendered = await ctx.renderScene("convective-cycle", {
    idPrefix: "docs-inspector-selection",
    selection: { hourIndex, altitudeM: target?.altitudeM },
    widthPx: COLUMN_CHART_WIDTH,
  });
  const { scene } = rendered;
  const selection = scene.selection;
  if (!selection)
    throw new Error("[inspector-selection] the rebuilt scene did not resolve the selection");
  const bestX = xForHour(scene, scene.selectedHourIndex);

  const chips = [
    { n: 1, x: selection.centerX, y: selection.top + 13 },
    { n: 2, x: selection.centerX, y: selection.bottom - 14 },
    ...(selection.barb ? [{ n: 3, x: selection.barb.x + 24, y: selection.barb.y }] : []),
  ];

  const legendEntries = [
    {
      n: 1,
      text: "Selection column · scene.selection.x · width · top · bottom: the tinted column and its span, strips to plot floor (meteo-gram-selection-column)",
    },
    {
      n: 2,
      text: "Hairline · scene.selection.centerX: the column-centre time line (meteo-gram-selection-line)",
    },
    ...(selection.barb
      ? [
          {
            n: 3,
            text: "Barb ring · scene.selection.barb: the requested altitude snapped to the nearest drawn barb, ringed at its drawn position (meteo-gram-selection-ring, themed by --meteo-gram-selection)",
          },
        ]
      : []),
    {
      n: 4,
      muted: true,
      text: "Not the selection · scene.selectedHourIndex: the scene's own computed peak-W* highlight, a different fact with its own toggle",
    },
  ];
  const legend = legendRows(legendEntries, scene.width, scene.height + 16);

  const body = `${mountChart(rendered, 0, 0)}
  ${chips.map((entry) => chip(entry.x, entry.y, entry.n)).join("\n  ")}
  ${chip(bestX, selection.top + 13, 4, { fill: INK_MUTE })}
  ${legend.markup}`;

  return frame({
    id: "inspector-selection",
    title: "Resolved selection on a Meteogram",
    lesson:
      "Passing selection into buildMeteogramScene keeps the rendered selection column, hairline, and barb ring aligned with hit-testing queries.",
    description: `A rendered Meteogram built with selection: { hourIndex: ${selection.hourIndex}, altitudeM: ${Math.round(target?.altitudeM ?? 0)} }. The serializer draws the tinted selection column, centre hairline, and a ring on the snapped wind barb alongside the scene's peak-w* highlight.`,
    caption: `scene.selection snaps the ring to the nearest drawn barb at ${Math.round(selection.barb?.altitudeM ?? 0)} m, matching nearestDrawnBarb. The separate pale highlight marks scene.selectedHourIndex (peak w*).`,
    units: "scene px · altitude m MSL",
    bodyWidth: scene.width,
    bodyHeight: scene.height + 16 + legend.height,
    body,
  });
}

const CLUB_TOKENS = {
  surface: "#14181c",
  "strip-bg": "#1b2126",
  ink: "#e8e4da",
  "ink-soft": "#c9c3b4",
  "ink-mute": "#a29a89",
  rule: "#5a6672",
  temp: "#d97706",
  halo: "#14181c",
  "halo-barb": "#0d1114",
};

function splitTopLevelFirst(value) {
  let depth = 0;
  for (let i = 0; i < value.length; i += 1) {
    if (value[i] === "(") depth += 1;
    else if (value[i] === ")") depth -= 1;
    else if (value[i] === "," && depth === 0) {
      return [value.slice(0, i).trim(), value.slice(i + 1).trim()];
    }
  }
  return [value.trim(), ""];
}

function replaceCssFunction(input, fnName, transform) {
  const needle = `${fnName}(`;
  let out = "";
  let cursor = 0;
  for (;;) {
    const start = input.indexOf(needle, cursor);
    if (start === -1) return out + input.slice(cursor);
    out += input.slice(cursor, start);
    let depth = 0;
    let end = start + fnName.length;
    for (; end < input.length; end += 1) {
      if (input[end] === "(") depth += 1;
      else if (input[end] === ")") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    const inner = input.slice(start + needle.length, end);
    out += transform(inner);
    cursor = end + 1;
  }
}

/* This plate DEMONSTRATES the token override, so its two chart panels must
   not themselves follow the page the plate sits on: each panel's tokens are
   resolved to literals — package defaults above, the club palette
   below — and only the frame around them stays page-chrome. */
function pinTokens(svg, overrides = {}) {
  const resolveValue = (value) => {
    const unwrappedVars = replaceCssFunction(value, "var", (inner) => {
      const [name, fallback] = splitTopLevelFirst(inner);
      if (Object.hasOwn(overrides, name)) return overrides[name];
      return resolveValue(fallback);
    });
    return replaceCssFunction(unwrappedVars, "light-dark", (inner) => {
      const [light] = splitTopLevelFirst(inner);
      return resolveValue(light);
    });
  };
  return resolveValue(svg);
}

function clubOverrides() {
  return Object.fromEntries(
    Object.entries(CLUB_TOKENS).map(([name, value]) => [`--meteo-club-${name}`, value]),
  );
}

async function composeTokenContrast(ctx) {
  const { DEFAULT_OVERLAYS } = await ctx.importPackage("briefing/meteogram");
  const overlays = onlyOverlays(
    DEFAULT_OVERLAYS,
    "temperature",
    "clouds",
    "boundaryLayerTop",
    "cloudBase",
    "usableLiftTop",
    "launch",
    "thermalStrength",
    "pressure",
  );
  const options = { overlays, columnWidthPx: 52, plotHeightPx: 280 };
  const left = await ctx.renderScene("convective-cycle", {
    idPrefix: "docs-tokens-default",
    ...options,
  });
  const right = await ctx.renderScene("convective-cycle", {
    idPrefix: "docs-tokens-club",
    ...options,
  });
  const leftSvg = pinTokens(left.svg);
  const rightSvg = pinTokens(right.svg.replaceAll("meteo-gram", "meteo-club"), clubOverrides());

  const gap = 20;
  const headerHeight = 26;
  const panelWidth = left.scene.width + 2;
  const panelHeight = headerHeight + left.scene.height + 2;

  const panel = (
    y,
    title,
    chartMarkup,
    chartGround = SURFACE,
  ) => `<g transform="translate(0 ${round(y)})">
    <rect x="0" y="0" width="${round(panelWidth)}" height="${round(panelHeight)}" fill="${SURFACE}" stroke="${RULE}"/>
    <rect x="1" y="${headerHeight}" width="${round(panelWidth - 2)}" height="${round(panelHeight - headerHeight - 1)}" fill="${chartGround}"/>
    ${t(10, 17, title, { font: MONO, size: 11, weight: 600, fill: INK_SOFT })}
    <path d="M0 ${headerHeight} h${round(panelWidth)}" stroke="${RULE}"/>
    ${chartMarkup}
  </g>`;

  const leftChart = placeChart(
    { svg: leftSvg, width: left.scene.width, height: left.scene.height },
    { x: 1, y: headerHeight + 1, width: left.scene.width },
  ).markup;
  const rightChart = placeChart(
    { svg: rightSvg, width: right.scene.width, height: right.scene.height },
    { x: 1, y: headerHeight + 1, width: right.scene.width },
  ).markup;

  const body = `${panel(0, "package defaults", leftChart)}
  ${panel(panelHeight + gap, "ancestor overrides --meteo-gram-*", rightChart, CLUB_TOKENS.surface)}`;

  return frame({
    id: "token-contrast",
    title: "Theming a Meteogram with CSS tokens",
    lesson:
      "Visual theme stays separate from scene geometry: override --meteo-gram-* custom properties on an ancestor without forking the serializer.",
    description:
      "The same Meteogram rendered twice from one scene. The upper panel uses package default tokens; the lower panel overrides surface, ink, temperature, and halo tokens to a dark palette with identical geometry.",
    caption:
      "Both panels share identical SVG geometry and DEFAULT_STYLESHEET; only the --meteo-gram-* custom properties for surface, ink, rule, temperature, and halos differ between light and dark themes.",
    units: "altitude m MSL and ft · time UTC",
    bodyWidth: panelWidth,
    bodyHeight: panelHeight * 2 + gap,
    body,
  });
}

async function composeTokenReference(ctx) {
  const { DEFAULT_CAPE_CLASSES, DEFAULT_OVERLAYS, STABILITY_TOKEN_DEFAULTS, TOKEN_DEFAULTS } =
    await ctx.importPackage("briefing/meteogram");

  const isColor = (value) => value.startsWith("#") || value === "transparent";
  const tokens = Object.entries(TOKEN_DEFAULTS);
  const stability = Object.entries(STABILITY_TOKEN_DEFAULTS);
  const overlaysOn = Object.entries(DEFAULT_OVERLAYS)
    .filter(([, enabled]) => enabled)
    .map(([name]) => name);
  const overlaysOff = Object.entries(DEFAULT_OVERLAYS)
    .filter(([, enabled]) => !enabled)
    .map(([name]) => name);

  const width = 720;
  const columns = 2;
  const colWidth = (width - (columns - 1) * 18) / columns;
  const monoName = { family: "ibm-plex-mono", weight: 400, size: 12 };

  const truncate = (value, maxWidth) => {
    if (measureText(value, monoName) <= maxWidth) return value;
    let text = value;
    while (text.length > 1 && measureText(`${text}…`, monoName) > maxWidth)
      text = text.slice(0, -1);
    return `${text}…`;
  };

  const swatchEntry = (x, y, name, value) => {
    const parts = [];
    const pair = splitLightDark(value);
    let shownValue = value;
    if (pair) {
      const [light, dark] = pair;
      parts.push(
        `<rect x="${round(x)}" y="${round(y)}" width="8" height="16" fill="${light}"/>`,
        `<rect x="${round(x + 8)}" y="${round(y)}" width="8" height="16" fill="${dark}"/>`,
        `<rect x="${round(x)}" y="${round(y)}" width="16" height="16" fill="none" stroke="${RULE}"/>`,
      );
      shownValue = `${light} / ${dark}`;
    } else if (isColor(value)) {
      parts.push(
        `<rect x="${round(x)}" y="${round(y)}" width="16" height="16" fill="${value === "transparent" ? SURFACE : value}" stroke="${RULE}"/>`,
      );
    } else {
      parts.push(
        `<rect x="${round(x)}" y="${round(y)}" width="16" height="16" fill="${SURFACE}" stroke="${RULE}"/>`,
      );
      parts.push(
        t(x + 8, y + 11.5, "Aa", {
          font: MONO,
          size: 7.5,
          weight: 700,
          fill: INK_MUTE,
          anchor: "middle",
        }),
      );
    }
    const nameWidth = measureText(name, monoName);
    parts.push(t(x + 24, y + 12.5, name, { font: MONO, size: 12, fill: INK }));
    const valueMax = colWidth - 24 - nameWidth - 18;
    parts.push(
      t(x + colWidth - 6, y + 12.5, truncate(shownValue, Math.max(valueMax, 60)), {
        font: MONO,
        size: 12,
        fill: INK_MUTE,
        anchor: "end",
      }),
    );
    return parts.join("\n  ");
  };

  const grid = (entries, top) => {
    const rows = Math.ceil(entries.length / columns);
    const parts = [];
    entries.forEach(([name, value], index) => {
      const column = Math.floor(index / rows);
      const row = index % rows;
      parts.push(swatchEntry(column * (colWidth + 18), top + row * 25, name, value));
    });
    return { markup: parts.join("\n  "), height: rows * 25 };
  };

  const heading = (y, text) => t(0, y, text, { size: 14, weight: 700 });
  const parts = [];
  let y = 14;

  parts.push(heading(y, `Stability ramp: STABILITY_TOKEN_DEFAULTS`));
  y += 12;
  const ramp = grid(stability, y);
  parts.push(ramp.markup);
  y += ramp.height + 22;

  parts.push(heading(y, "Scene defaults: DEFAULT_CAPE_CLASSES · DEFAULT_OVERLAYS"));
  y += 18;
  const lineSpec = { family: "ibm-plex-mono", weight: 400, size: 12 };
  const sceneLines = [
    `CAPE strip classes: watch from ${DEFAULT_CAPE_CLASSES.watchJkg}, risk from ${DEFAULT_CAPE_CLASSES.riskJkg}, severe from ${DEFAULT_CAPE_CLASSES.severeJkg} J/kg; a cell dims when CIN is at or below ${DEFAULT_CAPE_CLASSES.cappedCinJkg} J/kg.`,
    `Overlays defaulting on (${overlaysOn.length}): ${overlaysOn.join(", ")}.`,
    `Defaulting off (${overlaysOff.length}): ${overlaysOff.join(", ")}.`,
  ].flatMap((line) => wrapText(line, width, lineSpec));
  parts.push(wrapped(0, y, sceneLines, { font: MONO, size: 12, fill: INK_SOFT }, 17));
  y += sceneLines.length * 17 + 16;

  parts.push(heading(y, `Renderer tokens: TOKEN_DEFAULTS (${tokens.length})`));
  y += 12;
  const tokenGrid = grid(tokens, y);
  parts.push(tokenGrid.markup);
  y += tokenGrid.height;

  return frame({
    id: "token-reference",
    title: "Default tokens and overlay settings",
    lesson:
      "Token keys omit the CSS prefix: surface maps to --meteo-gram-surface, and stable maps to --meteo-gram-stab-stable.",
    description: `Exported package defaults rendered as swatches and values: the ${stability.length}-class stability ramp, all ${tokens.length} renderer tokens, CAPE class thresholds, and default overlay states.`,
    caption:
      "Values come directly from TOKEN_DEFAULTS, STABILITY_TOKEN_DEFAULTS, DEFAULT_CAPE_CLASSES, and DEFAULT_OVERLAYS exported by @azohra/meteo.briefing/meteogram.",
    units: "colours light / dark hex · type sizes px · CAPE J/kg",
    bodyWidth: width,
    bodyHeight: y,
    body: parts.join("\n  "),
  });
}

/* Deterministic PRNG and scatter, mirroring j2k/test/region.test.ts so the
   figure reproduces the committed bench's exact point sets (seed 0xc0ffee). */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function benchScatter(width, height, count, seed) {
  const rand = mulberry32(seed);
  const indices = new Set();
  while (indices.size < count) {
    indices.add(Math.floor(rand() * height) * width + Math.floor(rand() * width));
  }
  return [...indices];
}

async function composeRegionDecode(ctx) {
  const { parseFields, splitMessages } = await ctx.importPackage("grib");
  const { decodeJ2kRegion, decodeRegionFromPlan, planDecode } = await ctx.importPackage("j2k");
  const fixturePath = join(ctx.root, "grib", "test", "fixtures", "hrdps-continental-tmp-2m.grib2");
  const field = parseFields(splitMessages(new Uint8Array(readFileSync(fixturePath)))[0])[0];
  /* Section 7's body (past its 5-octet header) is the raw JPEG 2000
     codestream a DRT 5.40 field carries. */
  const codestream = field.section7.subarray(5);
  const plan = planDecode(codestream);
  const { width, height } = plan.header;
  const samples = width * height;
  const levels = plan.header.decompositionLevels;

  const series = [1, 4, 16, 64, 256].map((count) => {
    const result = decodeJ2kRegion(codestream, benchScatter(width, height, count, 0xc0ffee));
    return { count, decoded: result.codeblocksDecoded, total: result.codeblocksTotal };
  });
  const total = series[0].total;
  const four = series.find((entry) => entry.count === 4);

  /* The touched SET: decodeRegionFromPlan reads a task's byteOffset exactly
     once per entropy-decoded codeblock, so instrumented tasks record the
     exact blocks the decode consumed — no selection logic reimplemented. */
  const indices = benchScatter(width, height, 4, 0xc0ffee);
  const touched = new Set();
  const instrumented = plan.tasks.map((task, id) => ({
    ...task,
    get byteOffset() {
      touched.add(id);
      return task.byteOffset;
    },
  }));
  const region = decodeRegionFromPlan(codestream, { ...plan, tasks: instrumented }, indices);
  if (touched.size !== region.codeblocksDecoded || region.codeblocksDecoded !== four.decoded) {
    throw new Error(
      "[region-decode] the instrumented touched set disagrees with codeblocksDecoded",
    );
  }
  const points = indices.map((index) => ({ x: index % width, y: Math.floor(index / width) }));

  /* Panels stack for the docs column: A above B above C, each W wide. */
  const W = 620;

  /* ── Panel A: the request, in image space ── */
  const aX = 0;
  const aTop = 56;
  const k2 = W / width;
  const aH = round(height * k2);
  const imagePanel = [
    `<rect x="${aX}" y="${aTop}" width="${W}" height="${aH}" fill="${SURFACE}" stroke="${RULE_STRONG}" stroke-width="1.2"/>`,
  ];
  points.forEach((point, index) => {
    const x = aX + point.x * k2;
    const y = aTop + point.y * k2;
    imagePanel.push(
      `<path d="M${round(x - 5)} ${round(y)} h10 M${round(x)} ${round(y - 5)} v10" stroke="${ACCENT_STRONG}" stroke-width="1.6"/>`,
    );
    const labelY = y < aTop + 16 ? y + 16 : y - 8;
    imagePanel.push(
      t(x + 7, labelY, String(index + 1), {
        font: MONO,
        size: 12,
        weight: 700,
        fill: ACCENT_STRONG,
      }),
    );
  });
  imagePanel.push(
    t(aX, aTop + aH + 20, `${width} × ${height} = ${samples.toLocaleString("en-CA")} samples`, {
      font: MONO,
      size: 12,
      fill: INK_SOFT,
    }),
  );
  imagePanel.push(
    t(aX, aTop + aH + 38, points.map((p, i) => `${i + 1} (${p.x}, ${p.y})`).join(" · "), {
      font: MONO,
      size: 12,
      fill: INK_MUTE,
    }),
  );
  const statTop = aTop + aH + 76;
  imagePanel.push(
    t(aX, statTop, `${four.decoded} of ${total}`, {
      font: DISPLAY,
      size: 34,
      weight: 800,
      ls: 0.3,
    }),
  );
  imagePanel.push(
    t(
      aX,
      statTop + 22,
      `codeblocks entropy-decoded · ${((four.decoded / total) * 100).toFixed(1)} %`,
      {
        font: MONO,
        size: 12,
        fill: INK_SOFT,
      },
    ),
  );
  imagePanel.push(
    t(aX, statTop + 40, "values bit-identical to the full decode", {
      font: MONO,
      size: 12,
      fill: INK_MUTE,
    }),
  );

  /* ── Panel B: every codeblock in the tile buffer, touched ones hatched ── */
  const mX = 0;
  const bTop = statTop + 76;
  const mTop = bTop + 56;
  const k = W / width;
  const mW = round(width * k);
  const mH = round(height * k);
  const map = [];
  map.push(`<defs><pattern id="region-decode-hatch" width="5" height="5" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
    <rect width="5" height="5" fill="${ACCENT}"/>
    <path d="M0 0V5" stroke="${ACCENT_STRONG}" stroke-width="1.5"/>
  </pattern></defs>`);
  map.push(`<rect x="${mX}" y="${mTop}" width="${mW}" height="${mH}" fill="${SURFACE}"/>`);
  const blockRect = (task) =>
    `x="${round(mX + task.tileX * k)}" y="${round(mTop + task.tileY * k)}" width="${round(task.width * k)}" height="${round(task.height * k)}"`;
  plan.tasks.forEach((task, id) => {
    if (!touched.has(id))
      map.push(
        `<rect ${blockRect(task)} fill="none" stroke="${RULE}" stroke-width=".5" stroke-opacity=".7"/>`,
      );
  });
  for (const id of touched) {
    map.push(
      `<rect ${blockRect(plan.tasks[id])} fill="url(#region-decode-hatch)" stroke="${ACCENT_STRONG}" stroke-width=".8"/>`,
    );
  }
  for (let r = 0; r < levels; r += 1) {
    const res = plan.resolutions[r];
    map.push(
      `<rect x="${mX}" y="${mTop}" width="${round(res.width * k)}" height="${round(res.height * k)}" fill="none" stroke="${INK_SOFT}" stroke-width="1"/>`,
    );
  }
  map.push(
    `<rect x="${mX}" y="${mTop}" width="${mW}" height="${mH}" fill="none" stroke="${RULE_STRONG}" stroke-width="1.2"/>`,
  );
  const prev = plan.resolutions[levels - 1];
  const bandLabel = (x, y, label) =>
    t(x, y, label, { font: MONO, size: 12, weight: 700, fill: INK_MUTE });
  map.push(bandLabel(mX + prev.width * k + 8, mTop + 16, "HL"));
  map.push(bandLabel(mX + 8, mTop + prev.height * k + 16, "LH"));
  map.push(bandLabel(mX + prev.width * k + 8, mTop + prev.height * k + 16, "HH"));
  /* Each point's coefficient position at the finest level: (x >> 1, y >> 1)
     offset into each subband — the geometry the touched clusters sit on. */
  for (const point of points) {
    const hx = point.x >> 1;
    const hy = point.y >> 1;
    for (const [ox, oy] of [
      [prev.width, 0],
      [0, prev.height],
      [prev.width, prev.height],
    ]) {
      const x = mX + (ox + hx) * k;
      const y = mTop + (oy + hy) * k;
      map.push(
        `<path d="M${round(x - 3)} ${round(y)} h6 M${round(x)} ${round(y - 3)} v6" stroke="${INK}" stroke-width="1.1"/>`,
      );
    }
  }
  map.push(
    t(
      mX + mW,
      mTop + mH + 20,
      "tile buffer: the finest subbands ring the coarser levels, recursively",
      {
        font: MONO,
        size: 12,
        fill: INK_MUTE,
        anchor: "end",
      },
    ),
  );

  /* ── Panel C: the sublinear cost curve, computed by decodeJ2kRegion ── */
  const cTop = mTop + mH + 90;
  const barX = 110;
  const barW = 440;
  const bars = [];
  series.forEach((entry, index) => {
    const y = cTop + 44 + index * 26;
    bars.push(
      t(barX - 10, y + 10, `${entry.count} ${entry.count === 1 ? "point" : "points"}`, {
        font: MONO,
        size: 12,
        fill: INK,
        anchor: "end",
      }),
    );
    bars.push(
      `<rect x="${barX}" y="${y}" width="${round((entry.decoded / total) * barW)}" height="13" fill="${ACCENT}" stroke="${ACCENT_STRONG}" stroke-width=".8"/>`,
    );
    bars.push(
      t(barX + (entry.decoded / total) * barW + 8, y + 11, `${entry.decoded}`, {
        font: MONO,
        size: 12,
        weight: 700,
        fill: ACCENT_STRONG,
      }),
    );
  });
  const barsBottom = cTop + 44 + series.length * 26;
  bars.push(
    `<path d="M${barX + barW} ${cTop + 38} V${barsBottom}" stroke="${INK_SOFT}" stroke-width="1.2" stroke-dasharray="5 4"/>`,
  );
  bars.push(
    t(barX + barW, cTop + 32, `${total} = every codeblock (full decode)`, {
      font: MONO,
      size: 12,
      fill: INK_SOFT,
      anchor: "end",
    }),
  );
  const pointsFactor = series[series.length - 1].count / series[0].count;
  const blocksFactor = series[series.length - 1].decoded / series[0].decoded;
  const factorLines = wrapText(
    `points ×${pointsFactor} -> codeblocks ×${Math.round(blocksFactor)}: nearby points share windows, and every point's coarse-level ancestry converges`,
    W,
    { family: "ibm-plex-mono", weight: 400, size: 12 },
  );
  bars.push(wrapped(0, barsBottom + 22, factorLines, { font: MONO, size: 12, fill: INK_SOFT }, 17));
  const cBottom = barsBottom + 22 + (factorLines.length - 1) * 17;

  const rows = [
    {
      term: "touched",
      text:
        `filled + hatched: the ${four.decoded} codeblocks whose bytes this 4-point decode ` +
        `entropy-decoded (the set is read off the decode itself and equals its codeblocksDecoded)`,
    },
    {
      term: "untouched",
      text:
        `outline only: the other ${total - four.decoded} codeblocks are skipped after the ` +
        `packet-structure parse; their bytes are never entropy-decoded`,
    },
    {
      term: "crosses",
      text:
        "each requested point's coefficient position in the three finest subbands; the same " +
        "four neighbourhoods recur at every coarser level, which is why cost tracks codeblocks, not points",
    },
  ];
  const ledger = ledgerRows(rows, W, cBottom + 28);

  const body = `${panelChip(0, 8, "A")}
  ${t(34, 26, "THE REQUEST", { font: DISPLAY, size: 18, weight: 800, ls: 0.36 })}
  ${t(W, 25, "image space", { font: MONO, size: 11, fill: INK_MUTE, anchor: "end" })}
  <line x1="0" y1="42" x2="${W}" y2="42" stroke="${RULE_STRONG}" stroke-width="1.2"/>
  ${imagePanel.join("\n  ")}
  ${panelChip(0, bTop + 8, "B")}
  ${t(34, bTop + 26, "WHAT IT TOUCHES", { font: DISPLAY, size: 18, weight: 800, ls: 0.36 })}
  ${t(W, bTop + 25, `${total} codeblocks · ${levels} decomposition levels`, { font: MONO, size: 11, fill: INK_MUTE, anchor: "end" })}
  <line x1="0" y1="${bTop + 42}" x2="${W}" y2="${bTop + 42}" stroke="${RULE_STRONG}" stroke-width="1.2"/>
  ${map.join("\n  ")}
  ${panelChip(0, cTop - 34, "C")}
  ${t(34, cTop - 16, "CODEBLOCKS TOUCHED AS POINTS MULTIPLY", { font: DISPLAY, size: 18, weight: 800, ls: 0.36 })}
  <line x1="0" y1="${cTop}" x2="${W}" y2="${cTop}" stroke="${RULE_STRONG}" stroke-width="1.2"/>
  ${t(0, cTop + 18, "same field · same seed per count", { font: MONO, size: 11, fill: INK_MUTE })}
  ${bars.join("\n  ")}
  ${ledger.markup}`;

  return frame({
    id: "region-decode",
    title: "Region decode codeblock cost",
    lesson: `decodeJ2kRegion decodes only codeblocks touched by requested points: 4 points on a ${samples.toLocaleString("en-CA")}-sample HRDPS field decode ${four.decoded} of ${total}.`,
    description: `Three stacked panels. First, the ${width} × ${height} HRDPS continental field with 4 scattered sample points marked. Next, the codestream's tile buffer showing all ${total} codeblocks across ${levels} decomposition levels, with the ${four.decoded} entropy-decoded blocks hatched around each point's subband neighbourhoods. Below, touched block counts as the scatter grows: ${series.map((entry) => `${entry.count} point${entry.count === 1 ? "" : "s"} -> ${entry.decoded}`).join(", ")} of ${total} codeblocks; multiplying points by ${pointsFactor} increases decoded codeblocks by ${Math.round(blocksFactor)}×.`,
    caption:
      "Measured with decodeJ2kRegion on a real HRDPS continental JPEG 2000 codestream; hatched cells mark the exact codeblocks entropy-decoded for the four sample points.",
    units: "codeblocks count · points count · samples count · coordinates gridpoints",
    bodyWidth: W,
    bodyHeight: cBottom + 28 + ledger.height,
    body,
  });
}

async function composeAnalyzeEnvelope(ctx) {
  const { analyzeForecast, ANALYZE_VOCABULARY_VERSION } =
    await ctx.importPackage("briefing/analyze");
  const meta = ctx.scenarioMeta("convective-cycle");
  const profile = await ctx.loadProfile("convective-cycle");
  const envelope = analyzeForecast(profile, { launch: meta.launch });
  if (envelope.extensions !== undefined) {
    throw new Error(
      "[analyze-envelope] the teaching envelope grew extensions; this figure states their absence",
    );
  }

  /* The left card quotes the envelope analyzeForecast computed at
     figure-generation time; the list beneath it is compare.md's validation
     list. The chips pair each validated field with its validation. */
  const cardW = 720;
  const q = (value) => `"${value}"`;
  const groups = [
    {
      label: "IDENTITY · THE MEMBER KEY AND ITS SITE",
      rows: [
        { chip: "1", text: `vocabularyVersion: ${envelope.vocabularyVersion}` },
        { chip: "6", text: `model: ${q(envelope.model)}` },
        { text: `run: { referenceTime: ${q(envelope.run.referenceTime)} }` },
        { chip: "2", text: `site: { id: ${q(envelope.site.id)},` },
        { text: `        launchAltitudeM: ${envelope.site.launchAltitudeM},` },
        { text: `        modelElevationM: ${envelope.site.modelElevationM} }` },
        { chip: "3", text: `timeZone: ${q(envelope.timeZone)} (${envelope.timeZoneSource})` },
      ],
    },
    {
      label: "THE SELF-DESCRIPTION · REQUIRED SINCE V4",
      accent: true,
      rows: [
        {
          chip: "4",
          text: `thresholds: { ${Object.keys(envelope.thresholds).length} kinds, fully resolved }`,
        },
        { chip: "5", text: `deterministic: ${envelope.deterministic}` },
        { chip: "5", text: `coveredDays: [${envelope.coveredDays.map(q).join(", ")}]` },
        { text: "extensions: absent, not empty" },
      ],
    },
    {
      label: "THE STATEMENTS",
      rows: [
        { text: `findings: [ ${envelope.findings.length} findings, each with` },
        { text: "            its thresholds and cited evidence ]" },
        {
          text: `stepHours: ${envelope.stepHours} · hours: ${envelope.hours}`,
        },
      ],
    },
  ];

  const card = [];
  card.push(
    t(16, 26, "ONE SERIALIZED ENVELOPE", { font: DISPLAY, size: 18, weight: 800, ls: 0.36 }),
  );
  card.push(
    t(cardW - 16, 25, "computed by analyzeForecast", {
      font: MONO,
      size: 11,
      fill: INK_MUTE,
      anchor: "end",
    }),
  );
  card.push(
    `<line x1="0" y1="40" x2="${cardW}" y2="40" stroke="${RULE_STRONG}" stroke-width="1.2"/>`,
  );
  let cy = 64;
  for (const group of groups) {
    if (group.accent) {
      const boxTop = cy - 16;
      const boxHeight = 24 + group.rows.length * 24;
      card.push(
        `<rect x="8" y="${boxTop}" width="${cardW - 16}" height="${boxHeight}" fill="${SURFACE_ACCENT}" stroke="${ACCENT_STRONG}" stroke-width="1.4"/>`,
      );
    }
    card.push(
      t(16, cy, group.label, {
        font: MONO,
        size: 11,
        weight: 700,
        ls: 0.4,
        fill: group.accent ? ACCENT_STRONG : INK_MUTE,
      }),
    );
    cy += 24;
    for (const row of group.rows) {
      if (row.chip) card.push(chip(26, cy - 4, row.chip));
      card.push(t(42, cy, row.text, { font: MONO, size: 12, fill: INK }));
      cy += 24;
    }
    cy += 10;
  }
  const cardHeight = cy;
  card.unshift(
    `<rect width="${cardW}" height="${cardHeight}" fill="${SURFACE}" stroke="${RULE_STRONG}" stroke-width="1.2"/>`,
  );

  const validations = [
    {
      n: "1",
      text:
        `vocabularyVersion: strict equality with this package's ANALYZE_VOCABULARY_VERSION ` +
        `(${ANALYZE_VOCABULARY_VERSION}); skew throws with the remedy named: re-analyze, or compare ` +
        "with the package that produced it",
    },
    {
      n: "2",
      text:
        "site.id and site.launchAltitudeM: one comparison, one site, one launch; a mismatch " +
        "throws, null-vs-number included",
    },
    { n: "3", text: "timeZone: day keys pair only in one zone" },
    {
      n: "4",
      text:
        "thresholds: deep equality, naming the first differing path " +
        "(thermalWindow.wstarMinMps: 0.9 vs 0.8)",
    },
    {
      n: "5",
      text:
        "thresholds / deterministic / coveredDays present: the runtime door for parsed JSON an " +
        "old-enough serialization fails; deterministic is the precomputed p50 fact, never re-derived",
    },
    {
      n: "6",
      text:
        "(model, run.referenceTime): member identity since vocabulary 2; the same run twice " +
        "is a programming error and throws",
    },
  ];
  const rightX = 0;
  const rightW = cardW;
  const rightTop = cardHeight + 34;
  const right = [];
  right.push(
    t(rightX, rightTop + 26, "COMPAREANALYSES VALIDATION CHECKS", {
      font: DISPLAY,
      size: 18,
      weight: 800,
      ls: 0.36,
    }),
  );
  right.push(
    `<line x1="${rightX}" y1="${rightTop + 40}" x2="${rightX + rightW}" y2="${rightTop + 40}" stroke="${RULE_STRONG}" stroke-width="1.2"/>`,
  );
  const list = legendRows(validations, rightW, 0);
  right.push(`<g transform="translate(${rightX} ${rightTop + 62})">${list.markup}</g>`);

  const noteLines = wrapText(
    "compareAnalyses reads timeZone, launch, and thresholds from the members and validates consistency across them",
    cardW,
    { family: "ibm-plex-mono", weight: 400, size: 12 },
  );
  const noteTop = rightTop + 62 + list.height + 24;
  const bodyHeight = noteTop + (noteLines.length - 1) * 17 + 6;
  const body = `${card.join("\n  ")}
  ${right.join("\n  ")}
  ${wrapped(0, noteTop, noteLines, { font: MONO, size: 12, fill: INK_SOFT }, 17)}`;

  return frame({
    id: "analyze-envelope",
    title: "Serialized ForecastAnalysis validation",
    lesson:
      "ForecastAnalysis embeds the identity, thresholds, timezone, and flags that compareAnalyses validates, allowing cached analyses to compare without reopening raw profiles.",
    description: `Serialized ForecastAnalysis fields from analyzeForecast: vocabularyVersion ${envelope.vocabularyVersion}, model and run referenceTime, site and launch altitude, timezone and source, resolved thresholds across ${Object.keys(envelope.thresholds).length} kinds, deterministic flag, coveredDays, and absent extensions. Beneath it, the six validation checks run by compareAnalyses: vocabulary version, site and launch, timezone, threshold equality, required self-description fields, and duplicate member identity.`,
    caption:
      "Fields shown come from analyzeForecast on a sample profile; each numbered check below throws a distinct named error on mismatch.",
    units: "no numeric scale · a document anatomy",
    bodyWidth: cardW,
    bodyHeight,
    body,
  });
}

async function composeReliefPercentiles(ctx) {
  /* Both panels read the committed site-context sample document at
     figure-generation time (the same bytes the site serves at
     /data-sample/site-context.json), so the figure drifts with the data. */
  const context = JSON.parse(
    readFileSync(join(ctx.root, "site/public/data-sample/site-context.json"), "utf8"),
  );
  const panels = [
    {
      chip: "A",
      slug: "test-hill",
      heading: "LOCAL RISE IN LARGER TERRAIN",
    },
    {
      chip: "B",
      slug: "test-valley",
      heading: "VALLEY FLOOR ACROSS RADII",
    },
  ].map((spec) => {
    const site = context.sites[spec.slug];
    if (!site) throw new Error(`[relief-percentiles] ${spec.slug} left the sample document`);
    return { ...spec, site };
  });

  const panelW = 720;
  const plotTop = 96;
  const plotHeight = 210;
  const barW = 96;
  const barXs = [150, 362, 574];
  const panelHeight = plotTop + plotHeight + 44;
  const x0 = 0;

  const panelMarkup = (spec, y0) => {
    const { terrain } = spec.site;
    const discs = terrain.relief;
    const minM = Math.min(...discs.map((disc) => disc.minM));
    const maxM = Math.max(...discs.map((disc) => disc.maxM));
    const pad = (maxM - minM) * 0.08;
    const yFor = (m) =>
      plotTop + plotHeight - ((m - (minM - pad)) / (maxM - minM + pad * 2)) * plotHeight;

    const parts = [];
    parts.push(panelChip(x0, 8, spec.chip));
    parts.push(t(x0 + 34, 26, spec.heading, { font: DISPLAY, size: 17, weight: 800, ls: 0.36 }));
    parts.push(t(x0 + 16, 52, spec.slug, { font: MONO, size: 12, weight: 700, fill: INK_SOFT }));
    parts.push(
      t(
        x0 + panelW - 16,
        52,
        `launch pick ${spec.site.elevation.elevationM} m · ${spec.site.elevation.source}`,
        { font: MONO, size: 12, weight: 700, fill: ACCENT_STRONG, anchor: "end" },
      ),
    );
    parts.push(
      `<line x1="${x0}" y1="64" x2="${x0 + panelW}" y2="64" stroke="${RULE_STRONG}" stroke-width="1.2"/>`,
    );

    discs.forEach((disc, index) => {
      const bx = x0 + barXs[index];
      const yMax = yFor(disc.maxM);
      const yMin = yFor(disc.minM);
      parts.push(
        `<rect x="${bx}" y="${round(yMax)}" width="${barW}" height="${round(yMin - yMax)}" fill="${SURFACE_SUNKEN}" stroke="${RULE_STRONG}" stroke-width="1.2"/>`,
      );
      parts.push(
        t(bx + barW / 2, yMax - 8, `${localeRound(disc.maxM)} m`, {
          font: MONO,
          size: 12,
          fill: INK_SOFT,
          anchor: "middle",
        }),
      );
      parts.push(
        t(bx + barW / 2, yMin + 14, `${localeRound(disc.minM)} m`, {
          font: MONO,
          size: 12,
          fill: INK_SOFT,
          anchor: "middle",
        }),
      );
      parts.push(
        t(bx + barW / 2, plotTop + plotHeight + 34, `${disc.radiusKm} km`, {
          font: MONO,
          size: 12,
          weight: 700,
          anchor: "middle",
        }),
      );
    });

    const launchY = yFor(spec.site.elevation.elevationM);
    parts.push(
      `<line x1="${x0 + 76}" y1="${round(launchY)}" x2="${x0 + panelW - 28}" y2="${round(launchY)}" stroke="${ACCENT_STRONG}" stroke-width="1.6" stroke-dasharray="6 4"/>`,
    );
    parts.push(
      `<text x="${x0 + 70}" y="${round(launchY + 4)}" text-anchor="end" fill="${ACCENT_STRONG}" font-family="${MONO}" font-size="12" font-weight="700" stroke="${HALO}" stroke-width="3" paint-order="stroke">${esc("launch")}</text>`,
    );
    /* Chips last, so the launch line runs beneath their labels. */
    discs.forEach((disc, index) => {
      const bx = x0 + barXs[index];
      parts.push(
        `<rect x="${bx + 8}" y="${round(launchY - 12)}" width="${barW - 16}" height="19" fill="${ACCENT}" stroke="${HALO}" stroke-width="1.2"/>`,
      );
      parts.push(
        t(bx + barW / 2, launchY + 2.5, `p${disc.percentile}`, {
          font: MONO,
          size: 12,
          weight: 800,
          fill: ACCENT_INK,
          anchor: "middle",
        }),
      );
    });
    parts.push(
      t(x0 + 16, plotTop + plotHeight + 34, "disc radius", {
        font: MONO,
        size: 11,
        fill: INK_MUTE,
      }),
    );
    return `<g transform="translate(0 ${y0})">
  ${parts.join("\n  ")}
  </g>`;
  };

  const rows = [
    {
      term: "the bars",
      text:
        "each relief disc's minM-to-maxM terrain span, from the committed document: one " +
        "consistent elevation model (glo30) across every site, so the numbers compare",
    },
    {
      term: "percentile",
      text:
        "the launch elevation's rank among the disc's terrain, a topological reading rather than a " +
        "height fraction: 100 is the local summit, 50 mid-slope; aspectDeg goes low-confidence " +
        "near 100",
    },
    {
      term: "the line",
      text: "measured launch elevation (lidarbc here), used for the launch line and launch-relative analysis",
    },
    {
      term: "read together",
      text: "compare radii side by side: high at 1 km and low at 10 km indicates a foothill beside taller terrain; falling across all radii indicates a valley floor",
    },
  ];
  const panelGap = 28;
  const panelsHeight = panelHeight * 2 + panelGap;
  const ledger = ledgerRows(rows, panelW, panelsHeight + 14);

  const body = `${panelMarkup(panels[0], 0)}
  <line x1="0" y1="${panelHeight + panelGap / 2}" x2="${panelW}" y2="${panelHeight + panelGap / 2}" stroke="${RULE}" stroke-width="1"/>
  ${panelMarkup(panels[1], panelHeight + panelGap)}
  ${ledger.markup}`;

  return frame({
    id: "relief-percentiles",
    title: "Terrain relief across radii",
    lesson:
      "Compare relief percentiles across 1, 3, and 10 km discs: a local high point at 1 km can rank low within surrounding 10 km mountains.",
    description:
      "Two panels of three relief discs each from the sample site-context document. Upper, test-hill: launch elevation ranks at the 73rd percentile at 1 km, 60th at 3 km, and 52nd at 10 km. Lower, test-valley: 60th at 1 km, 43rd at 3 km, and 12th at 10 km as surrounding mountains enter the disc. The dashed line marks the measured launch elevation across each min-to-max bar.",
    caption:
      "Bar spans show GLO-30 minM to maxM elevations from the sample site-context document; chips show each disc's percentile rank at the dashed launch elevation.",
    units: "elevations m MSL · disc radii km · percentile rank 0-100",
    bodyWidth: panelW,
    bodyHeight: panelsHeight + 14 + ledger.height,
    body,
  });
}

export const PAGE_FIGURE_TARGETS = [
  {
    id: "docs-contract-anatomy",
    file: "briefing/docs/figures/contract-anatomy.svg",
    compose: composeContractAnatomy,
  },
  {
    id: "docs-derive-sink-rate",
    file: "briefing/docs/figures/derive-sink-rate.svg",
    compose: composeDeriveSinkRate,
  },
  {
    id: "docs-analyze-findings",
    file: "briefing/docs/figures/analyze-findings.svg",
    compose: composeAnalyzeFindings,
  },
  {
    id: "docs-compare-agreement",
    file: "briefing/docs/figures/compare-agreement.svg",
    compose: composeCompareAgreement,
  },
  {
    id: "docs-first-meteogram",
    file: "briefing/docs/figures/first-meteogram.svg",
    compose: composeFirstMeteogram,
  },
  {
    id: "docs-scene-anatomy",
    file: "briefing/docs/figures/scene-anatomy.svg",
    compose: composeSceneAnatomy,
  },
  {
    id: "docs-inspector-selection",
    file: "briefing/docs/figures/inspector-selection.svg",
    compose: composeInspectorSelection,
  },
  {
    id: "docs-token-contrast",
    file: "briefing/docs/figures/token-contrast.svg",
    compose: composeTokenContrast,
  },
  {
    id: "docs-token-reference",
    file: "briefing/docs/figures/token-reference.svg",
    compose: composeTokenReference,
  },
  {
    id: "docs-analyze-envelope",
    file: "briefing/docs/figures/analyze-envelope.svg",
    compose: composeAnalyzeEnvelope,
  },
  {
    id: "docs-relief-percentiles",
    file: "briefing/docs/figures/relief-percentiles.svg",
    compose: composeReliefPercentiles,
  },
  {
    id: "docs-two-transports",
    file: "forecast/docs/figures/two-transports.svg",
    compose: composeTwoTransports,
  },
  {
    id: "docs-rotated-grid",
    file: "grib/docs/figures/rotated-grid.svg",
    compose: composeRotatedGrid,
  },
  {
    id: "docs-region-decode",
    file: "j2k/docs/figures/region-decode.svg",
    compose: composeRegionDecode,
  },
];
