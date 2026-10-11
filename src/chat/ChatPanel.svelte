<script lang="ts">
  import { onMount } from 'svelte';
  import { createConversation } from '@corbet-labs/ccht';
  import wasmUrl from '@corbet-labs/ccht/ccht_bg.wasm?url';
  import Dock from '@corbet-labs/ccht/components/Dock.svelte';
  import ChatDock from '@corbet-labs/ccht/components/ChatDock.svelte';
  import StepConfig from '@corbet-labs/ccht/components/StepConfig.svelte';
  import type { Dataset } from '../model.ts';
  import type { PriceSnapshot } from '../prices.ts';
  import type { ChatContext } from './transport.ts';
  import { ChatController, chatMessages, configurationStep, type ChatView } from './state.ts';
  import { markdown } from './markdown.ts';

  let { catalogue, context, endpoint, prices = null, displayedCatalogue = catalogue }: { catalogue: Dataset; context: ChatContext; endpoint?: string; prices?: PriceSnapshot | null; displayedCatalogue?: Dataset } = $props();
  let open = $state(false);
  let draft = $state('');
  let settings = $state(false);
  let controller: ChatController | null = null;
  let starting = false;
  let disposed = false;
  let view = $state<ChatView>({ host: null, sessionId: null, snapshot: null, configuration: { options: [], modes: null }, busy: false, loading: true, error: '' });
  const messages = $derived(view.snapshot ? chatMessages(view.snapshot) : []);
  const step = $derived(configurationStep(view.configuration, view.busy || view.loading));

  onMount(() => () => { disposed = true; controller?.dispose(); });
  async function start() {
    open = true;
    if (controller || starting) return;
    starting = true;
    view = { ...view, loading: true, error: '' };
    try {
      const {browserTransport} = await import('./browser.ts');
      if (disposed) return;
      const createModel = (id: string) => createConversation(id, { wasm: wasmUrl });
      let storage: Storage | undefined;
      try { storage = localStorage; } catch { /* Tab-only history when browser storage is disabled. */ }
      controller = new ChatController(browserTransport({ catalogue: () => catalogue, displayedCatalogue: () => displayedCatalogue, prices: () => prices, createModel, endpoint, storage }), createModel, next => { view = next; });
      await controller.connect();
    } catch (error) {
      if (!disposed) view = { ...view, loading: false, error: error instanceof Error ? error.message : 'Chat could not initialize.' };
    } finally {starting = false;}
  }
  async function send(text: string) {
    if (!controller) throw new Error('Chat is not ready.');
    await controller.send(text, context);
    // Refresh only local conversation metadata; never repeat a provider prompt.
  }
  function download() {
    if (!view.snapshot) return;
    const blob = new Blob([JSON.stringify(view.snapshot, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = 'cccc-conversation.json'; anchor.click();
    URL.revokeObjectURL(url);
  }
</script>

<div class="catalogue-chat">
  <Dock side="right" title="Chat" {open} onOpen={() => void start()} onClose={() => { open = false; }}
    tabLabel="Chat" tabSummary="OpenCode Free" panelId="catalogue-chat-panel">
    <ChatDock kicker="cccc" title="OpenCode Free" composerId="catalogue-chat-input" composerLabel="Your question"
      composerPlaceholder="Compare devices, modes, prices or evidence…" sendLabel="Send" welcomeTitle="OpenCode Free"
      welcomeBody="What do you need to capture?" newConversationLabel="New"
      welcomeExample="Which devices support 4K60 capture on Linux?" {messages} bind:draft
      history={view.host?.history ?? []} activeHistoryId={view.sessionId} showHistoryPicker={(view.host?.history.length ?? 0) > 0}
      submitting={view.busy} canSend={view.host?.ready ?? false} controlsLoading={view.loading} composerDisabled={view.loading}
      onSend={send} onStop={() => void controller?.stop()} onSelectHistory={id => void controller?.select(id)}>
      {#snippet headerExtra()}
        <button type="button" class="chat-secondary" aria-expanded={settings} onclick={() => { settings = !settings; }}>Settings</button>
        {#if messages.length}<button type="button" class="chat-secondary" onclick={download}>Export</button>{/if}
      {/snippet}
      {#snippet statusNote()}
        {#if view.loading || !view.host?.ready || view.host?.message}
          <p class="chat-status">{view.loading ? 'Connecting…' : view.host?.message ?? 'OpenCode Free'}</p>
        {/if}
        <p class="chat-context">{context.selected_device_ids.length ? `${context.selected_device_ids.length} selected` : `${context.visible_device_ids.length} visible`} · catalogue {context.catalogue_checked_at || 'date unknown'}</p>
        {#if view.host?.ready}<p class="chat-context">Questions and selected catalogue data are sent to OpenCode.</p>{/if}
        {#if view.error}<p class="chat-error" role="alert">{view.error}</p>{/if}
        {#if !view.host?.ready && !view.loading}
          <button type="button" class="chat-secondary" onclick={() => void (controller ? controller.connect() : start())}>Check connection</button>
        {/if}
        {#if settings}
          <div inert={view.loading || view.busy}>
          <StepConfig steps={[step]} refreshing={view.loading || view.busy}
            onSelectBackend={() => {}}
            onSelectModel={(_, value) => void controller?.configure('model', value)}
            onSelectOption={(_, option, value) => void controller?.configure(option.id, value)}
            onRefresh={() => void controller?.refresh()} />
          </div>
          <p class="chat-context">Tools only read this catalogue. Corrections produce proposals for review.</p>
        {/if}
      {/snippet}
      {#snippet messageBody(message)}
        {#if message.role === 'assistant'}
          <div class="chat-markdown">{@html markdown(message.content)}</div>
          {@const usage = (message.activity?.updates.session_info_update as { _meta?: { 'cccc/token_usage'?: { totalTokens?: number } } } | undefined)?._meta?.['cccc/token_usage']}
          {#if typeof usage?.totalTokens === 'number'}<small class="chat-context">{usage.totalTokens.toLocaleString()} tokens this response</small>{/if}
        {:else}<p class="chat-user-text">{message.content}</p>{/if}
      {/snippet}
    </ChatDock>
  </Dock>
</div>

<style>
  .catalogue-chat {
    --ccht-fg: var(--fg, #cbd5e1); --ccht-muted: var(--muted, #94a3b8); --ccht-fg-bright: var(--bright, #f1f5f9);
    --ccht-border: var(--line, #334155); --ccht-panel-bg: var(--panel, #0f172a); --ccht-input-bg: var(--panel, #0f172a);
    --ccht-tab-bg: var(--panel, #0f172a); --ccht-tab-bg-hover: var(--hover, #1e293b); --ccht-accent: var(--accent, #34d399);
    --ccht-message-bg: var(--surface, #0f172a); --ccht-message-assistant-bg: var(--subtle, #152035); --ccht-message-user-bg: var(--accent-soft, #14362e);
    --ccht-primary-bg: var(--accent, #34d399); --ccht-primary-fg: var(--on-accent, #052e23); --ccht-primary-bg-hover: color-mix(in srgb, var(--accent, #34d399), white 15%);
    --ccht-select-bg: var(--panel, #0f172a); --ccht-select-border: var(--line, #334155);
  }
  .catalogue-chat :global(.ccht-dock-panel) { width: min(30rem, 100%); max-width: 100%; }
  .catalogue-chat :global(.ccht-dock-body) { min-width: 0; overscroll-behavior: contain; }
  .catalogue-chat :global(.ccht-chat-messages) { min-height: 8rem; max-height: 45dvh; overflow: auto; }
  .catalogue-chat :global(.ccht-chat-tool pre) { max-height: 14rem; overflow: auto; font-size: .7rem; }
  .catalogue-chat :global(.ccht-chat-title) { font-size: 1.05rem; }
  .catalogue-chat :global(.ccht-chat-heading) { flex-wrap: wrap; }
  .catalogue-chat :global(.ccht-chat-kicker) { display: none; }
  .catalogue-chat :global(.ccht-chat-status > span:not([role])) { display: none; }
  .catalogue-chat :global(.ccht-chat-message) { min-width: 0; }
  .chat-secondary { background: var(--ccht-tab-bg); color: var(--ccht-fg); border: 1px solid var(--ccht-border); border-radius: .4rem; padding: .45rem .6rem; font: inherit; font-size: .75rem; cursor: pointer; }
  .chat-status, .chat-context { color: var(--ccht-muted); font-size: .75rem; line-height: 1.5; margin: .35rem 0; }
  .chat-error { color: #fda4af; font-size: .8rem; }
  .chat-user-text { white-space: pre-wrap; }
  .chat-markdown { overflow-wrap: anywhere; font-size: .85rem; line-height: 1.6; }
  .chat-markdown :global(pre) { overflow: auto; background: var(--ccht-input-bg); padding: .6rem; border-radius: .4rem; }
  .chat-markdown :global(a) { color: var(--ccht-accent); text-decoration: underline; }
  .chat-markdown :global(table) { display: block; overflow: auto; border-collapse: collapse; }
  .chat-markdown :global(th), .chat-markdown :global(td) { border: 1px solid var(--ccht-border); padding: .35rem; }
  .chat-markdown :global(p:first-child) { margin-top: 0; }
  @media (max-width: 640px) {
    .catalogue-chat :global(.ccht-dock-panel) { left: 0; right: 0; width: auto; top: 0; bottom: 0; height: 100dvh; max-height: 100dvh; border-radius: 0; }
    .catalogue-chat :global(.ccht-chat-messages) { max-height: 36dvh; }
    .catalogue-chat :global(.ccht-chat-composer textarea) { font-size: 16px; }
  }
</style>
