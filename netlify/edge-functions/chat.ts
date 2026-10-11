import type { Config } from '@netlify/edge-functions';
import { createChatRelay } from '../../src/server/chat-relay.ts';

export default createChatRelay();
export const config: Config = {
  path: '/api/ai/*',
  rateLimit: { windowLimit: 100, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
