# Dated price observations

Device specifications remain in readable Git YAML. Frequently changing prices
have a separate append-only observation contract in `src/prices.ts` and a
SQLite-compatible schema in `prices/schema.sql`. The prepared-statement adapter
in `prices/store.ts` can run behind the selected hosting integration. No price
database, polling job, affiliate programme or credentials are provisioned by
these files. Existing Git offers remain preserved while migration is prepared.

## Observation identity and evidence

| Field | Meaning |
|---|---|
| `observation_id` | Immutable unique identity for one source observation; identical retries are safe |
| `offer_id` | Stable identity of a seller listing and exact variant, native currency and destination/market scope |
| `device_id` | Exact catalogue identity; writes reject unknown devices |
| `observed_at` | Real observation date or UTC timestamp; a fetch/publication timestamp cannot invent it |
| `origin` | `historical` for imported research; `live` for newly sourced observations |
| `availability` | `available`, `unavailable` or `unknown`; freeform stock evidence is retained separately |
| `offer` | Complete seller offer object, including amounts/range/currency/type, URL, dates, variant, stock, tax, shipping, MOQ, notes and nested history |
| `source_url` | Optional evidence URL, separate from merchant and paid outbound links; defaults to `offer.url` |
| `merchant_url` | Optional direct seller listing URL, separate from the evidence URL |
| `region` | Optional destination/market scope; currency alone does not establish shipping eligibility |
| `access` | Optional `public`, `manual`, `licensed_feed` or `authenticated_api` access method |
| `source_policy` | Explicit public display/history permissions and UTC expiry, required for licensed feed and authenticated API observations |
| `affiliate` | Optional approved outbound URL, network, region and dated participation verification |

Dates accept `YYYY-MM-DD` or UTC ISO timestamps, with optional millisecond
precision. Numeric amounts must be positive, finite and retain their native
currency; no conversion or final landed cost is inferred. New sellers, variants,
currencies or delivery regions require distinct offer IDs. Do not merge listings
because their amounts happen to match. Source, price and availability remain
attached to one observation. The store and client reject an offer ID whose
device, seller, currency, region, merchant URL or explicit variant changes.
New evidence URLs can change independently of an established merchant URL.
A correction appends a new observation rather than
rewriting evidence. The SQL triggers reject updates and deletes through this
store; administrators still control their database and backups.

Affiliate metadata contains `outbound_url`, `network`, `region` and
`participation_verified_at`. Its presence is a curator's dated assertion of
verified participation, not proof provided by this application. Collectors must
verify programme participation, permitted link format, market eligibility and
storage/redistribution rights before adding it. The application does not create
tracking URLs or enroll accounts. Evidence and ordinary merchant links remain
available independently. Any displayed affiliate link needs an explicit
disclosure and `rel="sponsored noopener noreferrer"`; no affiliate links are
enabled by this change.

`source_policy` contains boolean `public_display_allowed` and `history_allowed`,
plus `expires_at` as a UTC datetime or null for explicitly unrestricted duration.
Licensed feeds and authenticated API observations require this policy. Public
and manual research without a policy retains ordinary public display and
history access. Collectors must record actual verified permissions; credentials
or a successful API call do not establish permission to publish or retain data.
Feed activation remains disabled until source terms have been checked.

The public handler selects the latest observation before enforcing policy, so a
private or expired newest quote cannot revive an older live quote. Display-denied
and expired observations are omitted from public responses. History additionally
requires history permission, including historical-origin and explicitly historic
references in the latest route. Current-display-only responses omit nested
`offer.price_history`. HTTP cache lifetime is limited by the earliest published
expiry. The browser applies the same policy to cached snapshots. Source records
remain intact in the store; this is a publication gate, not a licence-specific
retention or deletion job. Only ingest sources whose permitted retention fits
the selected store.

## Public reads and authenticated writes

| Route | Contract |
|---|---|
| `GET /api/v1/prices` | `{schema_version: 1, generated_at, observations}` with the latest observation per offer |
| `GET /api/v1/prices/history?device_id=<id>` | Same envelope containing the full dated history for one known device |
| `POST /api/v1/prices/observations` | One observation, `Content-Type: application/json`, server-side `Authorization: Bearer <write token>` |

Reads permit public CORS and a 60-second HTTP cache. Writes have no public CORS,
never return the token, and use `Cache-Control: no-store`. A new observation
returns 201; an identical retry returns 200; reuse of its ID for changed evidence
returns 409. Invalid evidence, unknown devices and future observation dates
return 422. Bodies over 64 KiB return 413. Unconfigured storage or writer
authentication returns 503. Other methods return 405. There is no public SQL,
update, delete, enrollment or credential endpoint. The hosting adapter must keep
the write token and database binding exclusively on the server and route other
paths to the existing static assets. `handlePriceRequest` returns null for paths
outside this interface.

