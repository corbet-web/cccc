# cccc contributor instructions

- Read README.md and docs/data.md before editing research or filters.
- data/devices/*.yaml and the catalogue YAML files are the authoritative research database. Build outputs are generated and ignored.
- Application, build, CLI and MCP code is TypeScript, explicitly selected by the owner. Use Deno and share catalogue operations through src/core; Svelte renders the website. ccht's existing Wasm remains a dependency.
- Never mix device-level maxima to invent a capture mode. Apply all mode constraints together.
- Never mix offers to satisfy currency, price type and budget constraints.
- Preserve unknown, scoped, related-model and contradictory evidence. Vendor claims are not measurements.
- Research updates need source URLs, observation dates and exact variant/firmware caveats where known. Retain discovered leads rather than deleting them to fit a shortlist.
- Run deno task verify after changes. Browser-test changed interactions and mobile layouts using an existing browser; do not install a browser binary.
- Review derivation changes independently before deploying. Deployment is an explicit step after checks.
- The owner selected cccc, public corbet-web hosting, and authorized this product work. Keep cvdb separate. CI/CD is outside scope: do not change CI files or services.
