<script lang="ts">
  import {onMount, tick} from 'svelte';
  import {categoryLabels, type Dataset, type Device} from '../model.ts';
  import ChatPanel from '../chat/ChatPanel.svelte';
  import {fetchPrices, overlayPrices, PRICE_MAX_AGE_MS, type PriceSnapshot} from '../prices.ts';
  import {prepare, query, defaults, type State} from '../filters.ts';
  import {entriesFromIndex, withDevices, type CatalogueIndex, type Manifest} from '../slim.ts';
  import {groups, presets, type Control} from '../controls.ts';
  import {resultTable, overview, modeTable, offerCards, evidence, sources, comparison, exportCSV} from '../render.ts';
  import {defaultPreferences, loadPreferences, savePreferences, resolvePreferences, validatedPreferences, countryOptions, detectCountryHint, offersForCountry, type Preferences} from '../preferences.ts';

  let {data}: {data: {summary: {records: number; sources: number; checkedAt: string}}} = $props();
  const summary = $derived(data.summary);
  const priceMaxAge = PRICE_MAX_AGE_MS;
  let manifest = $state.raw<Manifest | null>(null);
  let index = $state.raw<CatalogueIndex | null>(null);
  let loadState = $state<'loading' | 'ready' | 'error'>('loading');
  let details = $state.raw<Record<string, Device>>({});
  let detailError = $state('');
  let detailAttempt = $state(0);
  let priceSnapshot = $state<PriceSnapshot | null>(null);
  let priceChecked = $state(false);
  let priceNow = $state(Date.now());
  let preferences = $state<Preferences>({...defaultPreferences});
  let browserLanguages = $state<string[]>([]);
  let countryHint = $state<string | null>(null);
  let hintChecked = false;
  let preferenceError = $state('');
  const locale = $derived(resolvePreferences(preferences, browserLanguages, countryHint));
  const countries = $derived(countryOptions(locale.language));
  const countryName = $derived(countries.find(country => country.value === locale.country)?.label ?? 'unknown');
  const hintName = $derived(countries.find(country => country.value === countryHint)?.label ?? 'country unknown');
  const languageSuggestions = ['auto', 'en', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'pl', 'ru', 'uk', 'tr', 'ar', 'hi', 'zh', 'ja', 'ko', 'sv', 'da', 'fi', 'no', 'cs'];
  // The index carries facets and search text, so prices and market only swap the devices.
  const baseEntries = $derived(index ? entriesFromIndex(index) : []);
  const pricedDevices = $derived(overlayPrices(baseEntries.map(entry => entry.device), priceSnapshot, priceNow, priceMaxAge));
  const entries = $derived(withDevices(baseEntries, pricedDevices.map(device => ({...device, offers: offersForCountry(device.offers, locale.country)}))));
  const byId = $derived(new Map(baseEntries.map(entry => [entry.device.id, entry])));
  const detailEntries = $derived(new Map(prepare(overlayPrices(Object.values(details), priceSnapshot, priceNow, priceMaxAge)).map(entry => [entry.device.id, entry])));
  const filterGroups = $derived(groups(pricedDevices));
  const controls = $derived(new Map(filterGroups.flatMap(group => group.controls).map(control => [control.key, control])));
  const keys = Object.keys(defaults) as (keyof State)[];
  let filters = $state<State>({...defaults});
  let selected = $state<string[]>([]);
  let deviceId = $state<string | null>(null);
  let tab = $state('overview');
  let compareView = $state(false);
  let filtersOpen = $state(false);
  let notice = $state('');
  let ready = $state(false);
  let dialog: HTMLDialogElement;
  let returnFocus: HTMLElement | null = null;
  const rows = $derived(query(entries, filters));
  const listed = $derived(deviceId ? byId.get(deviceId) : undefined);
  const device = $derived(deviceId ? detailEntries.get(deviceId) : undefined);
  const needed = $derived(compareView ? selected : deviceId ? [deviceId] : []);
  const pending = $derived(needed.some(id => !details[id]));
  const possibleCount = $derived(rows.filter(row => row.possible).length);
  const modeActive = $derived(!!(filters.resolution || filters.fps || filters.format || filters.path || filters.bitDepth || filters.modeHDR));
  const researchDate = $derived(summary.checkedAt);
  const tabs = $derived(device ? [
    ['overview', 'Overview'], ['modes', `Capture modes (${device.modes.length})`],
    ['offers', `Offers (${device.device.offers.length + (device.device.indicators?.length ?? 0)})`], ['evidence', 'HDCP & chipset'],
    ['sources', `Sources (${device.device.sources.length})`],
  ] : []);
  const detail = $derived(pending ? '' : compareView ? comparison(selected.map(id => detailEntries.get(id)!), locale.language) : !device ? '' :
    tab === 'modes' ? modeTable(device) : tab === 'offers' ? offerCards(device, locale.language) :
    tab === 'evidence' ? evidence(device) : tab === 'sources' ? sources(device) : overview(device));
  const chips = $derived(keys.filter(key => key !== 'sort' && filters[key] !== defaults[key]).map(key => {
    const control = controls.get(key);
    let label = key === 'search' ? `Search: ${filters.search}` : control?.label ?? key;
    if (control?.options) label += `: ${control.options.find(option => option[0] === filters[key])?.[1] ?? filters[key]}`;
    if (control?.type === 'number') label += `: ${filters.currency} ${filters[key]}`;
    return {key, label};
  }));

  async function getJSON<T>(url: string, init?: RequestInit): Promise<T> {
    const response = await fetch(url, {headers: {Accept: 'application/json'}, ...init});
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    return await response.json() as T;
  }
  async function loadIndex(fresh = false) {
    loadState = 'loading';
    try {
      // A retry bypasses the short manifest cache: a new deploy replaces the hashed index URL.
      manifest = await getJSON<Manifest>('/api/v1/manifest.json', fresh ? {cache: 'reload'} : undefined);
      index = await getJSON<CatalogueIndex>(manifest.index_url);
      restoreHash(); ready = true; loadState = 'ready';
    } catch {if (fresh) loadState = 'error'; else return loadIndex(true);}
  }
  const inflight = new Map<string, Promise<Device>>();
  function fetchDevice(id: string): Promise<Device> {
    let request = inflight.get(id);
    if (!request) {
      const get = () => getJSON<Device>(`${manifest!.devices_url}${encodeURIComponent(id)}.json`);
      // A deploy since this page loaded moves the device files; refresh the manifest once and retry.
      request = get().catch(async () => {manifest = await getJSON<Manifest>('/api/v1/manifest.json', {cache: 'reload'}); return get();})
        .then(record => {details = {...details, [id]: record}; return record;});
      inflight.set(id, request);
      request.catch(() => inflight.delete(id));
    }
    return request;
  }
  // The chat tools need every record; the full snapshot loads once, when the chat opens.
  let snapshot: Promise<Dataset> | null = null;
  function loadFullCatalogue(): Promise<Dataset> {
    snapshot ??= getJSON<Dataset>(manifest!.dataset_url);
    snapshot.catch(() => {snapshot = null;});
    return snapshot;
  }
  function chatCatalogue(full: Dataset): Dataset {
    return {...full, devices: overlayPrices(full.devices, priceSnapshot, priceNow, priceMaxAge).map(device => ({...device, offers: offersForCountry(device.offers, locale.country)}))};
  }
  function normalize(next: State): State {
    if (!next.currency) {next.minPrice = ''; next.maxPrice = ''; if (next.sort === 'price') next.sort = defaults.sort;}
    return next;
  }
  async function detectCountry() {
    if (hintChecked) return;
    hintChecked = true;
    const hint = await detectCountryHint();
    if (ready) countryHint = hint;
  }
  function changePreference(key: keyof Preferences, value: string) {
    const next = validatedPreferences({...preferences, [key]: value.trim()});
    if (!next) {preferenceError = 'Use a language tag such as en, de-CH or ja, or auto.'; return;}
    preferences = next; preferenceError = '';
    if (next.country === 'auto') void detectCountry();
  }
  function update(key: keyof State, value: string | boolean) {filters = normalize({...filters, [key]: value});}
  function controlChange(control: Control, event: Event) {
    const target = event.currentTarget as HTMLInputElement;
    update(control.key, control.type === 'check' ? target.checked : target.value);
  }
  function reset() {filters = {...defaults}; notice = 'Filters cleared. All records are visible.';}
  function activePreset(changes: Partial<State>) {
    const expected = {...defaults, ...changes, sort: filters.sort};
    return keys.every(key => filters[key] === expected[key]);
  }
  async function openDevice(id: string) {
    if (!byId.has(id)) return;
    returnFocus = document.activeElement as HTMLElement;
    compareView = false; deviceId = id; tab = 'overview';
    await tick(); if (!dialog.open) dialog.showModal();
    document.getElementById('modalClose')?.focus();
  }
  async function openComparison() {
    returnFocus = document.activeElement as HTMLElement;
    deviceId = null; compareView = true;
    await tick(); dialog.showModal(); document.getElementById('modalClose')?.focus();
  }
  function closeDialog() {if (dialog.open) return; deviceId = null; compareView = false; returnFocus?.focus();}
  function resultsClick(event: MouseEvent) {
    const target = event.target as HTMLElement;
    const button = target.closest<HTMLElement>('[data-device]');
    if (button?.dataset.device) {void openDevice(button.dataset.device); return;}
    if (target.closest('input, button, a, select, label')) return;
    const row = target.closest<HTMLElement>('tr[data-id]');
    if (row?.dataset.id) void openDevice(row.dataset.id);
  }
  async function selectionChange(event: Event) {
    const input = event.target as HTMLInputElement;
    const id = input.dataset.compare;
    if (!id || !byId.has(id)) return;
    if (input.checked && selected.length >= 4) {input.checked = false; notice = 'Compare up to four devices. Remove one to add another.'; return;}
    selected = input.checked ? [...selected, id] : selected.filter(value => value !== id);
    await tick(); document.querySelector<HTMLInputElement>(`[data-compare="${CSS.escape(id)}"]`)?.focus();
  }
  function restoreHash() {
    if (!index) return;
    const params = new URLSearchParams(location.hash.slice(1));
    const next = {...defaults};
    for (const key of keys) {
      const value = params.get(key); if (value === null) continue;
      if (typeof defaults[key] === 'boolean') {(next as unknown as Record<string, unknown>)[key] = value === 'true'; continue;}
      const control = controls.get(key);
      if (control?.options && !control.options.some(option => option[0] === value)) continue;
      if ((key === 'minPrice' || key === 'maxPrice') && (!Number.isFinite(Number(value)) || Number(value) < 0)) continue;
      if (key === 'sort' && !['evidence', 'name', 'capture', 'loop', 'encoding', 'price'].includes(value)) continue;
      (next as unknown as Record<string, unknown>)[key] = value;
    }
    filters = normalize(next);
    selected = [...new Set((params.get('compare') ?? '').split(','))].filter(id => byId.has(id)).slice(0, 4);
    deviceId = null; compareView = false;
    const id = params.get('device');
    if (id && byId.has(id)) void openDevice(id);
  }
  function exportView() {
    const url = URL.createObjectURL(new Blob([exportCSV(rows)], {type: 'text/csv;charset=utf-8'}));
    const link = document.createElement('a'); link.href = url; link.download = 'cccc-filtered.csv'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000); notice = `Exported ${rows.length} records.`;
  }
  function tabKey(event: KeyboardEvent) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const current = tabs.findIndex(([key]) => key === tab);
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 :
      (current + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    tab = tabs[index][0]; void tick().then(() => document.getElementById(`tab-${tab}`)?.focus());
  }
  onMount(() => {
    browserLanguages = [...navigator.languages];
    try {preferences = loadPreferences(window.localStorage);} catch {preferences = {...defaultPreferences};}
    void loadIndex();
    if (preferences.country === 'auto') void detectCountry();
    let disposed = false;
    const refreshPrices = async () => {const snapshot = await fetchPrices('/api/v1/prices'); if (disposed) return; if (snapshot) priceSnapshot = snapshot; priceNow = Date.now(); priceChecked = true;};
    void refreshPrices();
    const priceTimer = setInterval(() => {if (document.visibilityState === 'visible') void refreshPrices();}, 5 * 60 * 1000);
    const restore = () => {if (dialog.open) dialog.close(); restoreHash();};
    window.addEventListener('hashchange', restore);
    const updateLanguages = () => {browserLanguages = [...navigator.languages];};
    window.addEventListener('languagechange', updateLanguages);
    return () => {disposed = true; ready = false; clearInterval(priceTimer); window.removeEventListener('hashchange', restore); window.removeEventListener('languagechange', updateLanguages); document.body.classList.remove('filters-open');};
  });
  $effect(() => {
    const missing = needed.filter(id => !details[id]);
    void detailAttempt;
    if (!missing.length) {detailError = ''; return;}
    let stale = false;
    detailError = '';
    Promise.all(missing.map(fetchDevice)).catch(() => {if (!stale) detailError = 'The device details could not be loaded.';});
    return () => {stale = true;};
  });
  $effect(() => {
    if (!ready) return;
    const params = new URLSearchParams();
    for (const key of keys) if (filters[key] !== defaults[key]) params.set(key, String(filters[key]));
    if (selected.length) params.set('compare', selected.join(','));
    if (deviceId) params.set('device', deviceId);
    history.replaceState(null, '', location.pathname + location.search + (params.size ? '#' + params.toString() : ''));
  });
  $effect(() => {if (ready) document.body.classList.toggle('filters-open', filtersOpen);});
  $effect(() => {if (ready) {try {savePreferences(window.localStorage, preferences);} catch { /* Preferences still work when storage is unavailable. */ }}});
  $effect(() => {if (!notice) return; const timer = setTimeout(() => notice = '', 5000); return () => clearTimeout(timer);});
