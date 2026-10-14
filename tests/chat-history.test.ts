import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { WireEvent } from '@corbet-labs/ccht';
import { renumberEvents, type StoredConversation } from '@corbet-labs/ccht/history';
import { chatHistory, createPersistFilter, holdsRestrictedPrices, removeObsoleteTranscript } from '../src/chat/history.ts';
import { strings } from '../src/strings.ts';
import type { PriceObservation } from '../src/prices.ts';

const now = Date.parse('2026-10-11T12:00:00Z');
const source = 'https://example.org/test-source';
type Policy = NonNullable<PriceObservation['source_policy']>;
const observation = (index: number, source_policy?: Policy): PriceObservation => ({
  observation_id: `observation-${index}`, offer_id: `offer-${index}`, device_id: 'test-card', observed_at: '2026-10-10', origin: 'live',
  availability: 'available', ...(source_policy ? { source_policy } : {}),
  offer: { seller: 'Fixture', amount: 88800 + index, currency: 'EUR', price_type: 'fixed', checked_at: '2026-10-10', url: source },
});
const policies: Record<string, Policy> = {
  noDisplay: { public_display_allowed: false, history_allowed: true, expires_at: null },
  noHistory: { public_display_allowed: true, history_allowed: false, expires_at: null },
  expiring: { public_display_allowed: true, history_allowed: true, expires_at: '2026-10-12T12:00:00Z' },
  expired: { public_display_allowed: true, history_allowed: true, expires_at: '2026-10-10T12:00:00Z' },
};
const safe = observation(9, { public_display_allowed: true, history_allowed: true, expires_at: null });

const wire = (sequence: number, update: Record<string, unknown>): WireEvent =>
  ({ version: 1, conversation_id: 'c', request_id: 'r', sequence, event: { kind: 'update', update: update as never } });
/** A tool result the way the browser agent emits it: text, structured content and the rendered content block. */
function toolResult(value: unknown, text = JSON.stringify(value)): WireEvent {
  return wire(3, { sessionUpdate: 'tool_call_update', toolCallId: 'call', status: 'completed',
    rawOutput: { content: [{ type: 'text', text }], structuredContent: value },
    content: [{ type: 'content', content: { type: 'text', text } }] });
}

test('the persist filter withholds tool output that carries a restricted quote and keeps the rest of the event', () => {
  const filter = createPersistFilter(() => now);
  for (const [name, policy] of Object.entries(policies)) {
    const original = toolResult({ observations: [observation(1, policy)] });
    const kept = filter(original) as WireEvent;
    assert.notEqual(kept, true, name);
    const saved = JSON.stringify(kept);
    assert.doesNotMatch(saved, /8880\d/, `${name} amount must not be saved`);
    assert.doesNotMatch(saved, /source_policy/, name);
    assert.match(saved, new RegExp(strings.chat.withheldFromHistory.slice(0, 20)), name);
    const update = (kept.event as { update: Record<string, unknown> }).update;
    assert.equal(update.toolCallId, 'call');
    assert.equal(update.status, 'completed', 'the tool still shows as finished');
    assert.equal(kept.sequence, 3);
    assert.match(JSON.stringify(original), /8880\d/, 'the live event is not mutated');
  }
});

test('a restricted quote nested in a device offer or in truncated tool text is withheld too', () => {
  const filter = createPersistFilter(() => now);
  const device = { id: 'test-card', offers: [{ seller: 'Fixture', amount: 88801, price_observation: observation(1, policies.noHistory) }] };
  assert.notEqual(filter(toolResult({ device })), true);
  const truncated = JSON.stringify({ rows: [observation(2, policies.expiring)] }).slice(0, -30); // cut mid-way: no longer valid JSON
  assert.throws(() => JSON.parse(truncated));
  assert.notEqual(filter(wire(4, { sessionUpdate: 'tool_call_update', toolCallId: 'call', status: 'completed',
    rawOutput: { content: [{ type: 'text', text: truncated }] }, content: [] })), true);
});

