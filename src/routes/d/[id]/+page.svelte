<script lang="ts">
  import '../../../pages.css';
  import SeoShell from '../../../SeoShell.svelte';
  import {categoryLabels, inputLabels, modeLabel, money, type Device} from '../../../model.ts';
  import {indicatorDate} from '../../../indicators.ts';
  import {
    breadcrumbJsonLd,
    captureLine,
    deviceMdUrl,
    deviceUrl,
    gitlabEditUrl,
    jsonLd,
    metaDescription,
    priceLine,
    productJsonLd,
  } from '../../../seo.ts';
  import {EDIT_ON_GITLAB_LABEL, EVIDENCE_HEADING, MODES_HEADING, NOTES_HEADING, NOT_ESTABLISHED, PRICE_HEADING, SOURCES_HEADING, SPECS_HEADING} from '../../../strings.ts';

  let {data}: {data: {device: Device; checkedAt: string}} = $props();
  const d = $derived(data.device);
  const url = $derived(deviceUrl(d.id));
  const description = $derived(metaDescription(d));
  const price = $derived(priceLine(d));
  const modes = $derived(d.specs.capture_modes ?? []);
  const specs = $derived(Object.entries(d.specs as Record<string, unknown>).filter(([key, value]) => key !== 'capture_modes' && value != null));
  const product = $derived(jsonLd(productJsonLd(d, url)));
  const crumbs = $derived(jsonLd(breadcrumbJsonLd([
    {name: 'Home', url: 'https://cccc.corbet.ch/'},
    {name: categoryLabels[d.category] ?? d.category, url: `https://cccc.corbet.ch/c/${d.category}/`},
    {name: `${d.brand} ${d.model}`},
  ])));
  const kindLabel = (kind: string): string =>
    kind === 'list' ? 'List price' : kind === 'archived' ? 'Archived price' : kind === 'quote' ? 'Dealer quote' : 'Unknown';
  const claimSections = $derived([{title: 'HDCP', claims: d.hdcp_claims}, {title: 'Chipset', claims: d.chipset_claims}]);
</script>

<svelte:head>
  <title>{d.brand} {d.model} — C4 capture catalogue</title>
  <meta name="description" content={description} />
  <link rel="canonical" href={url} />
  <meta property="og:type" content="product" />
  <meta property="og:title" content={`${d.brand} ${d.model}`} />
  <meta property="og:description" content={description} />
  <meta property="og:url" content={url} />
  <meta name="twitter:card" content="summary" />
  <meta name="twitter:title" content={`${d.brand} ${d.model}`} />
  <meta name="twitter:description" content={description} />
  {@html `<script type="application/ld+json">${product}</script>`}
  {@html `<script type="application/ld+json">${crumbs}</script>`}
</svelte:head>

