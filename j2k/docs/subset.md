---
title: "The subset"
description: "The exact codestream shape @azohra/meteo.j2k decodes, measured from the feeds. Anything outside it fails with a named UnsupportedJ2kError."
---

The decoder supports only the codestream features listed below, covering
both codestream lineages found in ECCC's GRIB2 feeds: the twelve
OpenJPEG-encoded ECCC fields in the
[twenty-message golden corpus](/docs/grib/correctness/) (GDPS, GEPS,
HRDPS, RDPS, REPS, and RAQDPS; the corpus's NOAA messages use complex
packing, not JPEG 2000) and the JasPer-encoded fields produced for some
RDPS parameters.

- J2K Part 1 raw codestream. There is no JP2 container, because GRIB
  embeds bare SOC..EOC.
- One tile covering the whole grid, with one tile-part.
- One greyscale component with no subsampling. The feeds use
  12/16/20/24-bit unsigned samples; the decoder accepts any depth up to 28
  bits, signed or unsigned. The 28-bit ceiling comes from storing doubled
  Tier-1 magnitudes in signed 32-bit integers without overflow across
  subbands.
- Reversible 5/3 wavelet with no quantization (QCD style 0). The decoder
  honours a tile-part QCC that restates style-0 quantization for the
  component, as JasPer fields do when their subband exponents differ from
  the main QCD.
- One quality layer and DEFAULT precincts (the implicit 2^15 grid), giving
  one whole-tile precinct for gridded fields and multiple precincts for
  JasPer's one-row bitmapped fields (813275×1 spans 25 precincts at r=5).
- Default codeblock style and 64×64 codeblocks.
- 5 decomposition levels (any level count in `[0, 32]` is accepted because
  the loops are generic).
- No ROI.

## Unsupported features fail loudly

Any codestream outside this subset throws an `UnsupportedJ2kError` naming
the rejected feature and reason. Rejected features include multiple tiles,
tile-parts, components, or layers; the 9/7 irrational wavelet; explicit
precinct partitions; RGN, COC, and POC markers; main-header QCC; PPM/PPT
packed headers; any non-default codeblock style bit (named individually);
SOP/EPH markers; and scalar quantization.

The scope is deliberately narrow: a tripped guard signals a feed format
change immediately rather than falling back silently. Subset guards are
implemented in
[`src/codestream.ts`](https://github.com/azohra/meteo/blob/main/j2k/src/codestream.ts),
and `UnsupportedJ2kError` and `J2kFormatError` are defined in
[`src/errors.ts`](https://github.com/azohra/meteo/blob/main/j2k/src/errors.ts).

The progression-order guard allows all three resolution-major orders
interchangeably, because with one layer and one component they emit the
same resolution-then-precinct packet sequence. It also allows
position-major orders (PCRL/CPRL) whenever every resolution has a single
precinct, since all five orders produce the same packet sequence in that
case.

## JasPer codestreams

Most ECCC fields are encoded with OpenJPEG, but some RDPS fields (such as
`CAPE_Sfc` and `CIN_Sfc`) include a `"Creator: JasPer"` COM marker. These
codestreams differ from the OpenJPEG fixtures in three ways that required
explicit decoder support:

- **Bitmapped one-row geometry:** coded values are flattened to an
  813275×1 image (GRIB2 section 6 bitmap over an 1140×1045 grid).
- **Multiple precincts:** because 813275 exceeds the default 2^15 precinct
  width, upper resolutions span multiple precincts (25 at r=5), breaking
  the single-packet-per-resolution case. Supporting this is why
  `packets.ts` walks the full precinct grid.
- **Tile-part QCC override and 24-bit depth:** the tile-part header
  restates style-0 quantization in a QCC marker with different subband
  exponents than the main QCD (changing Mb per band). Ignoring the
  tile-part QCC mis-decodes every codeblock. Samples are also 24-bit,
  deeper than the 20-bit RAQDPS corpus fixture.

The fixture (`rdps-cape-sfc-jasper`) is committed beside the golden corpus
with its own oracle checksums. See
[`grib/test/fixtures/README.md`](https://github.com/azohra/meteo/blob/main/grib/test/fixtures/README.md)
for provenance and [Two-ring correctness](/docs/j2k/correctness/) for how
it is tested.
