# cccc contributor instructions

- Read README.md and docs/data.md before editing research or filters.
- data/devices/*.yaml and the catalogue YAML files are the authoritative research database. Build outputs are generated and ignored.
- Browser/build source is TypeScript with Svelte. The CLI is Python, explicitly selected by the owner. Rust is not required.
- Never mix device-level maxima to invent a capture mode. Apply all mode constraints together.
- Never mix offers to satisfy currency, price type and budget constraints.
- Preserve unknown, scoped, related-model and contradictory evidence. Vendor claims are not measurements.
- Research updates need source URLs, observation dates and exact variant/firmware caveats where known. Retain discovered leads rather than deleting them to fit a shortlist.
- Run npm run verify after changes. Browser-test changed interactions and mobile layouts using an existing browser; do not install a browser binary.
- Review derivation changes independently before deploying. Deployment is an explicit step after checks.
- The owner selected cccc, public corbet-web hosting, and authorized this product work. Keep cvdb separate. CI/CD is outside scope: do not change CI files or services.
