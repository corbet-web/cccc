import type { Conversation, ConversationSnapshot } from '@corbet-labs/ccht';
import type { ChatDockMessage } from '@corbet-labs/ccht/components/ChatDock.svelte';
import type { ChatContext, ChatHost, ChatSession, ChatTransport } from './transport.ts';

export function chatMessages(snapshot: ConversationSnapshot): ChatDockMessage[] {
  return snapshot.turns.flatMap(turn => [
    ...(turn.user_text ? [{ id: `${turn.request_id}:user`, role: 'user' as const, content: turn.user_text }] : []),
    { id: `${turn.request_id}:assistant`, role: 'assistant' as const,
      content: turn.text, requestId: turn.request_id, activity: turn },
  ]);
}

export interface ChatView {
  host: ChatHost | null;
  sessionId: string | null;
  snapshot: ConversationSnapshot | null;
  busy: boolean;
  loading: boolean;
  error: string;
  /** Code of the last provider error, so the page can offer a matching action. */
  errorCode: string;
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
  view: ChatView = { host: null, sessionId: null, snapshot: null, busy: false, loading: false, error: '', errorCode: '' };

  constructor(transport: ChatTransport, createModel: ConversationFactory, notify: (view: ChatView) => void) {
    this.#transport = transport;
    this.#createModel = createModel;
    this.#notify = notify;
  }
  #publish(change: Partial<ChatView>) {
    this.view = { ...this.view, ...change };
    if (!this.#disposed) this.#notify(this.view);
  }
  #error(error: unknown) { this.#publish({ error: error instanceof Error ? error.message : 'Chat request failed.', errorCode: '' }); }
  async #replace(session: ChatSession) {
    const next = await this.#createModel(session.id);
    try { for (const event of session.events) next.applyEvent(event); }
    catch (error) { next.free(); throw error; }
    if (this.#disposed) { next.free(); return; }
    this.#model?.free(); this.#model = next;
    this.#publish({ sessionId: session.id, snapshot: next.snapshot() });
  }
  async connect() {
    if (this.view.loading || this.view.busy) return;
    this.#publish({ loading: true, error: '', errorCode: '' });
    try {
      const host = await this.#transport.status();
      this.#publish({ host });
      if (!this.view.sessionId) await this.#replace(await this.#transport.create());
    } catch (error) { this.#error(error); }
    finally { this.#publish({ loading: false }); }
  }
  async select(id: string) {
    if (this.view.busy || this.view.loading) return;
    this.#publish({ loading: true, error: '', errorCode: '' });
    try {
      const host = await this.#transport.status();
      this.#publish({ host });
      await this.#replace(id ? await this.#transport.load(id) : await this.#transport.create());
    }
    catch (error) { this.#error(error); }
    finally { this.#publish({ loading: false }); }
  }
  async selectProvider(provider: string) {
    if (!this.view.sessionId || this.view.busy || this.view.loading) return;
    this.#publish({ loading: true, error: '', errorCode: '' });
    try { this.#publish({ host: await this.#transport.selectProvider(this.view.sessionId, provider) }); }
    catch (error) { this.#error(error); }
    finally { this.#publish({ loading: false }); }
  }
  async selectModel(model: string) {
    if (!this.view.sessionId || this.view.busy || this.view.loading) return;
    this.#publish({ loading: true, error: '', errorCode: '' });
    try { this.#publish({ host: await this.#transport.selectModel(this.view.sessionId, model) }); }
    catch (error) { this.#error(error); }
    finally { this.#publish({ loading: false }); }
  }
  async setAllowPaid(value: boolean) {
    if (this.view.busy || this.view.loading) return;
    this.#publish({ loading: true, error: '', errorCode: '' });
    try { this.#publish({ host: await this.#transport.setAllowPaid(value) }); }
    catch (error) { this.#error(error); }
    finally { this.#publish({ loading: false }); }
  }
  async prepare(provider: string, onProgress?: (loaded: number) => void) {
    if (this.view.busy || this.view.loading) return;
    this.#publish({ loading: true, error: '', errorCode: '' });
    try {
      const model = this.view.host?.selectedId === provider ? this.view.host.model : undefined;
      this.#publish({ host: await this.#transport.prepare(provider, model, onProgress) });
    }
    catch (error) { this.#error(error); }
    finally { this.#publish({ loading: false }); }
  }
  async signIn() {
    try { await this.#transport.signIn(); } catch (error) { this.#error(error); }
  }
  async signOut() {
    if (this.view.busy) return;
    try {
      await this.#transport.signOut();
      await this.refresh();
    } catch (error) { this.#error(error); }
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
    this.#publish({ busy: true, error: '', errorCode: '' });
    let completed = false;
    try {
      for await (const event of this.#transport.prompt(this.view.sessionId, text, context, this.#abort.signal)) {
        if (this.#disposed) break;
        const snapshot = this.#model.applyEvent(event);
        const terminal = event.event.kind === 'completed' || event.event.kind === 'error';
        completed ||= terminal;
        this.#publish({ snapshot,
          ...(event.event.kind === 'error' ? { error: event.event.message, errorCode: event.event.code } : {}),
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
