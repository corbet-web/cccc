# Dated price observations

Device specifications remain in readable Git YAML. Frequently changing prices
have a separate observation contract in `src/prices.ts`. The Netlify integration
uses private Blobs through `prices/blobs.ts`; the SQLite-compatible schema and
prepared-statement implementation remain an alternative. Collection requires
an explicit production opt-in. These files do not provision credentials or
enroll affiliate programmes. All 107 Git offers remain preserved and historical.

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
expiry. The browser applies the same policy to cached snapshots. The SQL
alternative retains source records unchanged. The Netlify store keeps permitted
permanent history separately from deletable transient quotes and purges expired
quotes through the production collector. Only ingest sources whose permitted
retention fits the selected store.

## Public reads and authenticated writes

| Route | Contract |
|---|---|
| `GET /api/v1/prices` | `{schema_version: 1, generated_at, observations}` with the latest observation per offer |
| `GET /api/v1/prices/history?device_id=<id>` | Netlify returns a cached window of up to 100 latest permitted observations, ordered chronologically, with `history_window: {limit: 100, archive_retained: true}`; the private immutable archive remains retained |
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
permitted history remains in private storage. Latest payload size depends on
current offers, and the Netlify history payload has a fixed 100-record window.

## Netlify deployment boundary

`netlify/edge-functions/prices.ts` exposes only the two GET routes. The generic
authenticated POST contract above is not routed on Netlify. Public clients
cannot write or query arbitrary storage keys, and receive no SDK credentials.
`prices/netlify.ts` uses the site-provided private `cccc-prices-v1` store with
strong reads, three-second SDK request timeouts and conditional writes.
Both public routes use one cached storage read, with a four-second overall
deadline linked to caller cancellation. Policy and cache expiry are checked
after the read completes, so a quote expiring during I/O is suppressed.

`netlify/functions/collect-prices.ts` is a scheduled function at `0 * * * *`
(hourly UTC). It requires an explicit production-scoped
`CCCC_PRICE_CONTEXT=production` and
`PRICE_COLLECTION_ENABLED=true`; preview and disabled calls perform no reads,
writes or merchant requests. `CONTEXT` is a build variable and is not relied on
at Functions runtime. The shared 25-second deadline covers HTTP and
storage calls; individual merchant GETs have five-second deadlines and a 2 MiB
body limit. Source failures are isolated and never manufacture an unavailable
price. The stored observation time is the actual successful collection time.

## Merchant sources

Sources are reviewed data in `prices/sources.yaml`, one entry per device, seller listing and variant. `prices/sources.json`
is its bundled copy for the scheduled function (esbuild cannot read YAML); `deno task discover-offers` rewrites both and a
test fails if they differ. `validateSourceFile` in `prices/sources.ts` checks everything on load: exact keys, unique IDs
and listings, https URLs without credentials, method-specific identity, ISO 4217 currency, ISO 3166 region, date and
evidence. A bad file fails the build and the function, never a half-loaded list.

