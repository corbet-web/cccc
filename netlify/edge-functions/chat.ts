import type { Config } from '@netlify/edge-functions';
import { createChatRelay } from '../../src/server/chat-relay.ts';

declare const Netlify: { env: { get(name: string): string | undefined } };

// Free-tier keys are Netlify environment variables, never committed. Either may be unset.
export default createChatRelay({ keys: () => ({
  groq: Netlify.env.get('CCCC_GROQ_API_KEY'), openrouter: Netlify.env.get('CCCC_OPENROUTER_API_KEY'),
}) });
export const config: Config = {
  path: '/api/ai/*',
  rateLimit: { windowLimit: 100, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
