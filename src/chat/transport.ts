import type { WireEvent } from '@corbet-labs/ccht';
import type { ProviderEntry } from '../vendor/ccht/providers/inspect.ts';

/** IDs describe the current catalogue view for browser-owned, read-only tools. */
export interface ChatContext {
  filters: Record<string, string | boolean>;
  visible_device_ids: string[];
  selected_device_ids: string[];
  catalogue_checked_at: string;
  country?: string | null;
  language?: string;
}
export interface ChatHistory { id: string; title: string; message_count?: number }
export interface ChatSession {
  id: string;
  events: WireEvent[];
}
export interface ChatHost {
  ready: boolean;
  /** Selected provider id (for example 'pollinations'). Empty when nothing is selectable. */
  selectedId: string;
  /** Selected model value within the provider. */
  model: string;
  /** True while this browser holds an OpenRouter key. */
  connected: boolean;
  /** Whether billed OpenRouter models are offered. */
  allowPaid: boolean;
  entries: ProviderEntry[];
  message?: string;
  history: ChatHistory[];
}
export interface ChatTransport {
  status(): Promise<ChatHost>;
  create(): Promise<ChatSession>;
  load(id: string): Promise<ChatSession>;
  prompt(id: string, text: string, context: ChatContext, signal: AbortSignal): AsyncIterable<WireEvent>;
  cancel(id: string): Promise<void>;
  selectProvider(id: string, provider: string): Promise<ChatHost>;
  selectModel(id: string, model: string): Promise<ChatHost>;
  setAllowPaid(value: boolean): Promise<ChatHost>;
  prepare(provider: string, model?: string, onProgress?: (loaded: number) => void, signal?: AbortSignal): Promise<ChatHost>;
  /** Start OpenRouter sign-in; the page is left for the provider. */
  signIn(): Promise<void>;
  signOut(): Promise<ChatHost>;
  /** Finish an OpenRouter redirect; call once on page load. */
  completeRedirect(): Promise<'connected' | 'none'>;
}