</script>

<svelte:head>
  <link rel="preload" href="/api/v1/manifest.json" as="fetch" crossorigin="anonymous" />
  <title>cccc — Capture Card Comparison Catalogue</title>
  <meta name="description" content="Compare capture cards, documented video modes, passthrough, HDR, onboard encoding, chipset evidence and dated seller prices. A community catalogue maintained in Git." />
</svelte:head>

<a class="skip-link" href="#results" onclick={(event) => {event.preventDefault(); document.getElementById('results')?.focus();}}>Skip to devices</a>
<header class="site-header">
  <div class="bar">
    <button class="brand" type="button" onclick={reset} aria-label="cccc home"><span class="brand-name">cccc</span><span class="brand-subtitle">Capture Card Comparison Catalogue</span></button>
    <nav class="header-links" aria-label="Database resources">
      <details class="downloads"><summary>Data ↓</summary><div><a href="/devices.json" download>Complete JSON</a><a href="/devices.sqlite" download>SQLite database</a><a href="/overview.csv" download>Spreadsheet CSV</a><a href="/offers.csv" download>Seller offers CSV</a><a href="/indicators.csv" download>Price indicators CSV</a><a href="/claims.csv" download>HDCP / chipset CSV</a></div></details>
      <a class="hide-mobile" href="https://git.corbet.ch/corbet-web/cccc/src/branch/main/docs/mcp.md">CLI / MCP</a>
      <a class="btn-nav" href="https://gitlab.com/corbet-web/cccc">Contribute</a>
    </nav>
  </div>
