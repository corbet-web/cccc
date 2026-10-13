<script lang="ts">
  import '../../../pages.css';
  import SeoShell from '../../../SeoShell.svelte';
  import {breadcrumbJsonLd, categoryUrl, deviceUrl, itemListJsonLd, jsonLd} from '../../../seo.ts';
  import {SITE_URL} from '../../../strings.ts';

  let {data}: {data: {category: string; label: string; checkedAt: string; devices: {id: string; brand: string; model: string; peak: number | null; price: string | null}[]}} = $props();
  const url = $derived(categoryUrl(data.category));
  const description = $derived(`${data.label}: ${data.devices.length} capture devices with peak 4K capture and price signals. Sourced catalogue, research checked ${data.checkedAt}.`);
  const list = $derived(jsonLd(itemListJsonLd(`${data.label} capture devices`, data.devices.map(device => deviceUrl(device.id)))));
  const crumbs = $derived(jsonLd(breadcrumbJsonLd([
    {name: 'Home', url: `${SITE_URL}/`},
    {name: data.label},
  ])));
</script>

<svelte:head>
  <title>{data.label} devices — C4 capture catalogue</title>
  <meta name="description" content={description} />
  <link rel="canonical" href={url} />
  <meta property="og:title" content={`${data.label} devices`} />
  <meta property="og:description" content={description} />
  <meta property="og:url" content={url} />
  <meta name="twitter:card" content="summary" />
  {@html `<script type="application/ld+json">${list}</script>`}
  {@html `<script type="application/ld+json">${crumbs}</script>`}
</svelte:head>

<SeoShell>
  <nav class="seo-crumbs" aria-label="Breadcrumb"><ol><li><a href="/">Home</a></li><li aria-current="page">{data.label}</li></ol></nav>
  <p class="seo-eyebrow">Category · {data.devices.length} devices</p>
  <h1>{data.label}</h1>
  <p>{data.devices.length} devices, most documented first. Research checked {data.checkedAt}.</p>
  <ul class="seo-list">
    {#each data.devices as device}
      <li>
        <div class="seo-device-row">
          <a class="model" href={`/d/${device.id}/`}>{device.brand} {device.model}</a>
          <span class="muted small">{device.peak == null ? 'Peak capture not established' : `4K ${device.peak} fps peak`}{device.price ? ` · ${device.price}` : ''}</span>
        </div>
      </li>
    {/each}
  </ul>
</SeoShell>