Latest selection prefers a live observation to a historical import, then the
newest observed date, with observation ID as a deterministic tie breaker. Full
history remains in storage and the history route. Read payload size therefore
depends on current offers rather than the number of previous updates.

## Browser freshness

`overlayPrices(devices, snapshot, nowMillis, maxAgeMillis)` performs local
selection and produces each offer's `price_status`. The caller supplies the
freshness window explicitly; no universal freshness policy is silently chosen.

| State | Display meaning |
|---|---|
| `current` | Fresh sourced fixed/from/range observation; availability may still be unknown |
| `stale` | Last observation exceeds the chosen freshness window |
| `historical` | Imported research or an explicitly historic reference, regardless of import date |
| `unavailable` | Latest live observation explicitly says unavailable; displayed amount becomes null |
| `unverified` | A fresh but explicitly unverified reference |
| `unknown` | Missing amount, quote, unsupported price type or future timestamp |

Historical display offers use `price_type: historic`; their immutable
`price_observation.offer` retains the original type and all payload details.
Unavailable offers retain the original amount in the observation for history,
but do not expose it as a purchasable display price. Failed/unconfigured reads
return null from `fetchPrices`; the client may display historical Git offers or
a previously validated cached snapshot with its actual observation ages. It
must display service availability separately and cannot call historical fallback
prices current. Specs and input observations are never mutated by the overlay.

## Migration before separating the existing offers

1. Freeze a concrete catalogue revision and call
   `seedFromCatalogue(dataset, sourceRevision)` from `prices/migrate.ts`.
2. Retain the resulting immutable seed and its source revision in a reviewed
   migration artifact, proposed as `prices/historical.json`. There are currently
   107 original offers; deep equality against every original offer is tested.
3. Each offer receives `<device_id>:legacy:<1-based original index>` and each
   observation receives `legacy:<revision>:<device_id>:<index>`. These identities
   are frozen once, not regenerated after YAML offer reorderings. Original
   `checked_at` becomes `observed_at`; origin is historical and availability is
   unknown. No stock interpretation, fresh date or guessed variant is added.
4. After provider selection, explicitly apply the SQL schema and append every
   seed observation. Re-run safely with identical observation IDs. Verify count,
   complete offer payloads, dates and integrity before switching clients.
5. Only after seed retention and read/fallback integration are complete may
   mutable offers leave the specification files. Pinned catalogue snapshots
   retain their original complete data. Git remains authoritative for specs;
   future price observations enter the price datastore.

The migration function alone does not modify Git offers, create a seed artifact,
contact sellers or populate a remote database.

## Source access investigation, 2026-10-11

| Source | Official access and integration limit |
|---|---|
| Geizhals | Its [Publisher Programme](https://unternehmen.geizhals.at/publisher/) offers CPC remuneration and product/best-price access through Affiliate-Toolkit and a WordPress plugin. Partnership access is required; no public unauthenticated API or standalone TypeScript SDK was verified. Publisher licensing, history/export rights and endpoint details remain open. |
| eBay | The [Browse API](https://www.developer.ebay.com/api-docs/buy/static/api-browse.html) supports marketplace-specific search and API-returned `itemAffiliateWebUrl` using verified Partner Network campaign context. [Buy API access](https://developer.ebay.com/api-docs/buy/buy-overview.html) and programme approval must be established before polling. |
| Amazon | The official [Creators API](https://affiliate-program.amazon.com/creatorsapi/docs/en-us/introduction) supports item and variation queries and documents Node SDK access. Marketplace enrollment, API credentials and qualifying-sales prerequisites apply. [Content policies](https://affiliate-program.amazon.com/help/operating/policies?redirect=false) restrict caching to 24 hours and client-app caching; unlimited append-only price history and public raw exports are not established as permitted. |
| AliExpress | Official Alibaba documentation describes [product details](https://developer.alibaba.com/docs/api.htm?apiId=48595&source=search) and [link generation](https://developer.alibaba.com/docs/api.htm?apiId=45804) with application signing and tracking identity. Older affiliate onboarding pages are marked deprecated; current account permissions, supported SDK, retention and export rights still need verification. |

These are access candidates, not active integrations. Poll only a source for
which authenticated access and storage/redistribution permissions have been
verified. A library's ability to fetch prices does not grant those rights.
Geizhals merchant terms [section 6.8](https://unternehmen.geizhals.at/allgemeine-geschaeftsbedingungen/)
prohibit automated spidering by their contracting providers; no scraping bypass
is proposed. No source was contacted and no affiliate application submitted.
