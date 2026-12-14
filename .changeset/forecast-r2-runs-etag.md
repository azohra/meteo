---
"@azohra/meteo.forecast": patch
---

Fix forecast publishing to Cloudflare R2 by requesting an uncompressed `runs.json` and using a strong ETag for conditional updates.