test('normal events, history-safe quotes and plain catalogue data are kept unchanged', () => {
  const filter = createPersistFilter(() => now);
  const events: WireEvent[] = [
    wire(1, { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'What does it cost? expires_at' } }),
    wire(2, { sessionUpdate: 'tool_call', toolCallId: 'call', title: 'get_prices', kind: 'read', status: 'pending', rawInput: { device_ids: ['test-card'] } }),
    toolResult({ observations: [safe, observation(5)] }),
    toolResult({ device: { id: 'test-card', offers: [{ seller: 'Observed', amount: 100, currency: 'EUR', price_type: 'fixed' }] } }),
    wire(5, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'About 88809 EUR.' } }),
    { version: 1, conversation_id: 'c', request_id: 'r', sequence: 6, event: { kind: 'completed', stop_reason: 'end_turn' } },
    { version: 1, conversation_id: 'c', request_id: 'r', sequence: 7, event: { kind: 'error', code: 'rate_limited', message: 'expires_at' } },
  ];
  for (const event of events) assert.equal(filter(event), true);
});

test('holdsRestrictedPrices uses the live clock for expiry and fails closed on absurd nesting', () => {
  assert.equal(holdsRestrictedPrices(observation(1, policies.expired), now), true);
  assert.equal(holdsRestrictedPrices(safe, now), false);
  let deep: unknown = observation(1, policies.noHistory);
  for (let level = 0; level < 60; level++) deep = { next: deep };
  assert.equal(holdsRestrictedPrices(deep, now), true);
});

function fakeStorage() {
  const values = new Map<string, string>();
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); } };
}
const conversation = (id: string, updatedAt: number, question = 'Which card does 4K60?'): StoredConversation => ({
  version: 1, id, title: question, createdAt: updatedAt, updatedAt,
  events: renumberEvents([wire(1, { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: question } }),
    { version: 1 as const, conversation_id: id, request_id: 'r', sequence: 2, event: { kind: 'completed' as const, stop_reason: 'end_turn' } }]
    .map((event): WireEvent => ({ ...event, conversation_id: id })), id),
});

test('history is stored under the c4.chat key and keeps at most 20 conversations', async () => {
  assert.deepEqual(strings.chat.history, { key: 'c4.chat', maxConversations: 20, maxBytes: 1_000_000 });
  const area = fakeStorage();
  const history = chatHistory(area);
  for (let index = 0; index < 23; index++) await history.save(conversation(`id-${index}`, 1000 + index));
  const keys = [...area.values.keys()];
  assert.ok(keys.every(key => key.startsWith('c4.chat:')), keys.join());
  assert.ok(keys.includes('c4.chat:index'));
  const listed = await history.list();
  assert.equal(listed.length, 20);
  assert.equal(listed[0].id, 'id-22', 'newest first');
  assert.equal(listed.some(item => item.id === 'id-0'), false, 'the oldest are dropped');
  assert.equal((await history.load('id-22'))?.title, 'Which card does 4K60?');
});

test('history stays within the byte limit by dropping the oldest conversations', async () => {
  const area = fakeStorage();
  const history = chatHistory(area);
  const big = 'x'.repeat(300_000);
  for (let index = 0; index < 5; index++) await history.save(conversation(`big-${index}`, 2000 + index, big));
  const listed = await history.list();
  assert.ok(listed.length < 5 && listed.length >= 1);
  assert.equal(listed[0].id, 'big-4');
});

test('the old transcript key is removed once and other keys stay', () => {
  const area = fakeStorage();
  area.setItem('cccc.chat.v1', '[{"old":"transcript"}]');
  area.setItem('cccc.chat.provider.v1', '{"provider":"x"}');
  area.setItem('cccc.chat.openrouter.v1', 'key');
  removeObsoleteTranscript(area);
  removeObsoleteTranscript(area);
  assert.equal(area.getItem('cccc.chat.v1'), null);
  assert.equal(area.getItem('cccc.chat.provider.v1'), '{"provider":"x"}');
  assert.equal(area.getItem('cccc.chat.openrouter.v1'), 'key');
  removeObsoleteTranscript(undefined);
  removeObsoleteTranscript({ removeItem: () => { throw new Error('blocked'); } });
});
