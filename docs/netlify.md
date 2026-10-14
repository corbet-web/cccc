# Manual Netlify deployment

The static Svelte build, Edge HTTP/SSE forwarding and price reads share one site. Git YAML remains specification authority; CLI/MCP continue to run
locally from JSR. Conversation state and catalogue tools execute in the browser,
through the ccht browser agent. Anonymous inference uses free Groq and OpenRouter models
through the chat relay; visitors can connect their own OpenRouter account.

The price Edge function declares its two read routes inline, with `cache: 'manual'`;
chat's inline configuration declares its route together with the native rate limit.
Neither has a TOML declaration:

| Route | Implementation |
|---|---|
| `/api/ai/*` | Chat Edge function: free-model relay (Groq, OpenRouter `:free`), local model list |
| `/api/v1/prices` | Price Edge function: public latest observations, CDN-cached |
| `/api/v1/prices/history` | Price Edge function: permitted history, CDN-cached |
| Static pages and downloads | Locally generated `dist/` |

The production collector is `netlify/functions/collect-prices.ts`. Its inline
schedule is hourly UTC. Set `CCCC_PRICE_CONTEXT=production` and
`PRICE_COLLECTION_ENABLED=true` through the Netlify CLI/UI/API for the production
context only; leave them unset in previews. Netlify's built-in `CONTEXT` is a
build variable, not a runtime Function variable. Leave collection disabled until
source access and the site's allowance have been checked. Preview deploys must
not collect prices.
The store is Netlify Blobs; latest and history obey the shared source policy.
Price reads are cached by Netlify's CDN (`cache: 'manual'` plus `Netlify-CDN-Cache-Control:
public, s-maxage=900, stale-while-revalidate=3600`; the browser copy lives 60 seconds at most).
A CDN hit does not invoke the Edge function, so page views cost no invocations; a new deploy
discards the cached copy. The shared lifetime is shortened to the earliest source-policy expiry
in the body, and error responses are `no-store`.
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
Chat relay requests and streamed bytes consume the hosting allowance.

## Chat providers

Set these Netlify environment variables (Functions/Edge scope, runtime). Either
may be omitted; without both, `GET /api/ai/models` reports
`inference_available: false` and the page offers only the visitor's own account.

| Variable | Provider | Plan |
|---|---|---|
| `CCCC_GROQ_API_KEY` | Groq `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`, `openai/gpt-oss-20b` | Free tier: 1000 requests/day and 8000 tokens/minute per model |
| `CCCC_OPENROUTER_API_KEY` | OpenRouter, `:free` ids only | Free tier; `:free` models never bill |

The relay is the only holder of these keys. It forwards to one fixed base URL per
provider, never to a paid or non-allowlisted model, and falls through to the next
model on 429, errors or timeouts before the first streamed byte. Exhaustion returns
429 `cccc_free_capacity_exhausted`; the chat then offers OpenRouter sign-in, after
which requests bypass the relay entirely. Free inference also consumes the hosting
allowance (Edge invocations and streamed bytes).

## Country and language

The page defaults to automatic country detection and the browser's language.
Automatic detection makes no request: the browser's IANA time zone maps to a country
through `countries-and-timezones` (loaded lazily, only while the market preference is
automatic), else the region implied by `navigator.languages`
(`Intl.Locale(tag).maximize().region`), else the country is unknown and no market
filter applies. The hint is approximate and is not retained in preference storage.
Visitors can choose a country or all markets independently from a language tag, and
overrides persist locally when available.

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
