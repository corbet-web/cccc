<script lang="ts">
  // The result list as an ARIA table. Until the full catalogue is searchable it shows the rows delivered with the
  // page (`plain`); afterwards only the rows near the viewport are in the DOM (`order` is the full ordered list).
  import {onMount, tick} from 'svelte';
  import {WindowVirtualizer} from 'virtua/svelte';
  import ResultRow from './ResultRow.svelte';
  import type {RowView} from '../rows.ts';
  import {strings} from '../strings.ts';

  let {plain, order, rowAt, selected, total}: {
    plain: RowView[]; order: number[] | null; rowAt: (position: number) => RowView; selected: ReadonlySet<string>; total: number;
  } = $props();
  const t = strings.results;
  let grid: HTMLDivElement;
  let virtual = $state<{scrollToIndex: (index: number, options?: {align?: 'start' | 'center' | 'end' | 'nearest'}) => void}>();
  // Item size hint: the height of the rows already on screen, so the first virtual frame needs no correction.
  let estimate = $state<number | undefined>();
  onMount(() => {
    const heights = [...grid.querySelectorAll<HTMLElement>('[role="row"][data-id]')].map(row => row.getBoundingClientRect().height + parseFloat(getComputedStyle(row).marginBottom || '0'));
    if (heights.length) estimate = Math.round(heights.reduce((sum, height) => sum + height, 0) / heights.length);
  });

  const tabbable = (row: Element) => [...row.querySelectorAll<HTMLElement>('input, button, a[href]')];
  /** Rows outside the window are not in the DOM; Tab at a row's edge scrolls the neighbour in and moves focus to it. */
  async function tabAcross(event: KeyboardEvent) {
    if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey || !order || !virtual) return;
    const row = (event.target as HTMLElement).closest('[role="row"][data-id]');
    if (!row) return;
    const controls = tabbable(row);
    if (event.target !== (event.shiftKey ? controls[0] : controls.at(-1))) return;
    const next = Number(row.getAttribute('aria-rowindex')) - 2 + (event.shiftKey ? -1 : 1);
    if (next < 0 || next >= order.length || grid.querySelector(`[role="row"][aria-rowindex="${next + 2}"]`)) return;
    event.preventDefault();
    virtual.scrollToIndex(next, {align: 'nearest'});
    await tick();
    await new Promise(requestAnimationFrame);
    const target = grid.querySelector(`[role="row"][aria-rowindex="${next + 2}"]`);
    const controlsOfNext = target ? tabbable(target) : [];
    (event.shiftKey ? controlsOfNext.at(-1) : controlsOfNext[0])?.focus();
  }
</script>

<div class="table-scroll">
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div class="results-grid" role="table" aria-label={t.tableLabel} aria-rowcount={total + 1} bind:this={grid} onkeydown={tabAcross}>
    <div class="result-head" role="row" aria-rowindex="1">
      <div class="col-head" role="columnheader"><span class="sr-only">{t.columns.compare}</span></div>
      <div class="col-head" role="columnheader">{t.columns.device}</div>
      <div class="col-head" role="columnheader">{t.columns.capture}</div>
      <div class="col-head" role="columnheader">{t.columns.passthrough}</div>
      <div class="col-head" role="columnheader">{t.columns.output}</div>
      <div class="col-head" role="columnheader">{t.columns.price}</div>
      <div class="col-head" role="columnheader">{t.columns.evidence}</div>
    </div>
    <div class="result-body" role="rowgroup">
      {#if order}
        <WindowVirtualizer bind:this={virtual} data={order} getKey={position => position} itemSize={estimate} bufferSize={400}>
          {#snippet children(position: number, index: number)}
            {@const row = rowAt(position)}
            <ResultRow {row} compared={selected.has(row.id)} rowIndex={index + 2} />
          {/snippet}
        </WindowVirtualizer>
      {:else}
        {#each plain as row, index (row.id)}<ResultRow {row} compared={selected.has(row.id)} rowIndex={index + 2} />{/each}
      {/if}
    </div>
  </div>
</div>
