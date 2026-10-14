<script lang="ts">
  import type {RowView, Tag} from '../rows.ts';
  import {strings} from '../strings.ts';

  let {row, compared, rowIndex}: {row: RowView; compared: boolean; rowIndex: number} = $props();
  const t = strings.results;
</script>

{#snippet tag(item: Tag)}<span class="tag {item.kind}" title={item.title}>{item.label}</span>{/snippet}
{#snippet unknown(reason: string)}<span class="unk" title={reason}>—</span>{/snippet}

<div class="result-row" role="row" data-id={row.id} aria-rowindex={rowIndex}>
  <div class="result-cell compare-cell" role="cell"><input type="checkbox" data-compare={row.id} aria-label={t.compareDevice(`${row.brand} ${row.model}`)} checked={compared} /></div>
  <div class="result-cell device-cell" role="cell" data-label={t.columns.device}>
    <button type="button" class="device-name" data-device={row.id}><span class="device-brand">{row.brand}</span><span class="device-model">{row.model}</span></button>
    <span class="device-meta">{row.category}</span>
    {#if row.possible}<span class="tag warning" title={t.possibleMatchTitle}>{t.possibleMatch}</span>{/if}
  </div>
  <div class="result-cell" role="cell" data-label={t.columns.capture}>
    {#each row.modes as mode}<div class="mode-line"><strong class="cell-main">{mode.label}</strong>{#if mode.sub}<span class="cell-sub">{mode.sub}</span>{/if}</div>
    {:else}{@render unknown(t.noCaptureMode)}{/each}
    {#if row.moreModes}<span class="more">{row.moreModes}</span>{/if}
  </div>
  <div class="result-cell" role="cell" data-label={t.columns.passthrough}>
    {#if row.loop.kind === 'rate'}<span class="cell-main" title={row.loop.title}>{t.passthroughRate(row.loop.hz)}</span>{#if row.loop.interface}<span class="cell-sub">{row.loop.interface}</span>{/if}{#if row.loop.hdr}<div class="tags loop-tags">{@render tag({label: t.hdr, kind: 'muted'})}</div>{/if}
    {:else if row.loop.kind === 'none'}<span class="cell-sub">{t.passthroughNone}</span>
    {:else if row.loop.kind === 'interface'}<span class="cell-sub">{row.loop.interface}</span>{@render unknown(row.loop.unknownTitle)}
    {:else}{@render unknown(row.loop.title)}{/if}
  </div>
  <div class="result-cell" role="cell" data-label={t.columns.output}>
    {#if row.outputs.length}<div class="tags">{#each row.outputs as item}{@render tag(item)}{/each}</div>{:else}{@render unknown(t.outputUnknown)}{/if}
    {#if row.paths}<span class="encoding-note">{row.paths}</span>{/if}
  </div>
  <div class="result-cell" role="cell" data-label={t.columns.price}>
    {#each row.price as line}
      {#if line.kind === 'price'}<div class="price" title={line.title}><strong>{line.main}</strong><span>{line.sub}</span></div>
      {:else if line.kind === 'muted'}<span class="muted">{line.text}</span>
      {:else if line.kind === 'more'}<span class="more">{line.text}</span>
      {:else}{@render unknown(line.title)}{/if}
    {/each}
  </div>
  <div class="result-cell" role="cell" data-label={t.columns.evidence}>
    <div class="evidence-stack"><span class="status {row.status.className}">{row.status.label}</span>{#if row.evidence.length}<div class="tags">{#each row.evidence as item}{@render tag(item)}{/each}</div>{/if}</div>
  </div>
</div>
