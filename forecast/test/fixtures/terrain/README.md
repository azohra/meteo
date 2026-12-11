# Terrain math fixtures

Each fixture stores a real streamed COG window (values, mask, window
placement, and pixel-centre vectors) alongside the retired Python
implementation's outputs for bilinear elevation, Horn slope/aspect, relief
discs, land-cover composition, and projected-CRS point sampling.
`forecast/test/terrain-fixtures.test.ts` checks the TypeScript port against
those production Python numbers offline.

- `glo30-dundee.json`: `terrain_from_window` on a real GLO-30 window.
- `worldcover-dundee.json`: `land_cover_from_window` on a real WorldCover
  window.
- `projected-points.json`: `rasterio.warp` point transforms and
  `_projected_point` on real MRDEM-30 and LidarBC 5×5 windows.

These fixtures were generated on 2026-08-11 from live endpoints by
`generate_fixtures.py`, a rasterio script retired with the Python pipeline
(preserved in git history). Keep the committed bytes frozen: they pin the
TypeScript port to the numbers production published, and the Python source
tree no longer exists to regenerate them. When fixture coverage needs to
expand, use the live regeneration gate (`TERRAIN_LIVE=1` in
`forecast/test/terrain-regenerate.test.ts`), which reproduces the committed
`scenarios/catalog/site-context.json` byte-for-byte from live COGs.
