<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import type { AccountsStore } from '@corbet-labs/ccht/accounts';
  import type { WireEvent } from '@corbet-labs/ccht';
  import AssistantPanel from '@corbet-labs/ccht/components/AssistantPanel.svelte';
  import type { Dataset, Device } from '../model.ts';
  import type { Entry } from '../filters.ts';
  import type { PriceSnapshot } from '../prices.ts';
  import { strings } from '../strings.ts';
  import { chatHistory, createPersistFilter, removeObsoleteTranscript } from './history.ts';
  import { markdown } from './markdown.ts';
  import type { ChatProviders } from './providers.ts';
  import { chatInstructions, chatToolSource, createChatTools, type ChatContext } from './tools.ts';

  let { providers, accounts, loadCatalogue, loadDevice, entries, context, prices = null, displayedCatalogue = (full: Dataset) => full }: {
    providers: ChatProviders; accounts: AccountsStore;
    loadCatalogue: () => Promise<Dataset>; loadDevice?: (id: string) => Promise<Device>; entries?: () => Entry[];
    context: ChatContext; prices?: PriceSnapshot | null; displayedCatalogue?: (catalogue: Dataset) => Dataset;
  } = $props();
  const t = strings.chat;
  let open = $state(false);
  // svelte-ignore state_referenced_locally (the page creates the providers once; the relay joins the list later)
  let offered = $state.raw(providers.list());
  let panel: { refresh(): Promise<void> } | undefined = $state();
  let errorCode = $state('');
  /** The provider choice stays in this tab when browser storage is disabled. */
  const storage = (() => { try { return localStorage; } catch { return undefined; } })();
  // Conversations persist in this browser; restricted price data never reaches the saved history or the export.
  // The JavaScript fold builds the export snapshot, so the Wasm model stays out of the page.
  const history = chatHistory();
  const persistFilter = createPersistFilter();

  // Tools read the compact index and single device files; the current view is read at the moment the agent asks.
  const tools = chatToolSource(async () => {
    const catalogue = await loadCatalogue();
    return createChatTools(catalogue, context, prices, displayedCatalogue(catalogue), undefined, { entries, loadDevice });
  });
  const contextLine = () => JSON.stringify(context);
  const doorPrompt = ({ draft }: { draft: string }) => t.doorPrompt({
    selected: context.selected_device_ids, visible: context.visible_device_ids.length, filters: JSON.stringify(context.filters),
    country: context.country ?? 'unknown', language: context.language ?? 'unknown', checkedAt: context.catalogue_checked_at,
  }, draft);

  /** The relay is offered only while it reports free capacity; the panel re-reads its providers when the list changes. */
  async function syncRelay() {
    await providers.discoverRelay();
    const next = providers.list();
    if (next.map(provider => provider.id).join() === untrack(() => offered).map(provider => provider.id).join()) return;
    offered = next;
    await tick();
    await panel?.refresh();
  }
  onMount(() => { removeObsoleteTranscript(storage); void syncRelay(); });
  function onEvent(wire: WireEvent) {
    if (wire.event.kind === 'error') errorCode = wire.event.code;
    else if (wire.event.kind === 'completed') errorCode = '';
  }
</script>

<div class="catalogue-chat">
  <AssistantPanel bind:this={panel} providers={offered} {tools} instructions={chatInstructions} {contextLine}
    agentOptions={{ maxOutputTokens: 2048, rateLimitRetries: 2 }} bind:open onOpenChange={value => { if (value) void syncRelay(); }}
    panelId="catalogue-chat-panel" copy={t.copy} pickerLabels={t.picker} accountControls={false}
    {history} {persistFilter} {doorPrompt} mcpUrl={t.mcpUrl} mcpName={t.mcpName}
    {accounts} {storage} storageKey={t.storageKey} {onEvent}>
    {#snippet messageBody(message)}
      {#if message.role === 'assistant'}
        <div class="chat-markdown">{@html markdown(message.content)}</div>
      {:else}<p class="chat-user-text">{message.content}</p>{/if}
    {/snippet}
    {#snippet footer()}
      <p class="chat-context">{t.accountsHint}</p>
      <p class="chat-context">{t.viewSummary(context.selected_device_ids.length, context.visible_device_ids.length, context.catalogue_checked_at)}</p>
      {#if errorCode === 'rate_limited'}<p class="chat-context" role="status">{t.rateLimited}</p>{/if}
    {/snippet}
  </AssistantPanel>
</div>

<style>
  .chat-context { color: var(--ccht-muted); font-size: .75rem; line-height: 1.5; margin: .35rem 0; }
  .chat-user-text { white-space: pre-wrap; }
  .chat-markdown { overflow-wrap: anywhere; font-size: .85rem; line-height: 1.6; }
  .chat-markdown :global(pre) { overflow: auto; background: var(--ccht-input-bg); padding: .6rem; border-radius: .4rem; }
  .chat-markdown :global(a) { color: var(--ccht-accent); text-decoration: underline; }
  .chat-markdown :global(table) { display: block; overflow: auto; border-collapse: collapse; }
  .chat-markdown :global(th), .chat-markdown :global(td) { border: 1px solid var(--ccht-border); padding: .35rem; }
  .chat-markdown :global(p:first-child) { margin-top: 0; }
  .catalogue-chat :global(.ccht-dock-panel) { width: min(30rem, 100%); max-width: 100%; }
  .catalogue-chat :global(.ccht-dock-body) { min-width: 0; overscroll-behavior: contain; }
  .catalogue-chat :global(.ccht-chat-tool pre) { max-height: 14rem; overflow: auto; font-size: .7rem; }
  .catalogue-chat :global(.ccht-chat-title) { font-size: 1.05rem; }
  .catalogue-chat :global(.ccht-chat-heading) { flex-wrap: wrap; }
  .catalogue-chat :global(.ccht-chat-kicker) { display: none; }
  .catalogue-chat :global(.ccht-chat-status > span:not([role])) { display: none; }
  .catalogue-chat :global(.ccht-chat-message) { min-width: 0; }
</style>