<SeoShell>
  <nav class="seo-crumbs" aria-label="Breadcrumb"><ol><li><a href="/">Home</a></li><li><a href={`/c/${d.category}/`}>{categoryLabels[d.category] ?? d.category}</a></li><li aria-current="page">{d.brand} {d.model}</li></ol></nav>
  <p class="seo-eyebrow">{categoryLabels[d.category] ?? d.category} · {d.research_status}</p>
  <h1>{d.brand} {d.model}</h1>
  {#if d.summary}<p>{d.summary}</p>{/if}
  <div class="seo-tags"><span>{captureLine(d)}</span>{#if price}<span>{price}</span>{/if}</div>

  <h2>{MODES_HEADING}</h2>
  {#if !modes.length}
    <p>{NOT_ESTABLISHED}: no structured capture modes recorded.</p>
  {:else}
    <div class="seo-scroll"><table class="seo-table">
      <thead><tr><th scope="col">Resolution / fps</th><th scope="col">Format / codec</th><th scope="col">Path</th><th scope="col">Bit depth / HDR</th><th scope="col">Conditions</th><th scope="col">Source</th></tr></thead>
      <tbody>
        {#each modes as mode}
          <tr>
            <td><strong>{modeLabel(mode)}</strong><br /><span class="muted small">{mode.width ?? '?'} × {mode.height ?? '?'}</span></td>
            <td>{mode.format ?? NOT_ESTABLISHED}<br /><span class="muted small">{mode.codec ?? 'codec unspecified'}</span></td>
            <td>{mode.input && inputLabels[String(mode.input)] ? inputLabels[String(mode.input)] : (mode.input ?? NOT_ESTABLISHED)}</td>
            <td>{mode.bit_depth == null ? 'Depth unknown' : `${mode.bit_depth} bit`}<br /><span class="muted small">{mode.hdr === true ? 'HDR' : mode.hdr === false ? 'SDR' : 'HDR unestablished'}</span></td>
            <td>{mode.conditions ?? ''}{mode.conditions && mode.os ? ' · ' : ''}{mode.os ?? ''}{!mode.conditions && !mode.os ? NOT_ESTABLISHED : ''}</td>
            <td>
              {#if typeof mode.source_url === 'string' && mode.source_url.startsWith('http')}<a href={mode.source_url} rel="noopener noreferrer">{mode.evidence_type ?? 'Source'} ↗</a>
              {:else}{NOT_ESTABLISHED}{/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table></div>
  {/if}

  <h2>{SPECS_HEADING}</h2>
  {#if !specs.length}
    <p>{NOT_ESTABLISHED}.</p>
  {:else}
    <dl class="seo-grid">
      {#each specs as [key, value]}
        <dt>{key.replace(/_/g, ' ')}</dt>
        <dd>{Array.isArray(value) ? value.map(item => inputLabels[String(item)] ?? String(item)).join(', ') : String(value)}</dd>
      {/each}
    </dl>
  {/if}

  <h2>{PRICE_HEADING}</h2>
  {#if !d.offers.length && !(d.indicators ?? []).length}
    <p>{NOT_ESTABLISHED}: no seller offer recorded.</p>
  {:else}
    {#each d.offers as offer}
      <article class="seo-card">
        <strong>{offer.amount != null ? money(offer) : 'Quote / price unknown'}</strong>
        <span class="muted small"> · {offer.price_type ?? 'quote'} · observed {offer.checked_at ?? 'date unknown'}</span>
        <p>
          {#if typeof offer.url === 'string' && offer.url.startsWith('http')}<a href={offer.url} rel="noopener noreferrer">{offer.seller} ↗</a>
          {:else}{offer.seller}{/if}
          {#if offer.stock} · {offer.stock}{/if}
        </p>
        {#if offer.notes}<p class="muted small">{offer.notes}</p>{/if}
      </article>
    {/each}
    {#each d.indicators ?? [] as indicator}
      <article class="seo-card">
        <strong>
          {#if indicator.amount != null}{indicator.currency} {indicator.amount}{:else if indicator.kind === 'quote'}Dealer quote{:else}Price unknown{/if}
        </strong>
        <span class="muted small"> · {kindLabel(indicator.kind)} · {indicatorDate(indicator) ?? 'date unknown'}</span>
        <p>
          {#if indicator.source_url}<a href={indicator.source_url} rel="noopener noreferrer">{kindLabel(indicator.kind)} source ↗</a>
          {:else}No page found{/if}
        </p>
      </article>
    {/each}
  {/if}

  <h2>{EVIDENCE_HEADING}</h2>
  {#each claimSections as section}
    <h3 class="seo-eyebrow">{section.title}</h3>
    {#if !section.claims.length}
      <p>{NOT_ESTABLISHED}.</p>
    {:else}
      {#each section.claims as claim}
        <article class="seo-card">
          <p>{claim.statement}</p>
          <p class="muted small">{claim.scope ?? 'scope unknown'} · {claim.status ?? 'unclassified'} · {claim.evidence_type ?? 'source type unknown'}</p>
          {#if typeof claim.source_url === 'string' && claim.source_url.startsWith('http')}
            <p><a href={claim.source_url} rel="noopener noreferrer">Read source ↗</a></p>
          {/if}
        </article>
      {/each}
    {/if}
  {/each}

  <h2>{SOURCES_HEADING}</h2>
  {#if !d.sources.length}
    <p>{NOT_ESTABLISHED}.</p>
  {:else}
    <ul class="seo-list">
      {#each d.sources as source}
        <li>
          <a href={source.url} rel="noopener noreferrer">{source.title ?? source.url} ↗</a>
          <div class="muted small">{source.kind ?? 'source'} · observed {source.checked_at ?? 'date unknown'}</div>
          {#if source.notes}<p class="muted small">{source.notes}</p>{/if}
        </li>
      {/each}
    </ul>
  {/if}

  {#if d.notes.length}
    <h2>{NOTES_HEADING}</h2>
    <ul>{#each d.notes as note}<li>{note}</li>{/each}</ul>
  {/if}

  <h2>Links</h2>
  <ul>
    <li><a href={`/#device=${d.id}`} rel="external">Open in the explorer</a></li>
    <li><a href={deviceMdUrl(d.id)} type="text/markdown">Markdown version for AI tools</a></li>
    <li><a href={gitlabEditUrl(d.id)} rel="noopener noreferrer">{EDIT_ON_GITLAB_LABEL} ↗</a></li>
  </ul>
  <p class="muted small">Research checked {data.checkedAt}. Specifications are attributed claims, not measurements.</p>
</SeoShell>
