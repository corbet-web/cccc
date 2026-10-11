import type { SessionConfiguration, WireEvent } from '@corbet-labs/ccht';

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
  configuration: SessionConfiguration;
}
export interface ChatHost {
  ready: boolean;
  backend: 'opencode-free';
  message?: string;
  history: ChatHistory[];
}
export interface ChatTransport {
  status(): Promise<ChatHost>;
  create(): Promise<ChatSession>;
  load(id: string): Promise<ChatSession>;
  configure(id: string, option: string, value: string | boolean): Promise<SessionConfiguration>;
  prompt(id: string, text: string, context: ChatContext, signal: AbortSignal): AsyncIterable<WireEvent>;
  cancel(id: string): Promise<void>;
}