| Field | Meaning |
|---|---|
| `id`, `device_id` | Stable source identity (it becomes the offer ID, so it never changes) and the catalogue device |
| `seller`, `url` | Merchant label and the exact listing URL the collector fetches (no redirects accepted) |
| `method` | `json-ld`: SKU pinned in schema.org Product markup. `shopify`: product and variant ID pinned, price and currency read from the page's JSON-LD offer for that variant. `woocommerce`: public Store API for one product ID |
| `sku`, `product_id`, `variant_id` | Identity the collector re-verifies on every fetch; a mismatch fails the source, never a guess |
| `currency` | Native storefront currency; the collector fails if the merchant returns another |
| `region`, `region_basis` | Storefront country, only from explicit evidence (country subdomain or path locale, or a country-code domain quoting that country's currency). Global stores carry none |
| `discovered_at`, `evidence` | When and why the listing was accepted as exactly this device and variant |

Live observations carry `region` from the source, so the browser's country filter (`offersForCountry`) keeps a global
store visible everywhere and hides a country storefront elsewhere. Region is a storefront market, not a shipping
claim: shipping stays "Destination eligibility and fees unverified". Observations keep the merchant's stock claim; a
page without a stated availability is stored as `unknown`, a pre-order or back-order state fails closed.

The three original entries (ACASIS AC-2584, AVerMedia US GC575, Zowietek ZowieBox Pro) keep their IDs and strict HTML
checks. Parsing never executes merchant scripts. The collector fetches only the listing page (or the Store API product),
never Shopify `.js`/`.json` or `/cart.js`; those are read by discovery alone, because product JSON has no currency.

## Discovery

`deno task discover-offers [--device=id,..] [--brand=name] [--limit=N] [--dry-run] [--show] [--no-cache]` examines each
device's own candidate URLs (`manufacturer_url`, `sources[]` of manufacturer/seller kind, `offers[].url`) and writes
accepted listings to `prices/sources.yaml` plus every refusal with its reason to `prices/discovery-skips.jsonl`
(full runs only). Existing entries are never removed by a failed discovery; a listing already present keeps its entry.

A listing is accepted only when all of this holds:

| Check | Rule |
|---|---|
| Brand | Brand named in the product brand or name, or the page is the brand's own site |
| Model | All distinctive model codes (mixed letter/digit tokens such as `GC575`) appear in the product name, SKU or MPN; a model without a code must be the whole title, up to a separator |
| Uniqueness | No other catalogue device of the brand matches as well or more specifically (`GC573` vs `GC573 Plus`); duplicate models are ambiguous |
| Condition | Bundles, kits, used or refurbished goods are rejected unless the model names them |
| Offer | One exact Offer with a native decimal price and one currency; JSON-LD, Shopify product JSON (exact variant, by SKU equal to the model code, or the only variant) or WooCommerce Store API (simple products, unique slug) |
| Collector | The production parser must accept the resulting source on the live page (for Shopify, on the `?variant=` page, with a price equal to the product JSON) |

Politeness: `robots.txt` per origin and redirect hop (a server error blocks the origin, a missing file allows it), at most
one request per second per host, 15 s timeouts, 2 MiB limit, `cccc-price-collector/1.0 (+https://cccc.corbet.ch)`, and a
response cache in the gitignored `.cache/discover-offers/`. Marketplaces and comparison sites (Amazon, eBay,
AliExpress, Geizhals, Idealo and similar) are never fetched, and discovery never reads web archives (archived prices
are a separate, dated indicator kind, below); affiliate or API access comes later.

## Batching and limits

The hourly function takes a window of the source list, ordered so each host is spread evenly through it, from a cursor in
Blobs (`collector-cursor-v1`, compare-and-set). The window is `max(3, ceil(N/12))` sources, so every source is nominally
refreshed twice a day and at least daily when a run fails. Concurrency is 8 globally and 1 per host with a 1 s gap, and
every host's `robots.txt` is fetched once per run. No source starts after 14 s; in-flight requests end within their
5 s deadlines, then writes run inside the shared 25 s deadline (the platform limit is 30 s). The cursor advances only
over sources actually attempted, so a slow run shortens its window instead of skipping sources. Failed sources count as
attempted and are only reported; they never become `unavailable` records.

Storage cost is bounded: an unchanged quote only advances the latest copy (`refreshBatch`), while a changed price,
availability or variant, a first sighting and a weekly per-source heartbeat are archived as permanent history. Storage
writes run with concurrency 8, and cleanup rewrites only device windows that can contain restricted quotes, so it does not
read one blob per device. Browser freshness is 36 hours (`PRICE_MAX_AGE_MS`).

| Budget (Netlify Legacy Free) | Estimate for the 443 committed sources on 29 hosts |
|---|---|
| Scheduled invocations | 24 a day, about 745 a month, against 125,000 |
| Function time | At most 30 s each; 14 s dispatch plus in-flight 5 s requests plus writes. 745 x 30 s x 1 GB is at most 6.2 GB-hours a month against 100 |
| Window | `ceil(443 / 12)` = 37 sources, so at most 37 pages, 29 `robots.txt` files and a few Blob operations per run; every source is refreshed about every 12 hours |
| Capacity | 8 workers x 14 s at about 1.2 s a request is roughly 90 sources a run, enough for a daily refresh of about 2,000 sources or twice a day for about 1,000; beyond that the cycle lengthens, never the run |
| Blob operations | Unchanged run: 2 projection reads, 1 write and the cursor. A changed or heartbeat source adds 4 to 5 (event, identity, history, device window). Roughly 65 archived observations a day |
| Payload | One observation is about 1.4 KB, so the single latest-prices blob and `/api/v1/prices` response are about 0.6 MB for 443 sources (about 4 MB at 3,000) and are cached for 60 s at the edge |

Edge-function reads of the latest blob are billed separately from the 125,000 function invocations. If the list ever
outgrows the daily capacity, raise concurrency first, then split the list across two schedules; do not shorten the
1 s per-host gap.

### Coverage of the first full run, 2026-10-12

2,949 devices examined over about 3,800 requests; 443 sources on 441 devices (15%) across 29 hosts and 29 of 101 brands.
Most manufacturer pages state no price in machine-readable markup, so the rest stay historical research.

| Cut | Result |
|---|---|
| Brands | J-Tech Digital 113, StarTech.com 69, BZBGEAR 66, IOGEAR 60, DDMALL 35, j5create 24, ACASIS 21, Teradek 11, Velocap 7, Avedio Links 6, Elgato 4, SIIG 4, 17 further brands 1 to 2 each |
| Currency | USD 414, EUR 10, PLN 8, CHF 6, INR 2, AUD, EGP and GBP 1 each |
| Region | Unscoped global stores 364, US 67, PL 8, IN, NL, AU and GB 1 each |
| Method | `json-ld` 286, `shopify` 155, `woocommerce` 2 |
| Skips | `prices/discovery-skips.jsonl`: no product markup 2,021 attempts, excluded host (marketplaces, comparison sites, archives, large retailers) 758, not a product page 312, model not evidenced 137, HTTP errors, robots.txt refusals 55, collector refusal 51, ambiguous model or variant 34 |

A dry run of the production collector over the whole list (live merchants, in-memory store) collected 443 of 443
sources in 12 windows of 37, each taking 7 to 11 s, from the same network vantage as discovery. A store that localises currency by visitor location is detected at
collection time: the currency check fails closed and the failure is reported, never stored.

## Static price indicators

Every device without a live source carries at least one reviewed indicator in `prices/indicators.yaml`, separate from
specifications and from live observations. `validateIndicatorFile` in `src/indicators.ts` checks the file on load (build,
tests, collector); a bad file fails the build. Entries are sorted by device and kind, so changes review like any Git diff.

| Kind | Meaning | Required evidence |
|---|---|---|
| `list` | A price the manufacturer prints on its own site: product page, shop or regional store. Never a retailer, marketplace or distributor | `amount`, `currency`, `source_url`, `observed_at`, `method` (`json-ld`, `meta`, `html-text`, `embedded-json`, `pdf-text`) |
| `archived` | A price read from an Internet Archive capture of the device's own manufacturer or shop page. Historical, never shown as current | `source_url` (the capture), `original_url`, `captured_at` (equals the capture date in the URL), `method` (`wayback-*`) |
| `quote` | No public price: the manufacturer's page for the device shows none and names dealers, a quote form or sales contact | `source_url`, `observed_at`, `evidence` (the page wording) |
| `unknown` | Nothing could be established | `observed_at`, `reason`; `source_url` when a page was checked |

Optional on priced kinds: `amount_max`, `region` (ISO 3166, only when the page states a market), `variant`, `tax`, `notes`.
Amounts are exact to the cent in the native currency; nothing is converted or guessed.

`deno task collect-indicators [--device=ids] [--brand=name] [--no-archive] [--dry-run] [--show]` rewrites the file. Per device
without a live source it tries, in order:

1. **List.** The recorded manufacturer pages (and, for Blackmagic, the technical-specification page; for WooCommerce sites,
   the shop listing with its pagination). Readers: schema.org Product offers, price meta tags, WooCommerce listing cards,
   a labelled price (`MSRP`, `Price`, `List price`) on a single-product page, and per-brand readers in `prices/brands.ts`
   (Blackmagic Design technical specifications, AJA "US MSRP"). A price counts only when the shared strict matcher
   (`prices/match.ts`, the same one discovery uses) accepts brand and exact model, one distinct price remains, and the page is
   on the brand's own site. A distributor the record links as "manufacturer" (LCSC, Amazon and similar) does not qualify.
2. **Archived.** `web.archive.org` CDX lookup of the device's manufacturer and shop URLs (and any capture the record already
   links): one capture per month, newest first, spread over years, at most three captures per URL. The first capture that
   states a price for exactly this device wins. Archive reads use the same strict matcher and the raw (`id_`) capture.
