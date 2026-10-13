<script lang="ts">
  import '../../../pages.css';
  import SeoShell from '../../../SeoShell.svelte';
  import {bestUrl, breadcrumbJsonLd, deviceUrl, itemListJsonLd, jsonLd} from '../../../seo.ts';
  import {OPEN_FILTER_LABEL, SITE_URL} from '../../../strings.ts';

  let {data}: {data: {preset: string; label: string; hash: string; intro: string; checkedAt: string; devices: {id: string; brand: string; model: string; peak: number | null; price: string | null; modes: string[]}[]}} = $props();
  const url = $derived(bestUrl(data.preset));
  const description = $derived(`${data.label}: ${data.devices.length} matching capture devices with modes and price signals. Sourced catalogue.`);
  const list = $derived(jsonLd(itemListJsonLd(`Best ${data.label}`, data.devices.map(device => deviceUrl(device.id)))));
  const crumbs = $derived(jsonLd(breadcrumbJsonLd([
    {name: 'Home', url: `${SITE_URL}/`},
    {name: data.label},
  ])));
</script>

<svelte:head>
  <title>{data.label} — C4 capture catalogue</title>
  <meta name="description" content={description} />
  <link rel="canonical" href={url} />
  <meta property="og:title" content={data.label} />
  <meta property="og:description" content={description} />
  <meta property="og:url" content={url} />
  <meta name="twitter:card" content="summary" />
  {@html `<script type="application/ld+json">${list}</script>`}
  {@html `<script type="application/ld+json">${crumbs}</script>`}
</svelte:head>

<SeoShell>
  <nav class="seo-crumbs" aria-label="Breadcrumb"><ol><li><a href="/">Home</a></li><li aria-current="page">{data.label}</li></ol></nav>
  <p class="seo-eyebrow">Preset · {data.devices.length} devices</p>
  <h1>{data.label}</h1>
  <p>{data.intro}</p>
  <p><a href={`/${data.hash}`} rel="external">{OPEN_FILTER_LABEL}</a></p>
  <ul class="seo-list">
    {#each data.devices as device}
      <li>
        <div class="seo-device-row">
          <a class="model" href={`/d/${device.id}/`}>{device.brand} {device.model}</a>
          <span class="muted small">{device.peak == null ? 'Peak capture not established' : `4K ${device.peak} fps peak`}{device.price ? ` · ${device.price}` : ''}</span>
        </div>
        {#if device.modes.length}<div class="muted small">Matching: {device.modes.join(' · ')}</div>{/if}
      </li>
    {/each}
  </ul>
</SeoShell>