</header>

<main class="workspace">
  <section class="catalogue-toolbar" aria-labelledby="pageTitle">
    <div class="catalogue-heading">
      <h1 id="pageTitle">Capture cards</h1>
      <p id="stats" class="stats"><span><b>{summary.records}</b> devices</span><span><b>{summary.sources}</b> sources</span><span>research <time id="researchDate" datetime={researchDate}>{researchDate}</time></span>{#if priceChecked}<span class="feed price-feed-status" class:live={!!priceSnapshot} title="Historical observations are kept when the live price feed is unavailable.">{priceSnapshot ? 'live prices' : 'historical prices'}</span>{/if}</p>
    </div>
    <div class="toolbar-controls">
      <div class="search-box"><label class="sr-only" for="search">Search devices</label><span class="search-icon" aria-hidden="true"></span><input id="search" type="search" value={filters.search} oninput={(event) => update('search', event.currentTarget.value)} placeholder="Search model, chipset, brand…" autocomplete="off" spellcheck="false" /></div>
      <details class="locale">
        <summary aria-label="Price market and number format" title={locale.country ? countryName : 'All markets'}>Market <b>{locale.country ?? 'All'}</b></summary>
        <div class="locale-panel" role="group" aria-label="Country and language preferences">
          <label for="countryPreference">Price market<select id="countryPreference" value={preferences.country} onchange={(event) => changePreference('country', event.currentTarget.value)}><option value="auto">Automatic ({hintName})</option><option value="all">All markets</option>{#each countries as country}<option value={country.value}>{country.label}</option>{/each}</select></label>
          <label for="languagePreference">Number format<input id="languagePreference" list="languageOptions" value={preferences.language} onchange={(event) => changePreference('language', event.currentTarget.value)} aria-describedby="localeHelp" autocomplete="off" spellcheck="false" /><datalist id="languageOptions">{#each languageSuggestions as language}<option value={language}>{language === 'auto' ? 'Browser default' : language}</option>{/each}</datalist></label>
          <p id="localeHelp">{locale.country ? `Offers for ${countryName}, plus offers with an unknown market.` : 'Offers from all markets.'} Numbers formatted as {locale.language}. Detection is approximate; shipping is not verified.</p>
          {#if preferenceError}<p class="preference-error" role="alert">{preferenceError}</p>{/if}
        </div>
      </details>
    </div>
  </section>
  <section class="quick-views" aria-label="Presets"><div id="presets" class="preset-list">{#each presets as preset}<button type="button" class="quick-view" class:active={activePreset(preset.changes)} data-preset={preset.id} onclick={() => filters = {...defaults, ...preset.changes}}>{preset.label}</button>{/each}</div></section>
  <div class="research-layout">
    <aside id="filterPanel" class="filter-panel" aria-labelledby="filtersTitle">
      <div class="filter-heading"><h2 id="filtersTitle">Filters</h2><button id="reset" class="text-button" type="button" onclick={reset}>Reset all</button></div>
      <form id="filterForm" aria-label="Device filters" onsubmit={(event) => event.preventDefault()}>
        {#each filterGroups as group}
          <details class="filter-group" open={group.open}><summary>{group.title}</summary>{#if group.help}<p class="filter-help">{group.help}</p>{/if}<div class="filter-grid">
            {#each group.controls as control}
              <label class={control.type === 'check' ? 'check' : 'field'} for={`f-${control.key}`}>
                {#if control.type === 'check'}<input type="checkbox" id={`f-${control.key}`} name={control.key} checked={Boolean(filters[control.key])} onchange={(event) => controlChange(control, event)} />{control.label}
                {:else}<span>{control.label}</span>
                  {#if control.type === 'number'}<input type="number" min="0" step="any" inputmode="decimal" id={`f-${control.key}`} name={control.key} value={String(filters[control.key])} disabled={!filters.currency} placeholder="Select a currency" oninput={(event) => controlChange(control, event)} />
                  {:else}<select id={`f-${control.key}`} name={control.key} value={String(filters[control.key])} onchange={(event) => controlChange(control, event)}>{#each control.options ?? [] as [value, label]}<option {value}>{label}</option>{/each}</select>{/if}
                {/if}
                {#if control.help}<small>{control.help}</small>{/if}
              </label>
            {/each}
          </div></details>
        {/each}
      </form>
      <p class="filter-footnote">Published claims, not measurements. Conditions and sources are in each device.</p>
    </aside>
    <section class="results-panel" aria-labelledby="resultsTitle">
      <div class="result-tools"><div class="result-heading"><h2 id="resultsTitle">Devices</h2><p id="resultCount" aria-live="polite" aria-atomic="true">{loadState === 'ready' ? `${rows.length} of ${entries.length}` : summary.records} records{possibleCount ? ` · ${possibleCount} possible leads` : ''}</p></div><div class="result-actions">
        <button id="toggleFilters" class="button mobile-filter-toggle" type="button" aria-controls="filterPanel" aria-expanded={filtersOpen} onclick={() => filtersOpen = !filtersOpen}>☷ Filters</button>
        <label class="sort-control" for="sort"><span>Sort</span><select id="sort" value={filters.sort} onchange={(event) => update('sort', event.currentTarget.value)}><option value="evidence">Most documented</option><option value="name">Name</option><option value="capture">Capture rate</option><option value="loop">Passthrough rate</option><option value="encoding">Onboard encoding</option><option value="price" disabled={!filters.currency}>{filters.currency ? `Price: low to high (${filters.currency})` : 'Price: choose a currency'}</option></select></label>
        <button id="export" class="button export-button" type="button" onclick={exportView} disabled={!rows.length} title="Export filtered devices as CSV">CSV ↓</button>
      </div></div>
      <div id="chips" class="active-filters" aria-label="Active filters">{#each chips as chip}<button class="active-chip" data-clear={chip.key} aria-label={`Remove ${chip.label}`} onclick={() => update(chip.key, defaults[chip.key])}>{chip.label} ×</button>{/each}</div>
      <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events (events delegate to native buttons and checkboxes) -->
      <div id="results" tabindex="-1" onclick={resultsClick} onchange={selectionChange} hidden={loadState !== 'ready' || !rows.length}>{@html resultTable(rows, new Set(selected), modeActive, locale.language)}</div>
      <div id="loading" class="empty-filters loading-state" hidden={loadState === 'ready'}>
        {#if loadState === 'error'}<h3>The catalogue could not be loaded</h3><p role="alert">Check your connection and try again.</p><button class="button button-primary" type="button" onclick={() => void loadIndex(true)}>Try again</button>
        {:else}<h3 role="status">Loading {summary.records} devices…</h3><noscript><p>cccc lists {summary.records} capture cards and related video hardware. JavaScript is required to search and filter; the complete data is in the Data menu (JSON, SQLite, CSV).</p></noscript>{/if}
      </div>
      <div id="empty" class="empty-filters" hidden={loadState !== 'ready' || !!rows.length}><h3>No matching records</h3><p>Try a broader filter or include unknown specifications.</p><button class="button button-primary" type="button" data-reset onclick={reset}>Clear filters</button></div>
      <p class="results-footnote">Prices are dated observations in their original currency. Shipping, tax and market are listed per offer. — means not established in the recorded sources.</p>
    </section>
  </div>
</main>

<footer class="site-footer"><div class="bar"><span>cccc · data in Git, FSL-1.1-ALv2</span><nav aria-label="Project links"><a href="https://gitlab.com/corbet-web/cccc">Contribute</a><a href="https://git.corbet.ch/corbet-web/cccc">Source</a><a href="https://git.corbet.ch/corbet-web/cccc/src/branch/main/docs/mcp.md">CLI / MCP</a></nav></div></footer>
<ChatPanel loadCatalogue={loadFullCatalogue} displayedCatalogue={chatCatalogue} prices={priceSnapshot} context={{filters: {...filters}, visible_device_ids: rows.map(row => row.entry.device.id), selected_device_ids: selected, catalogue_checked_at: researchDate, country: locale.country, language: locale.language}} />
<div id="compareBar" class="compare-bar" hidden={!selected.length} aria-label="Selected devices for comparison"><div class="compare-selection"><span class="compare-label">Compare</span><div id="compareNames" class="compare-names">{#each selected as id}<span class="compare-item">{byId.get(id)!.device.brand} {byId.get(id)!.device.model}<button data-remove={id} aria-label={`Remove ${byId.get(id)!.device.model} from comparison`} onclick={() => selected = selected.filter(value => value !== id)}>×</button></span>{/each}</div></div><div class="compare-actions"><button id="compareClear" class="text-button" onclick={() => selected = []}>Clear</button><button id="compareOpen" class="button button-primary" onclick={openComparison} disabled={selected.length < 2}>Compare {selected.length} devices →</button></div></div>
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<dialog id="detailDialog" bind:this={dialog} aria-labelledby="modalTitle" onclose={closeDialog} onclick={(event) => {if (event.target !== dialog) return; const rect = dialog.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();}}>
  <div class="dialog-head"><div><p class="eyebrow">{compareView ? `Comparing ${selected.length} devices` : listed ? categoryLabels[listed.device.category] ?? listed.device.category : ''}</p><h2 id="modalTitle">{compareView ? 'Compare capture hardware' : listed ? `${listed.device.brand} ${listed.device.model}` : ''}</h2></div><button id="modalClose" class="close-button" aria-label="Close device details" onclick={() => dialog.close()}>×</button></div>
  <div id="modalTabs" class="dialog-tabs" role="tablist" tabindex="-1" aria-label="Device information" hidden={compareView} onkeydown={tabKey}>{#each tabs as [key, label]}<button type="button" role="tab" id={`tab-${key}`} aria-controls="modalContent" aria-selected={tab === key} tabindex={tab === key ? 0 : -1} onclick={() => tab = key}>{label}</button>{/each}</div>
  <div id="modalContent" class="dialog-content" role={compareView ? 'region' : 'tabpanel'} aria-labelledby={compareView ? 'modalTitle' : `tab-${tab}`} aria-busy={pending && !detailError}>{#if detailError}<p class="muted" role="alert">{detailError}</p><button class="button" type="button" onclick={() => detailAttempt++}>Try again</button>{:else if pending}<p class="muted" role="status">Loading details…</p>{:else}{@html detail}{/if}</div>
</dialog>
<div id="notice" class="notice" role="status" aria-live="polite" aria-atomic="true">{notice}</div>
