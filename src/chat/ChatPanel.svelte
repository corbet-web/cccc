<script lang="ts">
  import { onMount } from 'svelte';
  import { createConversation } from '@corbet-labs/ccht';
  import wasmUrl from '@corbet-labs/ccht/ccht_bg.wasm?url';
  import Dock from '@corbet-labs/ccht/components/Dock.svelte';
  import ChatDock from '@corbet-labs/ccht/components/ChatDock.svelte';
  import ProviderPicker from '../vendor/ccht/components/ProviderPicker.svelte';
  import { pendingCallback } from '../vendor/ccht/providers/openrouter-oauth.ts';
  import { assistantLinks, mcpConnector } from '../vendor/ccht/handoff.ts';
  import type { Dataset, Device } from '../model.ts';
  import type { Entry } from '../filters.ts';
  import type { PriceSnapshot } from '../prices.ts';
  import type { ChatContext } from './transport.ts';
  import { ChatController, chatMessages, type ChatView } from './state.ts';
  import { markdown } from './markdown.ts';

  let { loadCatalogue, loadDevice, entries, context, endpoint, prices = null, displayedCatalogue = (full: Dataset) => full }: { loadCatalogue: () => Promise<Dataset>; loadDevice?: (id: string) => Promise<Device>; entries?: () => Entry[]; context: ChatContext; endpoint?: string; prices?: PriceSnapshot | null; displayedCatalogue?: (catalogue: Dataset) => Dataset } = $props();
  let open = $state(false);
  let draft = $state('');
  let settings = $state(false);
  let controller: ChatController | null = null;
  let starting = false;
  let disposed = false;
  let view = $state<ChatView>({ host: null, sessionId: null, snapshot: null, busy: false, loading: true, error: '', errorCode: '' });
  let progress = $state<Record<string, { loaded: number; text?: string }>>({});
  let busyId = $state<string | null>(null);
  let copied = $state('');
  const messages = $derived(view.snapshot ? chatMessages(view.snapshot) : []);
  const storageNames = { key: 'cccc.chat.openrouter.v1', pending: 'cccc.chat.pkce.v1' };
  const connector = mcpConnector('https://c4.corbet.ch/mcp', 'cccc');
  const doorPrompt = $derived([
    'Using the capture hardware catalogue described in https://c4.corbet.ch/llms.txt, help me compare video capture hardware.',
    `Current view: ${context.selected_device_ids.length ? `${context.selected_device_ids.length} selected (${context.selected_device_ids.join(', ')})` : `${context.visible_device_ids.length} visible`}, filters ${JSON.stringify(context.filters)}, country ${context.country ?? 'unknown'}, language ${context.language ?? 'unknown'}, catalogue ${context.catalogue_checked_at || 'date unknown'}.`,
    draft.trim() ? `Question: ${draft.trim()}` : 'Question: Which of the visible devices fits my use case?',
  ].join(' '));
  const doors = $derived(assistantLinks(doorPrompt));

  const sessionStore = () => { try { return sessionStorage; } catch { return undefined; } };
  onMount(() => {
    // Returning from OpenRouter sign-in: reopen the chat and finish the key exchange.
    if (pendingCallback(location.search, sessionStore(), storageNames)) void start();
    return () => { disposed = true; controller?.dispose(); };
  });
  async function start() {
    open = true;
    if (controller || starting) return;
    starting = true;
    view = { ...view, loading: true, error: '', errorCode: '' };
    let signInError = '';
    try {
      // The tools read the compact index and single device files, so only the chat's own code loads here.
      const [{browserTransport}, catalogue] = await Promise.all([import('./browser.ts'), loadCatalogue()]);
      if (disposed) return;
      const createModel = (id: string) => createConversation(id, { wasm: wasmUrl });
      let storage: Storage | undefined;
      try { storage = localStorage; } catch { /* Tab-only history when browser storage is disabled. */ }
      const session = sessionStore();
      const transport = browserTransport({ catalogue: () => catalogue, displayedCatalogue: () => displayedCatalogue(catalogue), source: { entries, loadDevice }, prices: () => prices, createModel, endpoint, storage, session });
      try { await transport.completeRedirect(); }
      catch (error) { signInError = error instanceof Error ? error.message : 'OpenRouter sign-in failed.'; }
      controller = new ChatController(transport, createModel, next => { view = next; });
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
  async function copy(text: string, label: string) {
    try { await navigator.clipboard.writeText(text); copied = label; setTimeout(() => { if (copied === label) copied = ''; }, 1500); }
    catch { copied = ''; }
  }
  async function prepare(id: string) {
    if (!controller) return;
    busyId = id;
    try { await controller.prepare(id, loaded => { progress = { ...progress, [id]: { loaded } }; }); }
    finally { busyId = null; progress = {}; }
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
        {#if view.errorCode === 'rate_limited'}<p class="chat-status">Pollinations is rate limited. Pick another provider in Settings.</p>{/if}
        {#if view.error}<p class="chat-error" role="alert">{view.error}</p>{/if}
        {#if !view.host?.ready && !view.loading}
          <button type="button" class="chat-secondary" onclick={() => void (controller ? controller.connect() : start())}>Check connection</button>
        {/if}
        <p class="chat-context">Questions and the catalogue data the assistant reads go to the selected provider.</p>
        <p class="chat-doors"><span>Ask your own assistant:</span>
          {#each doors as door}<a href={door.url} target="_blank" rel="noopener noreferrer">{door.label}</a>{/each}
          <button type="button" class="chat-secondary" onclick={() => void copy(doorPrompt, 'prompt')}>{copied === 'prompt' ? 'Copied' : 'Copy prompt'}</button>
        </p>
        <details class="chat-mcp"><summary>Use cccc in your own assistant (MCP)</summary>
          <p class="chat-context">{connector.instructions}</p>
          <pre class="chat-code">{connector.url}</pre>
          <button type="button" class="chat-secondary" onclick={() => void copy(connector.url, 'mcp')}>{copied === 'mcp' ? 'Copied' : 'Copy'}</button>
        </details>
        {#if settings && view.host}
          <div inert={view.loading || view.busy}>
          <ProviderPicker entries={view.host.entries} selectedId={view.host.selectedId} modelValue={view.host.model}
            {progress} {busyId} allowPaid={view.host.allowPaid}
            onSelectProvider={id => void controller?.selectProvider(id)}
            onSelectModel={(_, model) => void controller?.selectModel(model)}
            onPrepare={id => void prepare(id)}
            onConnect={() => void controller?.signIn()}
            onDisconnect={() => void controller?.signOut()}
            onAllowPaid={value => void controller?.setAllowPaid(value)} />
          </div>
        {/if}
      {/snippet}
      {#snippet messageBody(message)}
        {#if message.role === 'assistant'}
          <div class="chat-markdown">{@html markdown(message.content)}</div>
          {@const info = (message.activity?.updates.session_info_update as { _meta?: { 'ccht/token_usage'?: { totalTokens?: number }; 'ccht/served'?: unknown } } | undefined)?._meta}
          {@const served = Array.isArray(info?.['ccht/served']) ? info['ccht/served'].filter(item => typeof item === 'string').join(', ') : ''}
          {#if served || typeof info?.['ccht/token_usage']?.totalTokens === 'number'}<small class="chat-context">{[served && `via ${served}`, typeof info?.['ccht/token_usage']?.totalTokens === 'number' && `${info['ccht/token_usage'].totalTokens.toLocaleString()} tokens`].filter(Boolean).join(' · ')}</small>{/if}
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
  .chat-doors { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem; color: var(--ccht-muted); font-size: .75rem; margin: .35rem 0; }
  .chat-doors a { color: var(--ccht-accent); }
  .chat-mcp { color: var(--ccht-muted); font-size: .75rem; margin: .35rem 0; }
  .chat-code { overflow: auto; background: var(--ccht-input-bg); padding: .4rem; border-radius: .4rem; font-size: .7rem; }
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
