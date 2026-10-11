# Manual Netlify deployment

The static Svelte build, Edge HTTP/SSE forwarding, price reads and country hint
share one site. Git YAML remains specification authority; CLI/MCP continue to run
locally from JSR. Conversation state and catalogue tools execute in the browser,
including ccht Wasm. Anonymous OpenCode Free inference is disabled under the
provider's current usage restriction.

`netlify.toml` declares the price and location routes. Chat's inline configuration
declares its route together with the native rate limit, without a duplicate TOML
declaration:

| Route | Implementation |
|---|---|
| `/api/ai/*` | Chat Edge function: unavailable Free discovery and local restriction response; reusable HTTP/SSE transport |
| `/api/v1/prices` | Price Edge function: public latest observations |
| `/api/v1/prices/history` | Price Edge function: permitted history |
| `/api/v1/location` | Country-only Edge hint, private and uncached |
| Static pages and downloads | Locally generated `dist/` |

The production collector is `netlify/functions/collect-prices.ts`. Its inline
schedule is hourly UTC. Set `CCCC_PRICE_CONTEXT=production` and
`PRICE_COLLECTION_ENABLED=true` through the Netlify CLI/UI/API for the production
context only; leave them unset in previews. Netlify's built-in `CONTEXT` is a
build variable, not a runtime Function variable. Leave collection disabled until
source access and the site's allowance have been checked. Preview deploys must
not collect prices.
The store is Netlify Blobs; latest and history obey the shared source policy.
No public price-write endpoint or Git-connected build is configured here.
Chat uses Netlify's native100-request/minute limit per IP and domain; enforcement
can lag by10seconds. This is not a global monthly allowance cap.

## Build and deploy

Build with Deno and prepare Netlify's separate import map from `deno.json`.
The preparation retains URL mappings but lets Netlify vendor installed npm
dependencies from Deno's locked `node_modules` layout; ESZIP does not load `npm:`
specifier mappings directly:

```sh
deno install
deno task verify
deno task netlify:check
deno task netlify:prepare
```

Use an authenticated operator CLI and an existing site ID. The CLI is external
deployment tooling and may require Node; it is not the product runtime or an npm
distribution of cccc. A pinned invocation is:

```sh
npm exec --yes --package=netlify-cli@27.12.0 -- netlify deploy --no-build --dir=dist --functions=netlify/functions --site="$NETLIFY_SITE_ID"
```

This creates a draft deploy. `deno task netlify:deploy` uses that pinned operator
CLI for the same draft operation with an already linked site. It does not build
the product. Confirm static downloads, Edge routes, source revision/hash,
chat streaming/cancellation, price fallback and mobile controls on that draft.
Production uses the same explicit CLI command with `--prod`, from a clean
committed source build. Never use site-creation flags or connect the Git repository
as part of this workflow. Scheduled functions run on published production deploys;
a static-folder upload alone is insufficient to deploy these server routes.

Keep credentials in the operator environment, not this repository. Netlify
provides the runtime's site-scoped Blobs access. Merchant credentials are not
needed for the initial permitted public sources. Do not configure paid inference,
attach a payment card, upgrade a plan, migrate an existing Legacy plan or enable
automatic credit recharge as part of deployment.

## Free allowance

Check the actual site's team plan and existing usage before publication. Legacy
Free and newer credit-based Free are different plans: Legacy Free allowances
include100GB bandwidth,1M Edge invocations,125k function invocations,
100GB-hours of function runtime and300 build minutes; a current
credit-based Free team instead shares a300-credit budget across its projects and
services. Do not apply a new-plan credit estimate to a Legacy account or assume
either allowance is unused. Manual local builds avoid hosted build minutes, but
requests, downloads, functions and stored observations still consume resources.
Any future permitted inference channel also consumes the hosting allowance.

## Chat provider availability

An earlier bounded anonymous OpenCode request returned success on 2026-10-11,
but did not establish permission for website inference. Latest direct and draft
website attempts return HTTP 403 `FreeTierError`, explicitly requiring use from
within OpenCode. Successful model-list requests prove only discovery. A relay
does not grant permission to bypass that provider restriction.

The default relay therefore returns local discovery metadata
`inference_available: false` with an empty model list and a safe reason. Chat POSTs
are rejected locally with the same specific safe 403; neither default route
contacts OpenCode. The browser shows the restriction and disables sending. The
transport's streaming, cancellation, tool-loop and Free-model validation are
tested using explicitly enabled fixtures. No alternative provider, paid fallback,
provider credentials or spoofed OpenCode client is configured.

## Country and language

The page defaults to automatic country detection and the browser's language.
The location endpoint returns only a validated ISO country code or `null`, using
Netlify's `context.geo.country.code`; it returns no city, coordinates or IP and
does not contact an external IP service. The country hint is approximate and is
not retained in preference storage. Visitors can choose a country or all markets
independently from a language tag, and overrides persist locally when available.

Only an explicit country market on a price observation changes price references.
Unknown or unmapped markets remain visible. Seller origin and currency do not
establish shipping eligibility. Complete offer details and comparisons retain all
markets. Numbers use the chosen locale without currency conversion; English
interface labels are the fallback, while the selected language is also supplied
to chat. This does not claim full interface translations.

Relevant platform documentation:
[manual CLI deploys](https://cli.netlify.com/commands/deploy/),
[Edge declarations](https://docs.netlify.com/build/edge-functions/declarations/),
[Edge API and import maps](https://docs.netlify.com/build/edge-functions/api/), and
[scheduled functions](https://docs.netlify.com/build/functions/scheduled-functions/).