3. **Quote.** The page identifies the device (title or heading, the model named in the text of a family page, or the exact
   page the record links) and contains dealer or quote wording ("Where to buy", "Request a quote", "Contact sales", "Find a
   reseller"). A generic "Contact us" is not evidence.
4. **Unknown**, with the reason: page not retrievable, page does not identify the model, or no price and no purchasing path.

Politeness is unchanged: `robots.txt` per host, one request per second per host, the collector user agent, caches in the
gitignored `.cache/` (`pages/`, `wayback/`). The archive has no `robots.txt`; requests start at least 1.2 s apart (a few
may be in flight because index queries take tens of seconds) and throttling answers push all later starts back.
Marketplaces and comparison sites are still never fetched.

Display: the price column shows the best indicator per currency in the order live (fresh) > list > live (stale) >
archived or historical (newest first) > quote, labelled `Observed · seller`, `List price · 2026-10`, `Archived 2025-03`,
`Dealer quote · No public price`. An unknown indicator shows the usual quiet dash with the reason on hover. The Offers tab
lists every indicator with its source link. List and archived prices take part in the price filter and sort only when the
price type is set to `list` or `archived` (currency and budget then match one indicator); other price types and untyped
budgets see offers only. The compact index carries kind, amount, currency, market and date per indicator; the device file and
the complete JSON carry the full entry, and the SQLite export has an `indicators` table (`indicators.csv`).

## Affiliate slot, inactive

`merchants.<host>.affiliate` in `prices/sources.yaml` holds `enabled`, `network`, `template` (https, with `{url}` or
`{url_encoded}`), `region` and `participation_verified_at`. All are disabled. Once enabled and complete, the collector
adds the existing `affiliate` observation field; evidence and merchant URLs stay separate and no link is shown without the
existing disclosure rules. Programme access then needs only this configuration.

Blobs stores each observation under a unique create-only key and rejects ID or
offer-identity reuse. Permanent history contains only non-expiring observations
that permit history; other quotes live under a deletable transient prefix.
The latest state is one compact snapshot updated with ETag compare-and-set.
Expiry removes the quote and its compact copy, retaining only a non-price
ordering watermark so an older quote cannot reappear. Superseded no-history
quotes are deleted. The API still enforces policy on every read, including the
period before the next scheduled cleanup. Cleanup is idempotent.

Conditional writes are atomic per key, not across history and latest state.
Use one production collector. Interrupted writes can be recovered by the
private `BlobPriceStore.repair()` operation or retried with identical evidence;
public latest and history reads never scan the archive. Each device's public
history is a CAS-maintained cache of up to 100 permitted observations; its
window metadata makes the bound explicit. Complete immutable records remain
in the private archive. Repair rebuilds both projections, and retries do not
duplicate window entries. Expired/private/no-history quotes are omitted from
the cache; expiry cleanup also removes cached copies. Repair is an explicit
maintenance operation, not a public endpoint. Preview writes are rejected even
though site-wide Netlify stores are shared across deploy contexts.

Licensed feeds remain disabled. Before enabling one, review its deletion timing,
provider backup/restore behavior and retained identity fingerprints/watermarks;
an hourly cleanup and a public display gate alone do not establish compliance
with a feed's erasure terms. Affiliate integration remains independent.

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
