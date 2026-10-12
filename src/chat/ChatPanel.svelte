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
  import { completeConnect, pendingCallback } from './byok.ts';

  let { loadCatalogue, context, endpoint, prices = null, displayedCatalogue = (full: Dataset) => full }: { loadCatalogue: () => Promise<Dataset>; context: ChatContext; endpoint?: string; prices?: PriceSnapshot | null; displayedCatalogue?: (catalogue: Dataset) => Dataset } = $props();
  let open = $state(false);
  let draft = $state('');
  let settings = $state(false);
  let controller: ChatController | null = null;
  let starting = false;
  let disposed = false;
  let view = $state<ChatView>({ host: null, sessionId: null, snapshot: null, configuration: { options: [], modes: null }, busy: false, loading: true, error: '', errorCode: '' });
  const messages = $derived(view.snapshot ? chatMessages(view.snapshot) : []);
  const step = $derived(configurationStep(view.configuration, view.busy || view.loading, view.host));

  const sessionStore = () => { try { return sessionStorage; } catch { return undefined; } };
  onMount(() => {
    // Returning from OpenRouter sign-in: reopen the chat and finish the key exchange.
    if (pendingCallback(location.search, sessionStore())) void start();
    return () => { disposed = true; controller?.dispose(); };
  });
  async function start() {
    open = true;
    if (controller || starting) return;
    starting = true;
    view = { ...view, loading: true, error: '', errorCode: '' };
    let signInError = '';
    try {
      // The full catalogue is only needed once the chat opens, so it loads here with the SDK.
      const [{browserTransport}, catalogue] = await Promise.all([import('./browser.ts'), loadCatalogue()]);
      if (disposed) return;
      const createModel = (id: string) => createConversation(id, { wasm: wasmUrl });
      let storage: Storage | undefined;
      try { storage = localStorage; } catch { /* Tab-only history when browser storage is disabled. */ }
      const session = sessionStore();
      try { await completeConnect({ page: location, replace: url => history.replaceState(null, '', url), fetcher: fetch, local: storage, session }); }
      catch (error) { signInError = error instanceof Error ? error.message : 'OpenRouter sign-in failed.'; }
      controller = new ChatController(browserTransport({ catalogue: () => catalogue, displayedCatalogue: () => displayedCatalogue(catalogue), prices: () => prices, createModel, endpoint, storage, session }), createModel, next => { view = next; });
      await controller.connect();
      if (signInError) view = { ...view, error: signInError };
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
    tabLabel="Chat" tabSummary="catalogue" panelId="catalogue-chat-panel">
    <ChatDock kicker="cccc" title="Catalogue chat" composerId="catalogue-chat-input" composerLabel="Your question"
      composerPlaceholder="Compare devices, modes, prices or evidence…" sendLabel="Send" welcomeTitle="Catalogue chat"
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
          <p class="chat-status">{view.loading ? 'Connecting…' : view.host?.message || 'Chat is unavailable.'}</p>
        {/if}
        <p class="chat-context">{context.selected_device_ids.length ? `${context.selected_device_ids.length} selected` : `${context.visible_device_ids.length} visible`} · catalogue {context.catalogue_checked_at || 'date unknown'}</p>
        {#if view.host?.ready}<p class="chat-context">Questions and selected catalogue data are sent to {view.host.backend === 'openrouter' ? 'OpenRouter with your account' : 'free Groq and OpenRouter models'}.</p>{/if}
        {#if view.error}<p class="chat-error" role="alert">{view.error}</p>{/if}
        {#if !view.host?.ready && !view.loading}
          <button type="button" class="chat-secondary" onclick={() => void (controller ? controller.connect() : start())}>Check connection</button>
        {/if}
        {#if !view.host?.connected && !view.loading && !view.busy && (view.errorCode === 'free_capacity_exhausted' || (view.host && !view.host.ready))}
          <button type="button" class="chat-secondary" onclick={() => void controller?.signIn()}>Connect OpenRouter</button>
        {/if}
        {#if settings}
          <div inert={view.loading || view.busy}>
          <StepConfig steps={[step]} refreshing={view.loading || view.busy}
            onSelectBackend={(_, value) => void controller?.backend(value === 'openrouter' ? 'openrouter' : 'free')}
            onSelectModel={(_, value) => void controller?.configure('model', value)}
            onSelectOption={(_, option, value) => void controller?.configure(option.id, value)}
            onRefresh={() => void controller?.refresh()} />
          </div>
          {#if view.host?.connected}
            <button type="button" class="chat-secondary" onclick={() => void controller?.signOut()}>Disconnect OpenRouter</button>
          {:else}
            <button type="button" class="chat-secondary" onclick={() => void controller?.signIn()}>Connect OpenRouter</button>
            <p class="chat-context">Use your own free OpenRouter account when shared capacity runs out. The key stays in this browser.</p>
          {/if}
          <p class="chat-context">Tools only read this catalogue. Corrections produce proposals for review.</p>
        {/if}
      {/snippet}
      {#snippet messageBody(message)}
        {#if message.role === 'assistant'}
          <div class="chat-markdown">{@html markdown(message.content)}</div>
          {@const info = (message.activity?.updates.session_info_update as { _meta?: { 'cccc/token_usage'?: { totalTokens?: number }; 'cccc/served'?: unknown } } | undefined)?._meta}
          {@const served = Array.isArray(info?.['cccc/served']) ? info['cccc/served'].filter(item => typeof item === 'string').join(', ') : ''}
          {#if served || typeof info?.['cccc/token_usage']?.totalTokens === 'number'}<small class="chat-context">{[served && `via ${served}`, typeof info?.['cccc/token_usage']?.totalTokens === 'number' && `${info['cccc/token_usage'].totalTokens.toLocaleString()} tokens`].filter(Boolean).join(' · ')}</small>{/if}
        {:else}<p class="chat-user-text">{message.content}</p>{/if}
      {/snippet}
    </ChatDock>
  </Dock>
</div>

<style>
  .catalogue-chat {
    --ccht-fg: var(--text); --ccht-muted: var(--text-dim); --ccht-fg-bright: var(--text-bright);
    --ccht-border: var(--border-strong); --ccht-panel-bg: var(--bg-card); --ccht-input-bg: var(--bg-inset);
    --ccht-tab-bg: var(--bg-card); --ccht-tab-bg-hover: var(--bg-alt); --ccht-accent: var(--accent);
    --ccht-message-bg: var(--bg-card); --ccht-message-assistant-bg: var(--bg-alt); --ccht-message-user-bg: var(--accent-dim);
    --ccht-primary-bg: var(--accent); --ccht-primary-fg: var(--accent-text); --ccht-primary-bg-hover: var(--accent-hover);
    --ccht-select-bg: var(--bg-inset); --ccht-select-border: var(--border-strong);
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
  .chat-error { color: var(--warning); font-size: .8rem; }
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
