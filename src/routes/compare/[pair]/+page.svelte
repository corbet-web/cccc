<script lang="ts">
  import '../../../pages.css';
  import SeoShell from '../../../SeoShell.svelte';
  import {breadcrumbJsonLd, compareUrl, jsonLd} from '../../../seo.ts';
  import {SITE_URL} from '../../../strings.ts';

  let {data}: {data: {pair: string; checkedAt: string; devices: {id: string; brand: string; model: string; url: string; price: string | null; sources: {url: string; checkedAt: string}[]}[]; rows: {label: string; a: string; b: string}[]}} = $props();
  const [a, b] = $derived(data.devices);
  const url = $derived(compareUrl(data.pair));
  const description = $derived(`${a.brand} ${a.model} vs ${b.brand} ${b.model}: capture modes, passthrough, prices and evidence side by side. Sourced catalogue.`);
  const crumbs = $derived(jsonLd(breadcrumbJsonLd([
    {name: 'Home', url: `${SITE_URL}/`},
    {name: `${a.brand} ${a.model} vs ${b.brand} ${b.model}`},
  ])));
</script>

<svelte:head>
  <title>{a.brand} {a.model} vs {b.brand} {b.model} — C4 capture catalogue</title>
  <meta name="description" content={description} />
  <link rel="canonical" href={url} />
  <meta property="og:title" content={`${a.brand} ${a.model} vs ${b.brand} ${b.model}`} />
  <meta property="og:description" content={description} />
  <meta property="og:url" content={url} />
  <meta name="twitter:card" content="summary" />
  {@html `<script type="application/ld+json">${crumbs}</script>`}
</svelte:head>

<SeoShell>
  <nav class="seo-crumbs" aria-label="Breadcrumb"><ol><li><a href="/">Home</a></li><li aria-current="page">{a.brand} {a.model} vs {b.brand} {b.model}</li></ol></nav>
  <p class="seo-eyebrow">Comparison · research checked {data.checkedAt}</p>
  <h1>{a.brand} {a.model} vs {b.brand} {b.model}</h1>
  <div class="seo-scroll"><table class="seo-table seo-compare-table">
    <thead><tr><th scope="col">Property</th><th scope="col"><a href={`/d/${a.id}/`}>{a.brand} {a.model}</a></th><th scope="col"><a href={`/d/${b.id}/`}>{b.brand} {b.model}</a></th></tr></thead>
    <tbody>
      {#each data.rows as row}
        <tr><th scope="row">{row.label}</th><td>{row.a}</td><td>{row.b}</td></tr>
      {/each}
    </tbody>
  </table></div>
  <h2>Links</h2>
  <ul>
    <li><a href={`/d/${a.id}/`}>{a.brand} {a.model} full record</a>{a.price ? ` · ${a.price}` : ''}</li>
    <li><a href={`/d/${b.id}/`}>{b.brand} {b.model} full record</a>{b.price ? ` · ${b.price}` : ''}</li>
  </ul>
</SeoShell>
