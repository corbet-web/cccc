import type { Conversation, ConversationSnapshot, SessionConfiguration, SessionConfigOption } from '@corbet-labs/ccht';
import type { ChatDockMessage } from '@corbet-labs/ccht/components/ChatDock.svelte';
import type { StepData } from '@corbet-labs/ccht/components/StepConfig.svelte';
import type { ChatContext, ChatHost, ChatSession, ChatTransport } from './transport.ts';

export function chatMessages(snapshot: ConversationSnapshot): ChatDockMessage[] {
  return snapshot.turns.flatMap(turn => [
    ...(turn.user_text ? [{ id: `${turn.request_id}:user`, role: 'user' as const, content: turn.user_text }] : []),
    { id: `${turn.request_id}:assistant`, role: 'assistant' as const,
      content: turn.text, requestId: turn.request_id, activity: turn },
  ]);
}

export function configurationStep(configuration: SessionConfiguration, busy: boolean): StepData {
  const model = configuration.options.find(option => option.category === 'model' || option.id === 'model');
  const choices = model?.type === 'select' ? model.options.flatMap(item => 'options' in item ? item.options : [item]) : [];
  const extraOptions: SessionConfigOption[] = configuration.options.filter(option => option !== model);
  // Preserve older agents' advertised mode control when config options omit it.
  if (configuration.modes && !extraOptions.some(option => option.category === 'mode' || option.id === 'mode')) {
    extraOptions.push({ id: 'mode', name: 'Mode', category: 'mode', type: 'select',
      currentValue: configuration.modes.currentModeId,
      options: configuration.modes.availableModes.map(mode => ({ value: mode.id, name: mode.name, description: mode.description })) });
  }
  return {
    id: 'catalogue', label: 'Catalogue', backendValue: 'opencode-free',
    backendOptions: [{ value: 'opencode-free', name: 'OpenCode Free' }], backendPlaceholder: 'Choose assistant',
    accountConnected: true, accountBusy: busy, modelValue: model?.type === 'select' ? model.currentValue : '',
    modelOptions: choices, refreshable: true, extraOptions, extraValues: {},
  };
}

export interface ChatView {
  host: ChatHost | null;
  sessionId: string | null;
  snapshot: ConversationSnapshot | null;
  configuration: SessionConfiguration;
  busy: boolean;
  loading: boolean;
  error: string;
}
export type ConversationFactory = (id: string) => Promise<Conversation>;

/** Transport effects only. Conversation semantics remain in the shared Wasm model. */
export class ChatController {
  #transport: ChatTransport;
  #createModel: ConversationFactory;
  #model: Conversation | null = null;
  #abort: AbortController | null = null;
  #disposed = false;
  #notify: (view: ChatView) => void;
  view: ChatView = { host: null, sessionId: null, snapshot: null,
    configuration: { options: [], modes: null }, busy: false, loading: false, error: '' };

  constructor(transport: ChatTransport, createModel: ConversationFactory, notify: (view: ChatView) => void) {
    this.#transport = transport;
    this.#createModel = createModel;
    this.#notify = notify;
  }
  #publish(change: Partial<ChatView>) {
    this.view = { ...this.view, ...change };
    if (!this.#disposed) this.#notify(this.view);
  }
  #error(error: unknown) { this.#publish({ error: error instanceof Error ? error.message : 'Chat request failed.' }); }
  async #replace(session: ChatSession) {
    const next = await this.#createModel(session.id);
    try { for (const event of session.events) next.applyEvent(event); }
    catch (error) { next.free(); throw error; }
    if (this.#disposed) { next.free(); return; }
    this.#model?.free(); this.#model = next;
    this.#publish({ sessionId: session.id, snapshot: next.snapshot(), configuration: session.configuration });
  }
  async connect() {
    if (this.view.loading || this.view.busy) return;
    this.#publish({ loading: true, error: '' });
    try {
      const host = await this.#transport.status();
      if (host.backend !== 'opencode-free') throw new Error('Only OpenCode Free is supported.');
      this.#publish({ host });
      if (!this.view.sessionId) await this.#replace(await this.#transport.create());
    } catch (error) { this.#error(error); }
    finally { this.#publish({ loading: false }); }
  }
  async select(id: string) {
    if (this.view.busy || this.view.loading) return;
    this.#publish({ loading: true, error: '' });
    try {
      const host = await this.#transport.status();
      this.#publish({ host });
      await this.#replace(id ? await this.#transport.load(id) : await this.#transport.create());
    }
    catch (error) { this.#error(error); }
    finally { this.#publish({ loading: false }); }
  }
  async configure(option: string, value: string | boolean) {
    if (!this.view.sessionId || this.view.busy || this.view.loading) return;
    this.#publish({ loading: true, error: '' });
    try { this.#publish({ configuration: await this.#transport.configure(this.view.sessionId, option, value) }); }
    catch (error) { this.#error(error); }
    finally { this.#publish({ loading: false }); }
  }
  async refresh() {
    if (this.view.sessionId) await this.select(this.view.sessionId);
    else await this.connect();
  }
  async send(text: string, context: ChatContext) {
    if (!text.trim() || !this.#model || !this.view.sessionId || this.view.busy || this.view.loading || !this.view.host?.ready) {
      throw new Error('Chat is not ready.');
    }
    this.#abort = new AbortController();
    this.#publish({ busy: true, error: '' });
    let completed = false;
    try {
      for await (const event of this.#transport.prompt(this.view.sessionId, text, context, this.#abort.signal)) {
        if (this.#disposed) break;
        const snapshot = this.#model.applyEvent(event);
        const terminal = event.event.kind === 'completed' || event.event.kind === 'error';
        completed ||= terminal;
        this.#publish({ snapshot,
          ...(event.event.kind === 'error' ? { error: event.event.message } : {}),
          ...(event.event.kind === 'update' && event.event.update.sessionUpdate === 'config_option_update'
            ? { configuration: snapshot.configuration } : {}),
        });
      }
      if (!completed && !this.#disposed) throw new Error('The stream ended before completion. Reload this conversation before sending again.');
    } catch (error) {
      this.#error(error);
      // Delivery may already have happened. Never automatically replay a prompt.
      this.#publish({ host: this.view.host ? { ...this.view.host, ready: false } : null });
      throw error;
    } finally {
      this.#abort = null;
      this.#publish({ busy: false });
    }
  }
  async stop() {
    if (!this.view.busy || !this.view.sessionId) return;
    // Cover cancellation while the transport is still preparing local history.
    this.#abort?.abort();
    try { await this.#transport.cancel(this.view.sessionId); }
    catch (error) { this.#error(error); }
  }
  dispose() {
    this.#disposed = true;
    if (this.view.busy && this.view.sessionId) void this.#transport.cancel(this.view.sessionId).catch(() => {});
    this.#abort?.abort(); this.#model?.free(); this.#model = null;
  }
}
