import type { WireEvent } from '@corbet-labs/ccht';
import { localStorageHistory } from '@corbet-labs/ccht/history';
import type { PriceObservation } from '../prices.ts';
import { historySafeObservation } from '../core/prices.ts';
import { strings } from '../strings.ts';

type Area = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Conversations are kept in this browser only, under C4's own key and limits. */
export function chatHistory(storage?: Area) {
  const { key, maxConversations, maxBytes } = strings.chat.history;
  return localStorageHistory(key, { maxConversations, maxBytes, ...(storage ? { storage } : {}) });
}

/** Quote fields that mark a restriction when a truncated tool text can no longer be parsed. */
const restrictedText = /"history_allowed"\s*:\s*false|"public_display_allowed"\s*:\s*false|"expires_at"\s*:\s*"/;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
/** A price observation (also when nested in an offer): it carries a source policy or the observation envelope. */
const isObservation = (value: Record<string, unknown>): boolean =>
  isObject(value.source_policy) || (typeof value.observation_id === 'string' && isObject(value.offer));

/** True when the value holds price data that persistent chat tools exclude (no history permission, no display permission or an expiry). */
export function holdsRestrictedPrices(value: unknown, now: number, depth = 0): boolean {
  if (depth > 40) return true; // Too deep to inspect: treat as restricted.
  if (typeof value === 'string') {
    const text = value.trimStart();
    if (text.startsWith('{') || text.startsWith('[')) {
      try { return holdsRestrictedPrices(JSON.parse(text), now, depth + 1); } catch { return restrictedText.test(value); }
    }
    return false;
  }
  if (Array.isArray(value)) return value.some(item => holdsRestrictedPrices(item, now, depth + 1));
  if (!isObject(value)) return false;
  if (isObservation(value) && !historySafeObservation(value as unknown as PriceObservation, now)) return true;
  return Object.values(value).some(item => holdsRestrictedPrices(item, now, depth + 1));
}

/**
 * The `persistFilter` for saved history and export. Tool results are the only events that can carry price data:
 * a result with a restricted quote keeps its place in the stream (status, tool id) but its output is replaced
 * by a notice, so the transcript still shows that the tool ran. Everything else is kept unchanged.
 */
export function createPersistFilter(now: () => number = Date.now): (wire: WireEvent) => boolean | WireEvent {
  return wire => {
    const event = wire.event;
    if (event.kind !== 'update') return true;
    const update = event.update as Record<string, unknown>;
    if (update.sessionUpdate !== 'tool_call_update') return true;
    if (!holdsRestrictedPrices(update.rawOutput, now()) && !holdsRestrictedPrices(update.content, now())) return true;
    const notice = strings.chat.withheldFromHistory;
    return {
      ...wire,
      event: { ...event, update: {
        ...update,
        rawOutput: { content: [{ type: 'text', text: notice }] },
        content: [{ type: 'content', content: { type: 'text', text: notice } }],
      } },
    } as unknown as WireEvent;
  };
}

/** Remove the transcript the chat before ccht 0.3 stored; nothing reads it any more. Safe to call on every load. */
export function removeObsoleteTranscript(storage: Pick<Storage, 'removeItem'> | undefined): void {
  try { storage?.removeItem(strings.chat.obsoleteTranscriptKey); } catch { /* Blocked storage: nothing to clean. */ }
}
