# Continuous verification

The repository declares its `verify` job in `.ci/ccid.toml`. It uses Crow and a
verified, immutable ccid runtime. Checks run sequentially with Node.js 26 or later:

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run check
npm run test
npm run build
```

The lockfile determines dependencies. Dependency lifecycle scripts remain disabled.
The `build` task clears `NODE_OPTIONS`: Deno's Node workers refuse an option they do not know, and the job may set one.

The job records Node and npm versions, reuses the supplied persistent npm cache,
and checks generated adapter consistency before running the declared checks.
Its ccid budget is two jobs, two test threads and a ten-minute command deadline.
The build validates source records and generates the static site, SQLite database,
CSV exports and counts. Tests exercise filtering and preservation of sourced data.

Maintain the generated adapter and inventory with the pinned ccid runtime:

```sh
ccid render --repo .
ccid render --repo . --check
ccid check --repo . --check verify --plan
ci-job plan --repo . --branch main --job verify
```

Commit `.ci/ccid.toml`, `.ci/jobs.json` and the generated
`.crow/repository-jobs.yaml` together. A registered scheduler submits committed
source; local edits are not remote validation. The job supplies no publishing or
deployment credentials and does not deploy the site. Scheduler registration and
submission are separate from adapter generation.
