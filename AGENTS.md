# cptr contributor instructions

- Read README.md and docs/data.md before editing research or filters.
- data/devices.json is the research source. Build outputs are generated and ignored.
- Browser and tooling source is TypeScript. No Python application runtime.
- Never mix device-level maxima to invent a capture mode. Apply all mode constraints together.
- Never mix offers to satisfy currency, price type and budget constraints.
- Preserve unknown, scoped, related-model and contradictory evidence. Vendor claims are not measurements.
- Research updates need source URLs, observation dates and exact variant/firmware caveats where known. Retain discovered leads rather than deleting them to fit a shortlist.
- Run npm run verify after changes. Browser-test changed interactions and mobile layouts using an existing browser; do not install a browser binary.
- Review derivation changes independently before deploying. Deployment is an explicit step after checks.
- Do not publish registry packages, pick a public license or change source visibility without an owner decision.
